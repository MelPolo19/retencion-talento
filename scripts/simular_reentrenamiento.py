"""Paso 6 — Simulación de reentrenamiento con lote nuevo y comparación v1 vs v2.

Flujo (sin fuga de datos y sin modificar models/bundle ni el backend):
1. Parte de la variante ``sin_sensibles`` (sin Age, Gender ni MaritalStatus),
   reutilizando la misma semilla y el mismo split estratificado que el modelo v1.
   El conjunto de prueba (294 filas en el dataset IBM HR) permanece INTACTO.
2. Genera un lote nuevo SIMULADO remuestreando con reemplazo EXCLUSIVAMENTE
   desde el conjunto de entrenamiento original y aplicando deriva controlada en
   variables numéricas relevantes y en la proporción de OverTime.
3. Calcula la deriva de datos entre entrenamiento original y lote nuevo (PSI y
   prueba KS para todas las variables numéricas, más el cambio en OverTime) y
   reporta las 5 variables numéricas con mayor deriva.
4. Entrena el candidato v2 con entrenamiento original + lote nuevo usando el
   mismo tipo de modelo e hiperparámetros que el champion actual (MLP),
   balanceando con SMOTENC solo el conjunto de entrenamiento y eligiendo el
   umbral fuera de pliegue (sin ver nunca la prueba). Registra v2 en el
   registro existente de MLflow con etiquetas origen=simulado, filas_lote y
   deriva.
5. Compara v1 (champion) vs v2 sobre el MISMO conjunto de prueba intacto.
6. Aplica la regla de promoción: solo promueve si recall(v2) >= recall(v1) Y
   F1(v2) >= F1(v1) y además se pasa --promover. Por defecto NO promueve.

NOTA DE HONESTIDAD ACADÉMICA — LOTE SIMULADO:
El lote nuevo generado por este script es SIMULADO (remuestreo con reemplazo
del entrenamiento original + perturbaciones sintéticas controladas). Sus
limitaciones principales son:
- Parte del dataset IBM HR, que es sintético/ficticio por diseño.
- No representa nuevos colaboradores reales ni renuncias observadas en el
  tiempo: reutiliza etiquetas históricas bajo desplazamiento de covariables
  (covariate shift).
- El conjunto de prueba es pequeño (294 filas, 47 renuncias): un solo caso
  mueve el recall en más de 2 puntos porcentuales.
- Un resultado favorable aquí valida el flujo técnico de MLOps (versionado,
  detección de deriva y regla de promoción), pero no demuestra por sí mismo
  reducción de la rotación real.

Uso:
    python scripts/simular_reentrenamiento.py
    python scripts/simular_reentrenamiento.py --filas 300 --semilla 42 --deriva leve
    python scripts/simular_reentrenamiento.py --filas 300 --semilla 42 --deriva moderada --promover
"""
from __future__ import annotations

import argparse
import ast
import csv
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping, Sequence

import joblib
import numpy as np
import pandas as pd
from mlflow import MlflowClient
from scipy.stats import ks_2samp

from retencion.data import prepare
from retencion.models import evaluate, tracking, train

VARIANT = "sin_sensibles"
DEFAULT_FILAS = 300
DEFAULT_SEMILLA = 42
DEFAULT_DERIVA = "leve"
DEFAULT_FOLDS = 5
DEFAULT_SALIDA = prepare.ROOT / "reports"
DEFAULT_RAW_CSV = prepare.ROOT / "data" / "raw" / "WA_Fn-UseC_-HR-Employee-Attrition.csv"

VALID_DERIVAS: tuple[str, ...] = ("ninguna", "leve", "moderada")
SENSITIVE_SET = frozenset(prepare.SENSITIVE_COLS)

# Especificación explícita y documentada de la deriva sintética controlada por nivel.
DERIVA_SPECS: dict[str, dict[str, Any]] = {
    "ninguna": {
        "descripcion": "Sin deriva artificial (remuestreo puro con reemplazo del entrenamiento).",
        "monthly_income_factor": 1.0,
        "monthly_income_noise_std": 0.0,
        "distance_shift": 0.0,
        "distance_noise_std": 0.0,
        "promotion_shift": 0.0,
        "promotion_noise_std": 0.0,
        "salary_hike_shift": 0.0,
        "salary_hike_noise_std": 0.0,
        "ordinal_drop_prob": 0.0,
        "overtime_delta_pp": 0.0,
    },
    "leve": {
        "descripcion": (
            "Deriva leve: MonthlyIncome -6% (+ruido 0.03*std), DistanceFromHome +1.5, "
            "YearsSinceLastPromotion +1.0, PercentSalaryHike -1.0, "
            "JobSatisfaction/WorkLifeBalance -1 en 15% de casos, OverTime='Yes' +8 pp."
        ),
        "monthly_income_factor": 0.94,
        "monthly_income_noise_std": 0.03,
        "distance_shift": 1.5,
        "distance_noise_std": 1.0,
        "promotion_shift": 1.0,
        "promotion_noise_std": 0.5,
        "salary_hike_shift": -1.0,
        "salary_hike_noise_std": 0.5,
        "ordinal_drop_prob": 0.15,
        "overtime_delta_pp": 0.08,
    },
    "moderada": {
        "descripcion": (
            "Deriva moderada: MonthlyIncome -15% (+ruido 0.06*std), DistanceFromHome +4.0, "
            "YearsSinceLastPromotion +2.5, PercentSalaryHike -2.5, "
            "JobSatisfaction/WorkLifeBalance -1 en 35% de casos, OverTime='Yes' +18 pp."
        ),
        "monthly_income_factor": 0.85,
        "monthly_income_noise_std": 0.06,
        "distance_shift": 4.0,
        "distance_noise_std": 1.5,
        "promotion_shift": 2.5,
        "promotion_noise_std": 0.8,
        "salary_hike_shift": -2.5,
        "salary_hike_noise_std": 0.8,
        "ordinal_drop_prob": 0.35,
        "overtime_delta_pp": 0.18,
    },
}

SIMULATED_LIMITATIONS: tuple[str, ...] = (
    "El lote nuevo es SIMULADO: se obtiene remuestreando con reemplazo filas del conjunto de entrenamiento original y aplicando perturbaciones controladas.",
    "El dataset base (IBM HR) es ficticio/sintético; los resultados no se extrapolan a una organización real sin datos propios y validación externa.",
    "Las etiquetas de renuncia del lote provienen de los registros históricos remuestreados (desplazamiento de covariables), no de renuncias reales observadas en un período posterior.",
    "El conjunto de prueba tiene 294 filas (47 renuncias): un solo acierto o error cambia el recall en más de 2 puntos porcentuales.",
    "Este ejercicio valida el protocolo técnico de reentrenamiento, medición de deriva y compuerta de promoción, pero no demuestra por sí mismo reducción de la rotación.",
)


