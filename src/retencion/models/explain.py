"""HU15 — Explicar la predicción con SHAP.

Los valores SHAP se calculan sobre la probabilidad de renuncia (KernelExplainer,
agnóstico al modelo), de modo que cada valor se lee en puntos de probabilidad:
+0.08 significa "este factor sube el riesgo en 8 puntos". Las columnas one-hot de una
misma variable se suman en un solo factor con nombre legible (p. ej. todas las
columnas de JobRole -> "Puesto"), y se muestra el valor real del empleado.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd
import shap

from retencion.data.prepare import ID_COL, ROOT

LABELS = {
    "Age": "Edad", "BusinessTravel": "Frecuencia de viajes", "DailyRate": "Tarifa diaria",
    "Department": "Departamento", "DistanceFromHome": "Distancia al trabajo",
    "Education": "Nivel educativo", "EducationField": "Campo de estudio",
    "EnvironmentSatisfaction": "Satisfacción con el ambiente", "Gender": "Género",
    "HourlyRate": "Tarifa por hora", "JobInvolvement": "Involucramiento en el trabajo",
    "JobLevel": "Nivel del puesto", "JobRole": "Puesto", "JobSatisfaction": "Satisfacción laboral",
    "MaritalStatus": "Estado civil", "MonthlyIncome": "Ingreso mensual", "MonthlyRate": "Tarifa mensual",
    "NumCompaniesWorked": "Empresas anteriores", "OverTime": "Horas extra",
    "PercentSalaryHike": "Aumento salarial (%)", "PerformanceRating": "Evaluación de desempeño",
    "RelationshipSatisfaction": "Satisfacción con las relaciones", "StockOptionLevel": "Opciones de acciones",
    "TotalWorkingYears": "Años de experiencia total", "TrainingTimesLastYear": "Capacitaciones el último año",
    "WorkLifeBalance": "Equilibrio vida-trabajo", "YearsAtCompany": "Años en la empresa",
    "YearsInCurrentRole": "Años en el puesto actual", "YearsSinceLastPromotion": "Años desde el último ascenso",
    "YearsWithCurrManager": "Años con el jefe actual",
}


def source_columns(feature_names: list[str], cat_cols: list[str]) -> list[str]:
    """Variable original de cada columna transformada ('JobRole_Manager' -> 'JobRole')."""
    out = []
    for f in feature_names:
        src = next((c for c in cat_cols if f.startswith(f"{c}_")), f)
        out.append(src)
    return out


def make_explainer(model, X_background, n_background: int = 30) -> shap.KernelExplainer:
    """Explicador sobre P(renuncia). El fondo se resume con k-means (aprox. de la población)."""
    background = shap.kmeans(np.asarray(X_background, dtype=float), n_background)
    names = getattr(model, "feature_names_in_", None)  # los modelos de sklearn ajustados con DataFrame

    def predict_pos(A):
        if names is not None:
            A = pd.DataFrame(A, columns=names)
        return model.predict_proba(A)[:, 1]

    return shap.KernelExplainer(predict_pos, background)


def shap_values(explainer, X, nsamples: int = 300) -> np.ndarray:
    vals = explainer.shap_values(np.asarray(X, dtype=float), nsamples=nsamples, silent=True)
    return np.asarray(vals)


def top_factors(shap_row, sources: list[str], raw_row: pd.Series | None = None, k: int = 5) -> list[dict]:
    """Los k factores con mayor impacto (en valor absoluto) para un empleado."""
    contrib: dict[str, float] = {}
    for s, v in zip(sources, shap_row):
        contrib[s] = contrib.get(s, 0.0) + float(v)
    ranked = sorted(contrib.items(), key=lambda kv: abs(kv[1]), reverse=True)[:k]
    return [
        {
            "factor": LABELS.get(var, var),
            "variable": var,
            "valor": None if raw_row is None else raw_row.get(var),
            "impacto": round(val, 4),
            "direccion": "aumenta el riesgo" if val > 0 else "reduce el riesgo",
        }
        for var, val in ranked
    ]


def raw_rows_for_test(raw_csv: Path, data_dir: Path) -> pd.DataFrame:
    """Filas originales de los empleados de prueba, en el mismo orden que test.csv."""
    raw = pd.read_csv(raw_csv).set_index(ID_COL)
    ids = pd.read_csv(data_dir / "split_ids.csv")
    return raw.loc[ids.loc[ids.split == "test", ID_COL]]


def main() -> None:
    from retencion.models import tracking
    from retencion.models.train import load_variant

    ap = argparse.ArgumentParser(description="HU15: explicaciones SHAP del modelo registrado")
    ap.add_argument("--variant", choices=["completo", "sin_sensibles"], required=True)
    ap.add_argument("--version", default="champion", help="número de versión o alias (champion)")
    ap.add_argument("--input", type=Path, default=ROOT / "data" / "raw" / "WA_Fn-UseC_-HR-Employee-Attrition.csv")
    ap.add_argument("--max-rows", type=int, default=100, help="empleados de prueba a explicar")
    ap.add_argument("--tracking-uri", default=tracking.DEFAULT_URI)
    args = ap.parse_args()

    tracking.setup(args.tracking_uri)
    version = int(args.version) if args.version.isdigit() else args.version
    model = tracking.load_model(version)

    d = load_variant(args.variant)
    cols = list(d["X_te"].columns)
    sources = source_columns(cols, d["meta"]["columnas"]["nominales"])

    explainer = make_explainer(model, d["X_tr"])
    X = d["X_te"].iloc[: args.max_rows]
    vals = shap_values(explainer, X)
    raw = raw_rows_for_test(args.input, d["data_dir"]).iloc[: args.max_rows]

    proba = model.predict_proba(X)[:, 1]
    rows = []
    for i, (emp_id, row) in enumerate(raw.iterrows()):
        for rank, f in enumerate(top_factors(vals[i], sources, row), start=1):
            rows.append({ID_COL: emp_id, "probabilidad": round(float(proba[i]), 4), "posicion": rank, **f})
    out = pd.DataFrame(rows)

    reports = ROOT / "reports"
    reports.mkdir(exist_ok=True)
    out.to_csv(reports / f"shap_top5_{args.variant}.csv", index=False)

    glob: dict[str, float] = {}
    for v_row in np.abs(vals):
        for s, v in zip(sources, v_row):
            glob[s] = glob.get(s, 0.0) + float(v) / len(vals)
    g = pd.DataFrame(sorted(glob.items(), key=lambda kv: kv[1], reverse=True), columns=["variable", "impacto_medio"])
    g.insert(0, "factor", g["variable"].map(LABELS))
    g.to_csv(reports / f"shap_global_{args.variant}.csv", index=False)

    print(f"\nImportancia global (impacto medio en probabilidad, {len(vals)} empleados):")
    print(g.head(10).to_string(index=False))
    top_id = out.loc[out["probabilidad"].idxmax(), ID_COL]  # el empleado con mayor riesgo
    ejemplo = out[out[ID_COL] == top_id]
    print(f"\nEmpleado de mayor riesgo — {ejemplo[ID_COL].iloc[0]} (P(renuncia) = {ejemplo['probabilidad'].iloc[0]:.2f}):")
    print(ejemplo[["posicion", "factor", "valor", "impacto", "direccion"]].to_string(index=False))
    print(f"\nGuardado en {reports}")


if __name__ == "__main__":
    main()
