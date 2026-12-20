"""Predictor (HU13): del CSV de empleados a probabilidad, riesgo y factores SHAP.

Las probabilidades de toda una carga se calculan de una vez (rápido). SHAP es costoso (segundos por
persona), así que `explain` se llama solo para los empleados cuyo detalle se consulta.
"""
from __future__ import annotations

import json
import threading
from pathlib import Path

import cloudpickle
import joblib
import numpy as np
import pandas as pd

from retencion.data.prepare import ID_COL
from retencion.llm.schema import SENSITIVE_VARS, is_actionable
from retencion.models.explain import make_explainer, shap_values, source_columns, top_factors

DEFAULT_SHAP_SEED = 42
DEFAULT_SHAP_NSAMPLES = 500


class SchemaError(ValueError):
    """El DataFrame de entrada no cumple el esquema que el modelo necesita."""

    def __init__(self, message: str, problems: list[dict] | None = None):
        super().__init__(message)
        self.problems = problems or []


def _plain(v):
    return v.item() if hasattr(v, "item") else v


class Predictor:
    def __init__(self, model, preprocessor, background: pd.DataFrame, manifest: dict):
        self.model = model
        self.pre = preprocessor
        self.background = background
        self.manifest = manifest
        cols = manifest["columnas"]
        self.cat_cols: list[str] = list(cols["nominales"])
        self.num_cols: list[str] = list(cols["numericas"])
        self.input_columns: list[str] = self.cat_cols + self.num_cols
        self.threshold: float = float(manifest["umbral"])
        self.version: str = str(manifest["version"])
        self._categories = {c: set(cats) for c, cats in
                            zip(self.cat_cols, self.pre.named_transformers_["cat"].categories_)}
        self._explainer = None
        self._lock = threading.Lock()
        assert not (set(self.input_columns) & SENSITIVE_VARS) or manifest.get("variante") == "completo"

    @classmethod
    def load(cls, path: str | Path) -> "Predictor":
        path = Path(path)
        if not (path / "manifest.json").exists():
            raise FileNotFoundError(f"No hay un bundle en {path}. Genera uno con: python -m retencion.service.bundle")
        manifest = json.loads((path / "manifest.json").read_text(encoding="utf-8"))
        with open(path / "model.pkl", "rb") as f:
            model = cloudpickle.load(f)
        return cls(model, joblib.load(path / "preprocessor.joblib"),
                   pd.read_csv(path / "background.csv"), manifest)

    # ---------------------------------------------------------------- validación y transformación
    def prepare(self, df: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
        """Devuelve (filas originales de las columnas usadas, matriz transformada). Ignora columnas extra."""
        missing = [c for c in self.input_columns if c not in df.columns]
        if missing:
            raise SchemaError(f"Faltan columnas: {missing}", [{"column": c, "message": "falta la columna"} for c in missing])
        raw = df[self.input_columns].copy()
        problems = []
        for c in self.input_columns:
            n = int(raw[c].isna().sum())
            if n:
                problems.append({"column": c, "message": f"{n} valores vacíos"})
        for c in self.num_cols:
            if not raw[c].isna().any() and pd.to_numeric(raw[c], errors="coerce").isna().any():
                problems.append({"column": c, "message": "contiene valores no numéricos"})
        for c in self.cat_cols:
            bad = sorted(set(raw[c].dropna().astype(str)) - {str(x) for x in self._categories[c]})
            if bad:
                problems.append({"column": c, "message": f"categorías no reconocidas: {bad[:5]}"})
        if problems:
            raise SchemaError("El archivo no cumple el esquema del modelo", problems)
        raw[self.num_cols] = raw[self.num_cols].apply(pd.to_numeric)
        return raw, self.pre.transform(raw)

    def _ids(self, df: pd.DataFrame) -> list:
        return [_plain(x) for x in (df[ID_COL] if ID_COL in df.columns else df.index)]

    # ---------------------------------------------------------------- predicción
    def predict(self, df: pd.DataFrame) -> pd.DataFrame:
        """Probabilidad de renuncia y bandera de riesgo para cada fila."""
        _, X = self.prepare(df)
        proba = self.model.predict_proba(X.to_numpy(dtype=float))[:, 1]
        return pd.DataFrame({"employee_id": self._ids(df), "probability": proba.astype(float),
                             "at_risk": proba >= self.threshold})

    # ---------------------------------------------------------------- explicación
    def _get_explainer(self):
        with self._lock:
            if self._explainer is None:
                self._explainer = make_explainer(self.model, self.background[list(self.pre.get_feature_names_out())],
                                                 n_background=30)
            return self._explainer

    def explain(
        self,
        df: pd.DataFrame,
        k: int = 5,
        nsamples: int = DEFAULT_SHAP_NSAMPLES,
        seed: int = DEFAULT_SHAP_SEED,
    ) -> list[list[dict]]:
        """Los k factores principales de cada fila (formato de docs/api.md §3, con 'actionable').

        Fija localmente la semilla del generador de NumPy por fila (guardando y restaurando el
        estado global bajo ``self._lock``) para que una misma entrada produzca siempre los mismos
        valores SHAP y el mismo top-k, tanto en consultas individuales como en exportaciones por
        lote, sin alterar el estado global de NumPy ni de otros módulos.
        """
        raw, X = self.prepare(df)
        expl = self._get_explainer()
        X_arr = X.to_numpy(dtype=float)
        with self._lock:  # KernelExplainer no es seguro entre hilos
            prev_state = np.random.get_state()
            try:
                rows_vals = []
                for i in range(len(X_arr)):
                    np.random.seed(seed)
                    rows_vals.append(shap_values(expl, X_arr[i : i + 1], nsamples))
                vals = (
                    np.asarray(rows_vals, dtype=float).reshape(len(X_arr), -1)
                    if len(X_arr)
                    else np.empty((0, X_arr.shape[1]), dtype=float)
                )
            finally:
                np.random.set_state(prev_state)
        sources = source_columns(list(X.columns), self.cat_cols)
        out = []
        for i in range(len(X)):
            factors = top_factors(vals[i], sources, raw.iloc[i], k)
            for f in factors:
                f["valor"] = _plain(f["valor"])
                f["impacto"] = float(f["impacto"])
                f["actionable"] = is_actionable(f["variable"])
            out.append(factors)
        return out

    def risk_detail(
        self,
        df_row: pd.DataFrame,
        k: int = 5,
        nsamples: int = DEFAULT_SHAP_NSAMPLES,
        seed: int = DEFAULT_SHAP_SEED,
    ) -> dict:
        """Detalle de un empleado (una fila): lo que devuelve GET /employees/{id}/risk."""
        if len(df_row) != 1:
            raise ValueError("risk_detail espera exactamente una fila")
        p = self.predict(df_row).iloc[0]
        return {
            "employee_id": _plain(p["employee_id"]),
            "probability": float(p["probability"]),
            "threshold": self.threshold,
            "at_risk": bool(p["at_risk"]),
            "model_version": self.version,
            "factors": self.explain(df_row, k, nsamples=nsamples, seed=seed)[0],
        }