@dataclass(frozen=True)
class SimulatedBatchResult:
    """Resultado de generar un lote nuevo simulado a partir del entrenamiento."""

    X_lote: pd.DataFrame
    y_lote: pd.Series
    source_positions: np.ndarray
    filas: int
    semilla: int
    deriva: str
    descripcion_deriva: str


@dataclass(frozen=True)
class NumericalDriftRow:
    """Métricas de deriva entre entrenamiento original y lote nuevo para una variable numérica."""

    variable: str
    psi: float
    ks_stat: float
    ks_pvalue: float
    mean_train: float
    mean_lote: float
    delta_mean: float
    nivel_psi: str


@dataclass(frozen=True)
class OverTimeDrift:
    """Cambio en la proporción de horas extra (OverTime == 'Yes')."""

    prop_train: float
    prop_lote: float
    delta_pp: float
    psi: float


@dataclass(frozen=True)
class ComparisonResult:
    """Comparación de métricas y predicciones entre v1 y v2 sobre el mismo test."""

    metrics_v1: dict[str, float]
    metrics_v2: dict[str, float]
    threshold_v1: float
    threshold_v2: float
    confusion_v1: dict[str, int]
    confusion_v2: dict[str, int]
    n_test: int
    changed_count: int
    changed_pct: float
    changed_to_risk: int
    changed_to_no_risk: int
    mean_abs_proba_diff: float
    max_abs_proba_diff: float


@dataclass(frozen=True)
class PromotionDecision:
    """Resultado de evaluar la regla de promoción de v2 frente a v1."""

    version_v1: int
    version_v2: int
    cumple_recall: bool
    cumple_f1: bool
    cumple_regla: bool
    promote_requested: bool
    promovido: bool
    champion_final: int
    razon: str


@dataclass(frozen=True)
class SimulationSummary:
    """Resumen completo de la ejecución de reentrenamiento simulado."""

    fecha_utc: str
    variante: str
    modelo: str
    parametros_modelo: dict[str, Any]
    semilla_split: int
    semilla_lote: int
    filas_train_original: int
    filas_lote: int
    filas_train_combinado: int
    filas_test: int
    deriva: str
    descripcion_deriva: str
    version_v1: int
    version_v2: int
    run_id_v2: str
    comparison: ComparisonResult
    numerical_drift: tuple[NumericalDriftRow, ...]
    top5_drift: tuple[NumericalDriftRow, ...]
    overtime_drift: OverTimeDrift
    promotion: PromotionDecision


# --------------------------------------------------------------------------- #
# Funciones puras (importables y probables en aislamiento)
# --------------------------------------------------------------------------- #
def _assert_no_sensitive_columns(columns: Sequence[str]) -> None:
    present = sorted(SENSITIVE_SET.intersection(columns))
    if present:
        raise ValueError(
            f"No se permiten variables sensibles en la variante {VARIANT}: {present}"
        )


def _apply_shifted_int(
    values: np.ndarray,
    rng: np.random.Generator,
    lo: float,
    hi: float,
    *,
    factor: float = 1.0,
    shift: float = 0.0,
    noise_std: float = 0.0,
) -> np.ndarray:
    perturbed = values.astype(float) * factor + shift
    if noise_std > 0.0:
        perturbed = perturbed + rng.normal(0.0, noise_std, size=len(values))
    return np.clip(np.rint(perturbed), lo, hi).astype(int)


def generate_simulated_batch(
    X_train: pd.DataFrame,
    y_train: pd.Series,
    *,
    filas: int = DEFAULT_FILAS,
    semilla: int = DEFAULT_SEMILLA,
    deriva: str = DEFAULT_DERIVA,
) -> SimulatedBatchResult:
    """Genera un lote nuevo SIMULADO únicamente a partir del conjunto de entrenamiento.

    El conjunto de prueba jamás se recibe ni se consulta. Se remuestrean ``filas``
    registros con reemplazo desde ``(X_train, y_train)`` y se aplica la deriva
    controlada definida en ``DERIVA_SPECS[deriva]`` manteniendo los valores dentro
    del rango observado en entrenamiento.
    """
    if filas <= 0:
        raise ValueError(f"--filas debe ser un entero positivo (recibido: {filas}).")
    if deriva not in DERIVA_SPECS:
        raise ValueError(
            f"Nivel de deriva inválido: '{deriva}'. Opciones: {list(VALID_DERIVAS)}"
        )
    if len(X_train) == 0 or len(X_train) != len(y_train):
        raise ValueError("X_train y y_train deben tener la misma longitud y no estar vacíos.")
    _assert_no_sensitive_columns(list(X_train.columns))

    rng = np.random.default_rng(semilla)
    positions = rng.integers(0, len(X_train), size=filas)

    X_lote = X_train.iloc[positions].reset_index(drop=True).copy()
    y_lote = pd.Series(y_train.iloc[positions].to_numpy(), name=y_train.name or prepare.TARGET)

    spec = DERIVA_SPECS[deriva]
    if deriva != "ninguna":
        if "MonthlyIncome" in X_lote.columns:
            col_tr = X_train["MonthlyIncome"].to_numpy(dtype=float)
            std_val = float(np.std(col_tr))
            X_lote["MonthlyIncome"] = _apply_shifted_int(
                X_lote["MonthlyIncome"].to_numpy(),
                rng,
                float(col_tr.min()),
                float(col_tr.max()),
                factor=spec["monthly_income_factor"],
                noise_std=spec["monthly_income_noise_std"] * std_val,
            )

        if "DistanceFromHome" in X_lote.columns:
            col_tr = X_train["DistanceFromHome"].to_numpy(dtype=float)
            X_lote["DistanceFromHome"] = _apply_shifted_int(
                X_lote["DistanceFromHome"].to_numpy(),
                rng,
                float(col_tr.min()),
                float(col_tr.max()),
                shift=spec["distance_shift"],
                noise_std=spec["distance_noise_std"],
            )

        if "YearsSinceLastPromotion" in X_lote.columns:
            col_tr = X_train["YearsSinceLastPromotion"].to_numpy(dtype=float)
            X_lote["YearsSinceLastPromotion"] = _apply_shifted_int(
                X_lote["YearsSinceLastPromotion"].to_numpy(),
                rng,
                float(col_tr.min()),
                float(col_tr.max()),
                shift=spec["promotion_shift"],
                noise_std=spec["promotion_noise_std"],
            )

        if "PercentSalaryHike" in X_lote.columns:
            col_tr = X_train["PercentSalaryHike"].to_numpy(dtype=float)
            X_lote["PercentSalaryHike"] = _apply_shifted_int(
                X_lote["PercentSalaryHike"].to_numpy(),
                rng,
                float(col_tr.min()),
                float(col_tr.max()),
                shift=spec["salary_hike_shift"],
                noise_std=spec["salary_hike_noise_std"],
            )

        drop_prob = float(spec["ordinal_drop_prob"])
        if drop_prob > 0.0:
            for ord_col in ("JobSatisfaction", "WorkLifeBalance"):
                if ord_col in X_lote.columns:
                    col_tr = X_train[ord_col].to_numpy(dtype=float)
                    vals = X_lote[ord_col].to_numpy(dtype=int).copy()
                    mask = rng.random(len(vals)) < drop_prob
                    vals[mask] = vals[mask] - 1
                    X_lote[ord_col] = np.clip(
                        vals, int(col_tr.min()), int(col_tr.max())
                    ).astype(int)

        delta_pp = float(spec["overtime_delta_pp"])
        if delta_pp > 0.0 and "OverTime" in X_lote.columns:
            base_rate = float((X_train["OverTime"] == "Yes").mean())
            target_rate = min(0.95, base_rate + delta_pp)
            target_yes = int(round(target_rate * len(X_lote)))
            yes_mask = (X_lote["OverTime"] == "Yes").to_numpy()
            current_yes = int(yes_mask.sum())
            if target_yes > current_yes:
                no_idx = np.flatnonzero(~yes_mask)
                n_flip = min(target_yes - current_yes, len(no_idx))
                if n_flip > 0:
                    chosen = rng.choice(no_idx, size=n_flip, replace=False)
                    ot_vals = X_lote["OverTime"].to_numpy(dtype=object).copy()
                    ot_vals[chosen] = "Yes"
                    X_lote["OverTime"] = ot_vals

    # Conservar tipos originales de columnas enteras.
    for col in X_train.columns:
        if pd.api.types.is_integer_dtype(X_train[col].dtype):
            X_lote[col] = X_lote[col].astype(X_train[col].dtype)

    return SimulatedBatchResult(
        X_lote=X_lote,
        y_lote=y_lote,
        source_positions=positions,
        filas=filas,
        semilla=semilla,
        deriva=deriva,
        descripcion_deriva=spec["descripcion"],
    )


