"""Métricas y validación cruzada con balanceo dentro de cada pliegue (HU11).

Evaluación justa para todos los modelos:
  * SMOTENC solo sobre la parte de entrenamiento de cada pliegue.
  * El umbral de decisión de cada modelo se elige para maximizar F2 usando las
    predicciones de los OTROS pliegues, nunca las del pliegue que se evalúa.
"""
from __future__ import annotations

import numpy as np
from imblearn.over_sampling import SMOTENC
from sklearn.metrics import (
    average_precision_score,
    confusion_matrix,
    f1_score,
    fbeta_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedKFold

METRICS = ["recall", "precision", "f1", "f2", "auc", "pr_auc"]
THRESHOLD = 0.5
THRESHOLD_GRID = np.round(np.arange(0.05, 0.96, 0.01), 2)


def compute_metrics(y_true, proba, threshold: float = THRESHOLD) -> dict:
    """Métricas de la clase positiva (renuncia). Recall y F2 priorizan no perder renuncias."""
    y_true = np.asarray(y_true)
    pred = (np.asarray(proba) >= threshold).astype(int)
    return {
        "recall": recall_score(y_true, pred, zero_division=0),
        "precision": precision_score(y_true, pred, zero_division=0),
        "f1": f1_score(y_true, pred, zero_division=0),
        "f2": fbeta_score(y_true, pred, beta=2, zero_division=0),
        "auc": roc_auc_score(y_true, proba),
        "pr_auc": average_precision_score(y_true, proba),
    }


def confusion(y_true, proba, threshold: float = THRESHOLD) -> dict:
    pred = (np.asarray(proba) >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, pred, labels=[0, 1]).ravel()
    return {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)}


def best_threshold(y_true, proba, beta: float = 2.0, grid=THRESHOLD_GRID) -> float:
    """Umbral que maximiza F-beta. Si varios empatan, toma el del medio (más estable)."""
    y_true, proba = np.asarray(y_true), np.asarray(proba)
    scores = np.array(
        [fbeta_score(y_true, (proba >= t).astype(int), beta=beta, zero_division=0) for t in grid]
    )
    tied = np.flatnonzero(np.isclose(scores, scores.max()))
    return float(grid[tied[len(tied) // 2]])


def make_folds(X, y, dummy_idx, n_splits: int = 5, seed: int = 42) -> list[dict]:
    """Pliegues estratificados; cada uno trae su entrenamiento ya balanceado con SMOTENC.

    Las columnas one-hot (dummy_idx) se tratan como categóricas, así los sintéticos
    siguen siendo 0/1. El balanceo se calcula una vez y se reutiliza para todos los
    modelos y configuraciones, de modo que todos se comparan con los mismos datos.
    """
    X = np.asarray(X, dtype=float)
    y = np.asarray(y)
    skf = StratifiedKFold(n_splits=n_splits, shuffle=True, random_state=seed)
    folds = []
    for tr, va in skf.split(X, y):
        smote = SMOTENC(categorical_features=list(dummy_idx), random_state=seed)
        X_bal, y_bal = smote.fit_resample(X[tr], y[tr])
        folds.append({"va": va, "X_bal": X_bal, "y_bal": y_bal})
    return folds


def oof_proba(make, X, y, folds: list[dict]) -> np.ndarray:
    """Probabilidad de renuncia de cada fila, predicha por el modelo que NO la vio entrenar."""
    X = np.asarray(X, dtype=float)
    oof = np.zeros(len(y))
    for f in folds:
        model = make().fit(f["X_bal"], f["y_bal"])
        oof[f["va"]] = model.predict_proba(X[f["va"]])[:, 1]
    return oof


def score_oof(y, oof, folds: list[dict], tune_threshold: bool = True) -> dict:
    """Métricas por pliegue. Con tune_threshold, el umbral del pliegue k se elige con los demás."""
    y = np.asarray(y)
    per_fold = []
    for k, f in enumerate(folds):
        if tune_threshold:
            otros = np.concatenate([g["va"] for j, g in enumerate(folds) if j != k])
            t = best_threshold(y[otros], oof[otros])
        else:
            t = THRESHOLD
        m = compute_metrics(y[f["va"]], oof[f["va"]], t)
        m["umbral"] = t
        per_fold.append(m)
    return {
        "folds": per_fold,
        "mean": {m: float(np.mean([f[m] for f in per_fold])) for m in METRICS},
        "std": {m: float(np.std([f[m] for f in per_fold])) for m in METRICS},
    }


def cross_validate(factories: dict, X, y, dummy_idx, n_splits=5, seed=42, tune_threshold=True) -> dict:
    """Validación cruzada de varios modelos sobre el entrenamiento SIN balancear."""
    folds = make_folds(X, y, dummy_idx, n_splits, seed)
    return {
        name: score_oof(y, oof_proba(make, X, y, folds), folds, tune_threshold)
        for name, make in factories.items()
    }


def select_best(results: dict, criterion: str = "f2") -> str:
    """Mejor modelo por F2 medio (recall pesa 4 veces más que la precisión); desempata por AUC."""
    return max(results, key=lambda n: (results[n]["mean"][criterion], results[n]["mean"]["auc"]))