def classify_psi(psi: float) -> str:
    """Clasificación estándar del Population Stability Index (PSI)."""
    if psi < 0.10:
        return "estable (<0.10)"
    if psi < 0.25:
        return "deriva moderada (0.10-0.25)"
    return "deriva alta (>=0.25)"


def compute_psi(
    reference: Sequence[float] | np.ndarray,
    actual: Sequence[float] | np.ndarray,
    bins: int = 10,
    eps: float = 1e-6,
) -> float:
    """Calcula el Population Stability Index (PSI) entre referencia y lote nuevo.

    Para variables discretas con pocos valores distintos (<= bins), compara las
    proporciones por valor exacto; para variables continuas, usa cortes por
    cuantiles de la distribución de referencia.
    """
    ref = np.asarray(reference, dtype=float)
    act = np.asarray(actual, dtype=float)
    if len(ref) == 0 or len(act) == 0:
        raise ValueError("Los arreglos para calcular PSI no pueden estar vacíos.")

    unique_ref = np.unique(ref)
    if len(unique_ref) <= bins:
        categories = np.union1d(unique_ref, np.unique(act))
        ref_counts = np.array([(ref == c).sum() for c in categories], dtype=float)
        act_counts = np.array([(act == c).sum() for c in categories], dtype=float)
    else:
        quantiles = np.linspace(0.0, 1.0, bins + 1)
        edges = np.unique(np.quantile(ref, quantiles))
        if len(edges) <= 2:
            return 0.0
        edges[0] = -np.inf
        edges[-1] = np.inf
        ref_counts, _ = np.histogram(ref, bins=edges)
        act_counts, _ = np.histogram(act, bins=edges)
        ref_counts = ref_counts.astype(float)
        act_counts = act_counts.astype(float)

    ref_prop = np.clip(ref_counts / ref_counts.sum(), eps, None)
    act_prop = np.clip(act_counts / act_counts.sum(), eps, None)
    ref_prop = ref_prop / ref_prop.sum()
    act_prop = act_prop / act_prop.sum()

    psi = float(np.sum((act_prop - ref_prop) * np.log(act_prop / ref_prop)))
    return max(0.0, psi)


def compute_numerical_drift(
    X_train: pd.DataFrame,
    X_lote: pd.DataFrame,
    num_cols: Sequence[str],
    *,
    top_k: int = 5,
) -> tuple[list[NumericalDriftRow], list[NumericalDriftRow]]:
    """Calcula PSI y prueba KS de dos muestras para cada variable numérica.

    Devuelve ``(todas_ordenadas, top_k)``, ordenadas de mayor a menor deriva
    (PSI descendente, desempate por estadístico KS descendente).
    """
    _assert_no_sensitive_columns(list(num_cols))
    rows: list[NumericalDriftRow] = []
    for col in num_cols:
        ref = X_train[col].to_numpy(dtype=float)
        act = X_lote[col].to_numpy(dtype=float)
        psi = compute_psi(ref, act)
        ks = ks_2samp(ref, act)
        mean_tr = float(np.mean(ref))
        mean_lo = float(np.mean(act))
        rows.append(
            NumericalDriftRow(
                variable=col,
                psi=psi,
                ks_stat=float(ks.statistic),
                ks_pvalue=float(ks.pvalue),
                mean_train=mean_tr,
                mean_lote=mean_lo,
                delta_mean=mean_lo - mean_tr,
                nivel_psi=classify_psi(psi),
            )
        )
    rows.sort(key=lambda r: (r.psi, r.ks_stat), reverse=True)
    return rows, rows[:top_k]


def compute_overtime_drift(
    X_train: pd.DataFrame, X_lote: pd.DataFrame, eps: float = 1e-6
) -> OverTimeDrift:
    """Calcula el cambio en la proporción de OverTime == 'Yes' y su PSI binario."""
    p_tr = float((X_train["OverTime"] == "Yes").mean())
    p_lo = float((X_lote["OverTime"] == "Yes").mean())

    ref_vec = np.clip(np.array([1.0 - p_tr, p_tr]), eps, None)
    act_vec = np.clip(np.array([1.0 - p_lo, p_lo]), eps, None)
    ref_vec /= ref_vec.sum()
    act_vec /= act_vec.sum()
    psi = max(0.0, float(np.sum((act_vec - ref_vec) * np.log(act_vec / ref_vec))))

    return OverTimeDrift(
        prop_train=p_tr,
        prop_lote=p_lo,
        delta_pp=(p_lo - p_tr) * 100.0,
        psi=psi,
    )


def compare_predictions(
    y_test: Sequence[int] | np.ndarray,
    proba_v1: Sequence[float] | np.ndarray,
    threshold_v1: float,
    proba_v2: Sequence[float] | np.ndarray,
    threshold_v2: float,
) -> ComparisonResult:
    """Compara v1 y v2 sobre el mismo conjunto de prueba reutilizando evaluate."""
    y_arr = np.asarray(y_test, dtype=int)
    p1 = np.asarray(proba_v1, dtype=float)
    p2 = np.asarray(proba_v2, dtype=float)
    if not (len(y_arr) == len(p1) == len(p2)) or len(y_arr) == 0:
        raise ValueError("y_test, proba_v1 y proba_v2 deben tener la misma longitud (> 0).")

    metrics_v1 = evaluate.compute_metrics(y_arr, p1, threshold_v1)
    metrics_v2 = evaluate.compute_metrics(y_arr, p2, threshold_v2)
    conf_v1 = evaluate.confusion(y_arr, p1, threshold_v1)
    conf_v2 = evaluate.confusion(y_arr, p2, threshold_v2)

    pred_v1 = (p1 >= threshold_v1).astype(int)
    pred_v2 = (p2 >= threshold_v2).astype(int)
    changed_mask = pred_v1 != pred_v2
    changed_count = int(changed_mask.sum())
    changed_to_risk = int(((pred_v1 == 0) & (pred_v2 == 1)).sum())
    changed_to_no_risk = int(((pred_v1 == 1) & (pred_v2 == 0)).sum())
    abs_diff = np.abs(p2 - p1)

    return ComparisonResult(
        metrics_v1={k: float(v) for k, v in metrics_v1.items()},
        metrics_v2={k: float(v) for k, v in metrics_v2.items()},
        threshold_v1=float(threshold_v1),
        threshold_v2=float(threshold_v2),
        confusion_v1=conf_v1,
        confusion_v2=conf_v2,
        n_test=int(len(y_arr)),
        changed_count=changed_count,
        changed_pct=float(changed_count / len(y_arr)),
        changed_to_risk=changed_to_risk,
        changed_to_no_risk=changed_to_no_risk,
        mean_abs_proba_diff=float(np.mean(abs_diff)),
        max_abs_proba_diff=float(np.max(abs_diff)),
    )


def evaluate_promotion_rule(
    metrics_v1: Mapping[str, float],
    metrics_v2: Mapping[str, float],
    *,
    version_v1: int,
    version_v2: int,
    promote_requested: bool = False,
) -> PromotionDecision:
    """Evalúa la regla de promoción: recall(v2) >= recall(v1) Y F1(v2) >= F1(v1).

    Solo marca ``promovido=True`` si cumple la regla Y ``promote_requested`` es True.
    """
    r1, r2 = float(metrics_v1["recall"]), float(metrics_v2["recall"])
    f1_1, f1_2 = float(metrics_v1["f1"]), float(metrics_v2["f1"])
    cumple_recall = r2 >= r1
    cumple_f1 = f1_2 >= f1_1
    cumple_regla = cumple_recall and cumple_f1

    if cumple_regla and promote_requested:
        promovido = True
        champion_final = version_v2
        razon = (
            f"v{version_v2} cumple la regla en prueba "
            f"(recall {r2:.4f} >= {r1:.4f} y F1 {f1_2:.4f} >= {f1_1:.4f}) "
            f"y se indicó --promover: v{version_v2} pasa a champion."
        )
    elif cumple_regla:
        promovido = False
        champion_final = version_v1
        razon = (
            f"v{version_v2} cumple la regla en prueba "
            f"(recall {r2:.4f} >= {r1:.4f} y F1 {f1_2:.4f} >= {f1_1:.4f}), "
            f"pero NO se promueve por defecto (sin --promover); se conserva v{version_v1} como champion."
        )
    else:
        promovido = False
        champion_final = version_v1
        fallos = []
        if not cumple_recall:
            fallos.append(f"recall empeoró ({r2:.4f} < {r1:.4f})")
        if not cumple_f1:
            fallos.append(f"F1 empeoró ({f1_2:.4f} < {f1_1:.4f})")
        razon = (
            f"v{version_v2} NO cumple la regla de promoción ({'; '.join(fallos)}): "
            f"se conserva v{version_v1} como champion."
        )

    return PromotionDecision(
        version_v1=version_v1,
        version_v2=version_v2,
        cumple_recall=cumple_recall,
        cumple_f1=cumple_f1,
        cumple_regla=cumple_regla,
        promote_requested=promote_requested,
        promovido=promovido,
        champion_final=champion_final,
        razon=razon,
    )


def parse_model_params(model_name: str, logged_params: Mapping[str, str]) -> dict[str, Any]:
    """Reconstruye los hiperparámetros tipados del champion a partir de los params de MLflow."""
    if model_name not in train.BASE_PARAMS:
        raise ValueError(f"Modelo no soportado: '{model_name}'.")
    base = dict(train.BASE_PARAMS[model_name])
    parsed: dict[str, Any] = {}
    for key, default_val in base.items():
        if key not in logged_params:
            parsed[key] = default_val
            continue
        raw = logged_params[key]
        if raw in ("None", None):
            parsed[key] = None
        elif isinstance(default_val, tuple):
            val = ast.literal_eval(str(raw))
            if not isinstance(val, (tuple, list)):
                raise ValueError(f"Parámetro '{key}' inválido: {raw!r}")
            parsed[key] = tuple(int(x) for x in val)
        elif isinstance(default_val, bool):
            parsed[key] = str(raw).lower() == "true"
        elif isinstance(default_val, int):
            parsed[key] = int(float(raw))
        elif isinstance(default_val, float):
            parsed[key] = float(raw)
        elif default_val is None:
            parsed[key] = int(float(raw))
        else:
            parsed[key] = raw
    return parsed


# --------------------------------------------------------------------------- #
# Renderizado de reportes (Markdown y CSV sin PII ni rutas absolutas)
# --------------------------------------------------------------------------- #
def _fmt_delta(v2: float, v1: float, decimals: int = 4) -> str:
    diff = v2 - v1
    sign = "+" if diff >= 0 else ""
    return f"{sign}{diff:.{decimals}f}"


def render_markdown_report(summary: SimulationSummary) -> str:
    """Genera el informe Markdown en reports/reentrenamiento_simulado.md."""
    c = summary.comparison
    p = summary.promotion
    ot = summary.overtime_drift

    lines: list[str] = [
        "# Informe de reentrenamiento simulado (Paso 6)",
        "",
        "> **AVISO — LOTE SIMULADO:** El lote nuevo empleado en esta evaluación es **simulado** "
        "(remuestreo con reemplazo del conjunto de entrenamiento original con deriva controlada). "
        f"El conjunto de prueba ({summary.filas_test} filas) permanece intacto y jamás interviene en la generación "
        "del lote, el balanceo SMOTENC ni la selección de umbral.",
        "",
        "## 1. Parámetros del lote y configuración",
        "",
        "| Parámetro | Valor |",
        "|---|---|",
        f"| Fecha (UTC) | {summary.fecha_utc} |",
        f"| Variante | `{summary.variante}` (sin `Age`, `Gender`, `MaritalStatus`) |",
        f"| Modelo (igual al champion) | `{summary.modelo}` |",
        f"| Hiperparámetros | `{train._loggable(summary.parametros_modelo)}` |",
        f"| Versión champion evaluada (v1) | v{summary.version_v1} |",
        f"| Versión candidata registrada (v2) | v{summary.version_v2} |",
        f"| Filas entrenamiento original | {summary.filas_train_original} |",
        f"| Filas lote nuevo simulado | {summary.filas_lote} |",
        f"| Filas entrenamiento combinado (v2) | {summary.filas_train_combinado} |",
        f"| Filas conjunto de prueba (intacto) | {summary.filas_test} |",
        f"| Semilla del split (igual a v1) | {summary.semilla_split} |",
        f"| Semilla del lote simulado | {summary.semilla_lote} |",
        f"| Nivel de deriva | `{summary.deriva}` |",
        f"| Detalle de deriva aplicada | {summary.descripcion_deriva} |",
        "",
        "## 2. Comparación v1 vs v2 sobre el mismo conjunto de prueba",
        "",
        f"| Métrica | v{summary.version_v1} (champion) | v{summary.version_v2} (candidato) | Diferencia (v2 - v1) |",
        "|---|---:|---:|---:|",
        f"| Recall (clase renuncia) | {c.metrics_v1['recall']:.4f} | {c.metrics_v2['recall']:.4f} | {_fmt_delta(c.metrics_v2['recall'], c.metrics_v1['recall'])} |",
        f"| F1 | {c.metrics_v1['f1']:.4f} | {c.metrics_v2['f1']:.4f} | {_fmt_delta(c.metrics_v2['f1'], c.metrics_v1['f1'])} |",
        f"| AUC | {c.metrics_v1['auc']:.4f} | {c.metrics_v2['auc']:.4f} | {_fmt_delta(c.metrics_v2['auc'], c.metrics_v1['auc'])} |",
        f"| Precisión | {c.metrics_v1['precision']:.4f} | {c.metrics_v2['precision']:.4f} | {_fmt_delta(c.metrics_v2['precision'], c.metrics_v1['precision'])} |",
        f"| F2 | {c.metrics_v1['f2']:.4f} | {c.metrics_v2['f2']:.4f} | {_fmt_delta(c.metrics_v2['f2'], c.metrics_v1['f2'])} |",
        f"| PR-AUC | {c.metrics_v1['pr_auc']:.4f} | {c.metrics_v2['pr_auc']:.4f} | {_fmt_delta(c.metrics_v2['pr_auc'], c.metrics_v1['pr_auc'])} |",
        f"| Umbral de decisión | {c.threshold_v1:.2f} | {c.threshold_v2:.2f} | {_fmt_delta(c.threshold_v2, c.threshold_v1, 2)} |",
        "",
        "### Matrices de confusión en prueba",
        "",
        "| Versión | VN (TN) | FP | FN | VP (TP) |",
        "|---|---:|---:|---:|---:|",
        f"| v{summary.version_v1} (champion) | {c.confusion_v1['tn']} | {c.confusion_v1['fp']} | {c.confusion_v1['fn']} | {c.confusion_v1['tp']} |",
        f"| v{summary.version_v2} (candidato) | {c.confusion_v2['tn']} | {c.confusion_v2['fp']} | {c.confusion_v2['fn']} | {c.confusion_v2['tp']} |",
        "",
        "### Cambios en predicciones individuales (conjunto de prueba)",
        "",
        "| Indicador | Valor |",
        "|---|---:|",
        f"| Empleados evaluados (prueba) | {c.n_test} |",
        f"| Empleados cuya clasificación cambia | {c.changed_count} ({c.changed_pct:.2%}) |",
        f"| Pasan a riesgo (0 -> 1) | {c.changed_to_risk} |",
        f"| Salen de riesgo (1 -> 0) | {c.changed_to_no_risk} |",
        f"| Cambio promedio absoluto de probabilidad | {c.mean_abs_proba_diff:.4f} |",
        f"| Cambio máximo absoluto de probabilidad | {c.max_abs_proba_diff:.4f} |",
        "",
        "## 3. Deriva de datos (entrenamiento original vs lote nuevo simulado)",
        "",
        "### Top 5 variables numéricas con mayor deriva",
        "",
        "| # | Variable | PSI | KS | p-valor KS | Media train | Media lote | Interpretación PSI |",
        "|---:|---|---:|---:|---:|---:|---:|---|",
    ]

    for idx, row in enumerate(summary.top5_drift, start=1):
        lines.append(
            f"| {idx} | `{row.variable}` | {row.psi:.4f} | {row.ks_stat:.4f} | "
            f"{row.ks_pvalue:.4g} | {row.mean_train:.2f} | {row.mean_lote:.2f} | {row.nivel_psi} |"
        )

    lines.extend(
        [
            "",
            "### Deriva en `OverTime` (proporción de horas extra)",
            "",
            "| Variable | Train original (`Yes`) | Lote nuevo (`Yes`) | Cambio (pp) | PSI binario |",
            "|---|---:|---:|---:|---:|",
            f"| `OverTime` | {ot.prop_train:.2%} | {ot.prop_lote:.2%} | {ot.delta_pp:+.2f} pp | {ot.psi:.4f} |",
            "",
            "### Detalle completo de deriva en variables numéricas",
            "",
            "| Variable | PSI | KS | p-valor KS | Media train | Media lote | Interpretación PSI |",
            "|---|---:|---:|---:|---:|---:|---|",
        ]
    )

    for row in summary.numerical_drift:
        lines.append(
            f"| `{row.variable}` | {row.psi:.4f} | {row.ks_stat:.4f} | "
            f"{row.ks_pvalue:.4g} | {row.mean_train:.2f} | {row.mean_lote:.2f} | {row.nivel_psi} |"
        )

    lines.extend(
        [
            "",
            "## 4. Decisión de promoción",
            "",
            "| Criterio | Resultado |",
            "|---|---|",
            f"| Regla | `recall(v2) >= recall(v1)` Y `F1(v2) >= F1(v1)` en el conjunto de prueba |",
            f"| Cumple recall | {'Sí' if p.cumple_recall else 'No'} ({c.metrics_v2['recall']:.4f} vs {c.metrics_v1['recall']:.4f}) |",
            f"| Cumple F1 | {'Sí' if p.cumple_f1 else 'No'} ({c.metrics_v2['f1']:.4f} vs {c.metrics_v1['f1']:.4f}) |",
            f"| Cumple regla completa | {'Sí' if p.cumple_regla else 'No'} |",
            f"| Bandera `--promover` solicitada | {'Sí' if p.promote_requested else 'No'} |",
            f"| Promovido a `champion` | {'Sí' if p.promovido else 'No'} |",
            f"| Versión `champion` vigente | v{p.champion_final} |",
            f"| Razón | {p.razon} |",
            "",
            "## 5. Limitaciones del reentrenamiento simulado",
            "",
        ]
    )
    for lim in SIMULATED_LIMITATIONS:
        lines.append(f"- {lim}")
    lines.append("")
    return "\n".join(lines)


def write_csv_report(summary: SimulationSummary, path: Path) -> Path:
    """Escribe el resumen estructurado en CSV (UTF-8 con BOM, sin PII ni rutas absolutas)."""
    c = summary.comparison
    p = summary.promotion
    ot = summary.overtime_drift

    rows: list[dict[str, Any]] = [
        {"seccion": "parametros", "clave": "fecha_utc", "valor_v1": summary.fecha_utc, "valor_v2": "", "diferencia": "", "detalle": ""},
        {"seccion": "parametros", "clave": "variante", "valor_v1": summary.variante, "valor_v2": summary.variante, "diferencia": "", "detalle": "sin Age, Gender, MaritalStatus"},
        {"seccion": "parametros", "clave": "modelo", "valor_v1": summary.modelo, "valor_v2": summary.modelo, "diferencia": "", "detalle": str(train._loggable(summary.parametros_modelo))},
        {"seccion": "parametros", "clave": "version", "valor_v1": summary.version_v1, "valor_v2": summary.version_v2, "diferencia": "", "detalle": "origen=simulado"},
        {"seccion": "parametros", "clave": "filas_train", "valor_v1": summary.filas_train_original, "valor_v2": summary.filas_train_combinado, "diferencia": summary.filas_lote, "detalle": f"filas_lote={summary.filas_lote}; filas_test={summary.filas_test}"},
        {"seccion": "parametros", "clave": "deriva", "valor_v1": "original", "valor_v2": summary.deriva, "diferencia": "", "detalle": f"semilla_split={summary.semilla_split}; semilla_lote={summary.semilla_lote}"},
    ]

    for metric_key in ("recall", "f1", "auc", "precision", "f2", "pr_auc"):
        v1_val = c.metrics_v1[metric_key]
        v2_val = c.metrics_v2[metric_key]
        rows.append(
            {
                "seccion": "metricas_test",
                "clave": metric_key,
                "valor_v1": round(v1_val, 6),
                "valor_v2": round(v2_val, 6),
                "diferencia": round(v2_val - v1_val, 6),
                "detalle": "",
            }
        )

    rows.append(
        {
            "seccion": "metricas_test",
            "clave": "umbral",
            "valor_v1": round(c.threshold_v1, 4),
            "valor_v2": round(c.threshold_v2, 4),
            "diferencia": round(c.threshold_v2 - c.threshold_v1, 4),
            "detalle": "",
        }
    )

    for cm_key in ("tn", "fp", "fn", "tp"):
        v1_cm = c.confusion_v1[cm_key]
        v2_cm = c.confusion_v2[cm_key]
        rows.append(
            {
                "seccion": "matriz_confusion",
                "clave": cm_key,
                "valor_v1": v1_cm,
                "valor_v2": v2_cm,
                "diferencia": v2_cm - v1_cm,
                "detalle": "",
            }
        )

    rows.extend(
        [
            {"seccion": "cambios_prediccion", "clave": "clasificacion_cambia_count", "valor_v1": "", "valor_v2": c.changed_count, "diferencia": round(c.changed_pct, 6), "detalle": f"0->1:{c.changed_to_risk}; 1->0:{c.changed_to_no_risk}"},
            {"seccion": "cambios_prediccion", "clave": "cambio_promedio_abs_proba", "valor_v1": "", "valor_v2": round(c.mean_abs_proba_diff, 6), "diferencia": "", "detalle": f"max_abs_diff={c.max_abs_proba_diff:.6f}"},
        ]
    )

    top5_vars = {r.variable for r in summary.top5_drift}
    for row in summary.numerical_drift:
        rows.append(
            {
                "seccion": "deriva_numerica",
                "clave": row.variable,
                "valor_v1": round(row.mean_train, 4),
                "valor_v2": round(row.mean_lote, 4),
                "diferencia": round(row.psi, 6),
                "detalle": (
                    f"ks={row.ks_stat:.6f}; ks_p={row.ks_pvalue:.6g}; "
                    f"nivel={row.nivel_psi}; top5={'si' if row.variable in top5_vars else 'no'}"
                ),
            }
        )

    rows.append(
        {
            "seccion": "deriva_categorica",
            "clave": "OverTime_Yes",
            "valor_v1": round(ot.prop_train, 6),
            "valor_v2": round(ot.prop_lote, 6),
            "diferencia": round(ot.delta_pp, 4),
            "detalle": f"psi_binario={ot.psi:.6f}",
        }
    )

    rows.extend(
        [
            {"seccion": "promocion", "clave": "cumple_regla", "valor_v1": "", "valor_v2": p.cumple_regla, "diferencia": "", "detalle": f"cumple_recall={p.cumple_recall}; cumple_f1={p.cumple_f1}"},
            {"seccion": "promocion", "clave": "promovido", "valor_v1": p.version_v1, "valor_v2": p.champion_final, "diferencia": "", "detalle": p.razon},
        ]
    )

    path.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = ["seccion", "clave", "valor_v1", "valor_v2", "diferencia", "detalle"]
    with path.open("w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)
    return path


# --------------------------------------------------------------------------- #
# Orquestación principal (reutiliza prepare, train, evaluate y tracking)
# --------------------------------------------------------------------------- #
def _load_champion_info(tracking_uri: str) -> dict[str, Any]:
    tracking.setup(tracking_uri)
    client = MlflowClient()
    mv = client.get_model_version_by_alias(tracking.MODEL_NAME, "champion")
    run = client.get_run(mv.run_id)
    variant = mv.tags.get("variante") or run.data.tags.get("variante") or VARIANT
    if variant != VARIANT:
        raise ValueError(
            f"El champion actual (v{mv.version}) pertenece a la variante '{variant}', "
            f"se esperaba '{VARIANT}'."
        )
    model_name = mv.tags.get("modelo") or run.data.tags.get("modelo") or "mlp"
    params = parse_model_params(model_name, run.data.params)
    threshold = tracking.get_threshold("champion")
    model = tracking.load_model("champion")
    return {
        "version": int(mv.version),
        "run_id": mv.run_id,
        "variant": variant,
        "model_name": model_name,
        "params": params,
        "threshold": threshold,
        "model": model,
    }


def _train_candidate_v2(
    X_train_raw: pd.DataFrame,
    y_train_raw: pd.Series,
    X_lote_raw: pd.DataFrame,
    y_lote: pd.Series,
    *,
    preprocessor,
    cat_cols: list[str],
    num_cols: list[str],
    dummy_idx: list[int],
    model_name: str,
    model_params: dict[str, Any],
    seed: int,
    folds: int,
) -> tuple[Any, dict[str, Any], float]:
    """Entrena v2 con train_original + lote_nuevo (SMOTENC solo en entrenamiento)."""
    X_comb_raw = pd.concat([X_train_raw.reset_index(drop=True), X_lote_raw.reset_index(drop=True)], ignore_index=True)
    y_comb = pd.concat([y_train_raw.reset_index(drop=True), y_lote.reset_index(drop=True)], ignore_index=True)

    # Validación cruzada sobre entrenamiento combinado sin balancear; SMOTENC dentro de cada pliegue.
    X_comb_proc = preprocessor.transform(X_comb_raw)
    X_np = X_comb_proc.to_numpy(dtype=float)
    y_np = y_comb.to_numpy()
    fold_data = evaluate.make_folds(X_np, y_np, dummy_idx, n_splits=folds, seed=seed)
    oof = evaluate.oof_proba(
        lambda: train.make_model(model_name, model_params, seed),
        X_np,
        y_np,
        fold_data,
    )
    cv_result = evaluate.score_oof(y_np, oof, fold_data)
    threshold_v2 = evaluate.best_threshold(y_np, oof)

    # Reentrenamiento final con SMOTENC aplicado exclusivamente al entrenamiento combinado.
    X_res_raw, y_res = prepare.resample_train(
        X_comb_raw, y_comb, seed=seed, cat_cols=cat_cols, num_cols=num_cols
    )
    X_res_proc = preprocessor.transform(X_res_raw)
    model_v2 = train.make_model(model_name, model_params, seed).fit(X_res_proc, y_res)
    return model_v2, cv_result, threshold_v2


def run_retraining_simulation(
    *,
    filas: int = DEFAULT_FILAS,
    semilla: int = DEFAULT_SEMILLA,
    deriva: str = DEFAULT_DERIVA,
    promover: bool = False,
    raw_csv_path: Path = DEFAULT_RAW_CSV,
    root: Path = prepare.ROOT,
    output_dir: Path = DEFAULT_SALIDA,
    tracking_uri: str = tracking.DEFAULT_URI,
    folds: int = DEFAULT_FOLDS,
) -> SimulationSummary:
    """Ejecuta el flujo completo de simulación de reentrenamiento y guarda reportes."""
    d = train.load_variant(VARIANT, root=root)
    meta = d["meta"]
    seed_split = int(meta["semilla"])
    test_size = float(meta["test_size"])

    cat_cols, num_cols = prepare.feature_columns(exclude=prepare.SENSITIVE_COLS)
    feature_cols = cat_cols + num_cols
    _assert_no_sensitive_columns(feature_cols)

    df_raw = prepare.load_raw(raw_csv_path)
    X_train_raw, X_test_raw, y_train_raw, y_test_raw, ids_train, ids_test = prepare.split_data(
        df_raw, seed=seed_split, test_size=test_size, feature_cols=feature_cols
    )

    if not set(ids_train).isdisjoint(set(ids_test)):
        raise RuntimeError("Se detectó solapamiento entre IDs de entrenamiento y prueba.")

    split_ids_path = d["data_dir"] / "split_ids.csv"
    if split_ids_path.exists():
        saved_splits = pd.read_csv(split_ids_path)
        saved_test_ids = set(saved_splits.loc[saved_splits["split"] == "test", prepare.ID_COL])
        if saved_test_ids != set(ids_test):
            raise RuntimeError(
                "El split reconstruido no coincide con data/processed/sin_sensibles/split_ids.csv."
            )

    preprocessor = joblib.load(d["model_dir"] / "preprocessor.joblib")
    X_te_proc = d["X_te"]
    y_te = d["y_te"]

    # Verificación de integridad: el conjunto de prueba procesado coincide con el split intacto.
    X_test_check = preprocessor.transform(X_test_raw).reset_index(drop=True)
    if X_test_check.shape != X_te_proc.shape or not np.allclose(
        X_test_check.to_numpy(dtype=float), X_te_proc.to_numpy(dtype=float), atol=1e-6
    ):
        raise RuntimeError(
            "El conjunto de prueba transformado no coincide con data/processed/sin_sensibles/test.csv."
        )

    champ = _load_champion_info(tracking_uri)

    # 1) Generar lote nuevo SIMULADO únicamente a partir de X_train_raw / y_train_raw.
    batch = generate_simulated_batch(
        X_train_raw, y_train_raw, filas=filas, semilla=semilla, deriva=deriva
    )

    # 2) Calcular deriva de datos (entrenamiento original vs lote nuevo simulado).
    all_drift, top5_drift = compute_numerical_drift(X_train_raw, batch.X_lote, num_cols, top_k=5)
    overtime_drift = compute_overtime_drift(X_train_raw, batch.X_lote)

    # 3) Entrenar candidato v2 con train original + lote nuevo (sin tocar la prueba).
    model_v2, cv_result_v2, threshold_v2 = _train_candidate_v2(
        X_train_raw,
        y_train_raw,
        batch.X_lote,
        batch.y_lote,
        preprocessor=preprocessor,
        cat_cols=cat_cols,
        num_cols=num_cols,
        dummy_idx=d["dummy_idx"],
        model_name=champ["model_name"],
        model_params=champ["params"],
        seed=seed_split,
        folds=folds,
    )

    # 4) Comparar v1 vs v2 sobre el MISMO conjunto de prueba intacto.
    proba_v1 = champ["model"].predict_proba(X_te_proc)[:, 1]
    proba_v2 = model_v2.predict_proba(X_te_proc)[:, 1]
    comparison = compare_predictions(
        y_te, proba_v1, champ["threshold"], proba_v2, threshold_v2
    )

    # 5) Registrar candidato v2 en el registro existente de MLflow con etiquetas requeridas.
    mlflow_info = tracking.log_final_run(
        VARIANT,
        champ["model_name"],
        model_v2,
        train._loggable(champ["params"]),
        cv_result_v2,
        comparison.metrics_v2,
        comparison.confusion_v2,
        meta,
        d["data_dir"],
        d["model_dir"],
        register=True,
        umbral=threshold_v2,
        seleccion="reentrenamiento_simulado",
    )
    version_v2 = int(mlflow_info["version"])
    run_id_v2 = str(mlflow_info["run_id"])

    client = MlflowClient()
    extra_tags = {
        "origen": "simulado",
        "filas_lote": str(filas),
        "deriva": deriva,
        "semilla_lote": str(semilla),
    }
    for tag_key, tag_val in extra_tags.items():
        client.set_tag(run_id_v2, tag_key, tag_val)
        client.set_model_version_tag(tracking.MODEL_NAME, str(version_v2), tag_key, tag_val)

    # 6) Evaluar regla de promoción y promover solo si cumple y se solicitó --promover.
    promotion = evaluate_promotion_rule(
        comparison.metrics_v1,
        comparison.metrics_v2,
        version_v1=champ["version"],
        version_v2=version_v2,
        promote_requested=promover,
    )
    if promotion.promovido:
        tracking.promote(version_v2)

    summary = SimulationSummary(
        fecha_utc=datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC"),
        variante=VARIANT,
        modelo=champ["model_name"],
        parametros_modelo=champ["params"],
        semilla_split=seed_split,
        semilla_lote=semilla,
        filas_train_original=int(len(X_train_raw)),
        filas_lote=filas,
        filas_train_combinado=int(len(X_train_raw) + len(batch.X_lote)),
        filas_test=int(len(y_te)),
        deriva=deriva,
        descripcion_deriva=batch.descripcion_deriva,
        version_v1=champ["version"],
        version_v2=version_v2,
        run_id_v2=run_id_v2,
        comparison=comparison,
        numerical_drift=tuple(all_drift),
        top5_drift=tuple(top5_drift),
        overtime_drift=overtime_drift,
        promotion=promotion,
    )

    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "reentrenamiento_simulado.md").write_text(
        render_markdown_report(summary), encoding="utf-8"
    )
    write_csv_report(summary, out_dir / "reentrenamiento_simulado.csv")
    return summary


def format_console_summary(summary: SimulationSummary) -> str:
    """Resumen compacto para consola (sin datos personales ni rutas absolutas)."""
    c = summary.comparison
    p = summary.promotion
    ot = summary.overtime_drift
    lines = [
        "=== Reentrenamiento simulado (Paso 6 — lote SIMULADO) ===",
        f"Fecha UTC: {summary.fecha_utc} | Variante: {summary.variante} | Modelo: {summary.modelo}",
        (
            f"Lote simulado: filas={summary.filas_lote}, semilla={summary.semilla_lote}, "
            f"deriva={summary.deriva} | Train: {summary.filas_train_original} -> "
            f"{summary.filas_train_combinado} | Test intacto: {summary.filas_test}"
        ),
        f"Versiones MLflow: champion v{summary.version_v1} vs candidato v{summary.version_v2}",
        "",
        "Métricas sobre el mismo conjunto de prueba:",
        f"  Recall:    v{summary.version_v1}={c.metrics_v1['recall']:.4f}  v{summary.version_v2}={c.metrics_v2['recall']:.4f}  ({_fmt_delta(c.metrics_v2['recall'], c.metrics_v1['recall'])})",
        f"  F1:        v{summary.version_v1}={c.metrics_v1['f1']:.4f}  v{summary.version_v2}={c.metrics_v2['f1']:.4f}  ({_fmt_delta(c.metrics_v2['f1'], c.metrics_v1['f1'])})",
        f"  AUC:       v{summary.version_v1}={c.metrics_v1['auc']:.4f}  v{summary.version_v2}={c.metrics_v2['auc']:.4f}  ({_fmt_delta(c.metrics_v2['auc'], c.metrics_v1['auc'])})",
        f"  Precisión: v{summary.version_v1}={c.metrics_v1['precision']:.4f}  v{summary.version_v2}={c.metrics_v2['precision']:.4f}  ({_fmt_delta(c.metrics_v2['precision'], c.metrics_v1['precision'])})",
        f"  Umbral:    v{summary.version_v1}={c.threshold_v1:.2f}    v{summary.version_v2}={c.threshold_v2:.2f}",
        f"  Confusión v{summary.version_v1}: VN={c.confusion_v1['tn']} FP={c.confusion_v1['fp']} FN={c.confusion_v1['fn']} VP={c.confusion_v1['tp']}",
        f"  Confusión v{summary.version_v2}: VN={c.confusion_v2['tn']} FP={c.confusion_v2['fp']} FN={c.confusion_v2['fn']} VP={c.confusion_v2['tp']}",
        (
            f"  Cambios de clasificación: {c.changed_count}/{c.n_test} ({c.changed_pct:.2%}; "
            f"0->1: {c.changed_to_risk}, 1->0: {c.changed_to_no_risk}) | "
            f"Cambio prom. abs. prob.: {c.mean_abs_proba_diff:.4f}"
        ),
        "",
        "Top 5 variables numéricas con mayor deriva (train original vs lote nuevo):",
    ]
    for i, r in enumerate(summary.top5_drift, start=1):
        lines.append(f"  {i}. {r.variable:<24} PSI={r.psi:.4f}  KS={r.ks_stat:.4f} (p={r.ks_pvalue:.3g})")
    lines.append(
        f"  OverTime='Yes': train={ot.prop_train:.2%} -> lote={ot.prop_lote:.2%} ({ot.delta_pp:+.2f} pp)"
    )
    lines.extend(
        [
            "",
            f"Decisión de promoción: {'PROMOVIDO' if p.promovido else 'NO PROMOVIDO'} "
            f"(champion vigente: v{p.champion_final})",
            f"  Razón: {p.razon}",
            "Reportes generados: reports/reentrenamiento_simulado.md y reports/reentrenamiento_simulado.csv",
        ]
    )
    return "\n".join(lines)


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Paso 6: simular reentrenamiento con lote nuevo y comparar v1 vs v2."
    )
    parser.add_argument(
        "--filas",
        type=int,
        default=DEFAULT_FILAS,
        help=f"Cantidad de filas del lote nuevo simulado (por defecto: {DEFAULT_FILAS}).",
    )
    parser.add_argument(
        "--semilla",
        type=int,
        default=DEFAULT_SEMILLA,
        help=f"Semilla aleatoria para generar el lote simulado (por defecto: {DEFAULT_SEMILLA}).",
    )
    parser.add_argument(
        "--deriva",
        choices=list(VALID_DERIVAS),
        default=DEFAULT_DERIVA,
        help=f"Nivel de deriva controlada en el lote simulado (por defecto: {DEFAULT_DERIVA}).",
    )
    parser.add_argument(
        "--promover",
        action="store_true",
        help="Si se indica y v2 cumple la regla (recall y F1 >= v1), promueve v2 a champion.",
    )
    parser.add_argument(
        "--input",
        type=Path,
        default=DEFAULT_RAW_CSV,
        help="Ruta al CSV crudo de IBM HR.",
    )
    parser.add_argument(
        "--salida",
        type=Path,
        default=DEFAULT_SALIDA,
        help="Carpeta de salida para los reportes Markdown y CSV.",
    )
    parser.add_argument(
        "--folds",
        type=int,
        default=DEFAULT_FOLDS,
        help=f"Número de pliegues para validación cruzada de v2 (por defecto: {DEFAULT_FOLDS}).",
    )
    parser.add_argument(
        "--tracking-uri",
        default=tracking.DEFAULT_URI,
        help="URI de MLflow (por defecto, el registro local mlflow.db).",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    summary = run_retraining_simulation(
        filas=args.filas,
        semilla=args.semilla,
        deriva=args.deriva,
        promover=args.promover,
        raw_csv_path=args.input,
        output_dir=args.salida,
        tracking_uri=args.tracking_uri,
        folds=args.folds,
    )
    print(format_console_summary(summary))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
