"""HU11 — Entrenar y evaluar modelos (modelos base y MLP en PyTorch).

Dos etapas, para no usar nunca el conjunto de prueba para decidir:

  cv     Validación cruzada sobre el entrenamiento (sin tocar la prueba). Compara
         modelos y variantes. Con --search, cada modelo prueba una grilla corta de
         hiperparámetros (las mismas reglas para todos, no solo para el MLP).
  final  Con la variante elegida: el mejor modelo por CV se reentrena con todo el
         entrenamiento balanceado, se evalúa UNA vez en la prueba con su umbral
         y se registra en MLflow como una nueva versión.

Uso:
    python -m retencion.models.train --stage cv --variant ambas --search
    python -m retencion.models.train --stage final --variant sin_sensibles --search
"""
from __future__ import annotations

import argparse
import itertools
import json
from pathlib import Path

import pandas as pd
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression

from retencion.data.prepare import ROOT, TARGET
from retencion.models import evaluate

VARIANTS = {
    "completo": Path(),
    "sin_sensibles": Path("sin_sensibles"),
}
ALL_MODELS = ["logreg", "random_forest", "gradient_boosting", "mlp"]
DEFAULT_URI = f"sqlite:///{(ROOT / 'mlflow.db').as_posix()}"

# Configuración base de cada modelo (cuando no se usa --search).
BASE_PARAMS = {
    "logreg": {"C": 1.0, "max_iter": 2000},
    "random_forest": {"n_estimators": 300, "min_samples_leaf": 3, "max_depth": None},
    "gradient_boosting": {"n_estimators": 200, "max_depth": 3, "learning_rate": 0.05},
    "mlp": {"hidden": (64, 32), "dropout": 0.3, "lr": 1e-3, "weight_decay": 1e-4,
            "epochs": 60, "batch_size": 64},
}

# Grillas cortas de --search: 4 configuraciones por modelo base y 8 para el MLP.
GRIDS = {
    "logreg": {"C": [0.01, 0.1, 1.0, 10.0]},
    "random_forest": {"min_samples_leaf": [3, 10], "max_depth": [None, 6]},
    "gradient_boosting": {"n_estimators": [100, 200], "max_depth": [2, 3]},
    "mlp": {"hidden": [(32,), (64, 32)], "dropout": [0.3, 0.5], "weight_decay": [1e-4, 1e-2]},
}


def make_model(name: str, params: dict, seed: int = 42):
    if name == "logreg":
        return LogisticRegression(**params, random_state=seed)
    if name == "random_forest":
        return RandomForestClassifier(**params, random_state=seed, n_jobs=-1)
    if name == "gradient_boosting":
        return GradientBoostingClassifier(**params, random_state=seed)
    if name == "mlp":
        from retencion.models.mlp import TorchMLPClassifier  # PyTorch solo se importa si se usa el MLP

        return TorchMLPClassifier(**params, seed=seed)
    raise ValueError(f"Modelo desconocido: {name}. Opciones: {ALL_MODELS}")


def build_models(seed: int = 42, mlp_epochs: int = 60, include=None) -> tuple[dict, dict]:
    """Devuelve (fábricas de modelos, parámetros base de cada uno)."""
    include = ALL_MODELS if include is None else list(include)
    unknown = set(include) - set(ALL_MODELS)
    if unknown:
        raise ValueError(f"Modelos desconocidos: {sorted(unknown)}. Opciones: {ALL_MODELS}")
    params = {k: dict(BASE_PARAMS[k]) for k in include}
    if "mlp" in params:
        params["mlp"]["epochs"] = mlp_epochs
    factories = {k: (lambda k=k: make_model(k, params[k], seed)) for k in include}
    return factories, params


def candidates(name: str, base: dict) -> list[dict]:
    """Configuraciones a probar para un modelo: la grilla corta sobre la configuración base."""
    grid = GRIDS[name]
    keys = list(grid)
    return [{**base, **dict(zip(keys, combo))} for combo in itertools.product(*grid.values())]


def _loggable(params: dict) -> dict:
    return {k: (v if isinstance(v, (int, float, str, bool)) or v is None else str(v))
            for k, v in params.items()}


def load_variant(variant: str, root: Path = ROOT) -> dict:
    sub = VARIANTS[variant]
    data_dir = root / "data" / "processed" / sub
    model_dir = root / "models" / "preprocessor" / sub
    if not (data_dir / "metadata.json").exists():
        flag = "" if variant == "completo" else " --exclude-sensitive"
        raise FileNotFoundError(
            f"No hay datos preparados para '{variant}'. Ejecuta primero: "
            f"python -m retencion.data.prepare{flag}"
        )
    meta = json.loads((data_dir / "metadata.json").read_text(encoding="utf-8"))

    def read(name):
        df = pd.read_csv(data_dir / name)
        return df.drop(columns=TARGET), df[TARGET]

    X_tr, y_tr = read("train_original.csv")
    X_bal, y_bal = read("train_resampled.csv")
    X_te, y_te = read("test.csv")

    numericas = set(meta["columnas"]["numericas"])
    dummy_idx = [i for i, c in enumerate(X_tr.columns) if c not in numericas]
    return dict(
        variant=variant, meta=meta, data_dir=data_dir, model_dir=model_dir,
        X_tr=X_tr, y_tr=y_tr, X_bal=X_bal, y_bal=y_bal, X_te=X_te, y_te=y_te,
        dummy_idx=dummy_idx,
    )


def run_cv(variant: str, folds: int, seed: int, mlp_epochs: int, use_mlflow: bool,
           root: Path = ROOT, models=None, search: bool = False) -> dict:
    """Validación cruzada de todos los modelos (con o sin búsqueda de hiperparámetros).

    Devuelve, por modelo: resultados por pliegue, mejores parámetros, umbral elegido
    (sobre todas las predicciones fuera de pliegue) y todas las configuraciones probadas.
    """
    d = load_variant(variant, root)
    X, y = d["X_tr"].to_numpy(dtype=float), d["y_tr"].to_numpy()
    fold_data = evaluate.make_folds(X, y, d["dummy_idx"], folds, seed)
    _, base_params = build_models(seed, mlp_epochs, models)

    out = {"data": d, "results": {}, "params": {}, "thresholds": {}, "tried": {}}
    for name, base in base_params.items():
        best = None
        tried = []
        for params in (candidates(name, base) if search else [base]):
            oof = evaluate.oof_proba(lambda: make_model(name, params, seed), X, y, fold_data)
            res = evaluate.score_oof(y, oof, fold_data)
            tried.append({"params": params, "mean": res["mean"], "std": res["std"]})
            key = (res["mean"]["f2"], res["mean"]["auc"])
            if best is None or key > best[0]:
                best = (key, params, res, oof)
        _, params, res, oof = best
        out["results"][name] = res
        out["params"][name] = params
        out["thresholds"][name] = evaluate.best_threshold(y, oof)
        out["tried"][name] = tried

    if use_mlflow:
        from retencion.models import tracking

        for name, res in out["results"].items():
            tracking.log_cv_run(
                variant, name,
                {**_loggable(out["params"][name]), "umbral": out["thresholds"][name],
                 "configs_probadas": len(out["tried"][name])},
                res, d["meta"],
            )
    return out


def cv_table(results: dict, variant: str, thresholds: dict | None = None) -> pd.DataFrame:
    rows = []
    for name, r in results.items():
        row = {"variante": variant, "modelo": name}
        for m in evaluate.METRICS:
            row[m] = f"{r['mean'][m]:.3f} ± {r['std'][m]:.3f}"
        if thresholds is not None:
            row["umbral"] = f"{thresholds[name]:.2f}"
        row["_f2"] = r["mean"]["f2"]
        rows.append(row)
    return pd.DataFrame(rows).sort_values("_f2", ascending=False).drop(columns="_f2")


def tried_table(out: dict, variant: str) -> pd.DataFrame:
    rows = []
    for name, tried in out["tried"].items():
        for t in tried:
            rows.append({"variante": variant, "modelo": name, "parametros": str(_loggable(t["params"])),
                         **{m: round(t["mean"][m], 4) for m in evaluate.METRICS}})
    return pd.DataFrame(rows)


def run_final(variant: str, folds: int, seed: int, mlp_epochs: int, use_mlflow: bool,
              register: bool = True, root: Path = ROOT, models=None, search: bool = False,
              force_model: str | None = None):
    cv = run_cv(variant, folds, seed, mlp_epochs, use_mlflow, root, models, search)
    d, results = cv["data"], cv["results"]
    if force_model is not None and force_model not in results:
        raise ValueError(f"--model {force_model} no está entre los modelos evaluados: {list(results)}")
    best = force_model or evaluate.select_best(results)  # selección manual solo si el equipo la pide
    params, threshold = cv["params"][best], cv["thresholds"][best]

    model = make_model(best, params, seed).fit(d["X_bal"], d["y_bal"])  # entrenamiento balanceado completo
    proba = model.predict_proba(d["X_te"])[:, 1]  # la prueba se usa una sola vez
    test_metrics = evaluate.compute_metrics(d["y_te"], proba, threshold)
    test_at_05 = evaluate.compute_metrics(d["y_te"], proba, evaluate.THRESHOLD)  # solo informativo
    conf = evaluate.confusion(d["y_te"], proba, threshold)

    info = None
    if use_mlflow:
        from retencion.models import tracking

        info = tracking.log_final_run(
            variant, best, model, _loggable(params), results[best], test_metrics, conf,
            d["meta"], d["data_dir"], d["model_dir"], register=register, umbral=threshold,
            seleccion="manual" if force_model else "automatica",
        )
    return dict(best=best, auto_best=evaluate.select_best(results), results=results, params=params,
                threshold=threshold,
                test_metrics=test_metrics, test_at_05=test_at_05, confusion=conf,
                model=model, mlflow=info, data=d, cv=cv)


def main() -> None:
    ap = argparse.ArgumentParser(description="HU11: entrenar y evaluar modelos")
    ap.add_argument("--stage", choices=["cv", "final"], default="cv")
    ap.add_argument("--variant", choices=[*VARIANTS, "ambas"], default="completo")
    ap.add_argument("--folds", type=int, default=5)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--mlp-epochs", type=int, default=60)
    ap.add_argument("--search", action="store_true",
                    help="probar una grilla corta de hiperparámetros en todos los modelos")
    ap.add_argument("--models", default=",".join(ALL_MODELS),
                    help="modelos separados por coma (por defecto, todos)")
    ap.add_argument("--model", choices=ALL_MODELS, default=None,
                    help="solo con --stage final: forzar el modelo en vez de elegir el mejor por F2")
    ap.add_argument("--no-mlflow", action="store_true")
    ap.add_argument("--tracking-uri", default=DEFAULT_URI)
    args = ap.parse_args()

    use_mlflow = not args.no_mlflow
    models = [m.strip() for m in args.models.split(",") if m.strip()]
    if use_mlflow:
        from retencion.models import tracking

        tracking.setup(args.tracking_uri)
    pd.set_option("display.width", 220)
    reports = ROOT / "reports"
    reports.mkdir(exist_ok=True)
    nota = ("Umbral: el que maximiza F2, elegido sin usar el pliegue que se evalúa. "
            "Mejor modelo por F2 (el recall pesa 4 veces más que la precisión); AUC desempata.")

    if args.stage == "cv":
        variants = list(VARIANTS) if args.variant == "ambas" else [args.variant]
        tables = []
        for v in variants:
            out = run_cv(v, args.folds, args.seed, args.mlp_epochs, use_mlflow, models=models,
                         search=args.search)
            tables.append(cv_table(out["results"], v, out["thresholds"]))
            if args.search:
                tried_table(out, v).to_csv(reports / f"busqueda_{v}.csv", index=False, sep=";",
                                           encoding="utf-8-sig")
        table = pd.concat(tables, ignore_index=True)
        print(f"\nValidación cruzada ({args.folds} pliegues), clase 'renuncia'"
              f"{', con búsqueda de hiperparámetros' if args.search else ''}:\n")
        print(table.to_string(index=False))
        table.to_csv(reports / "comparacion_cv.csv", index=False, sep=";", encoding="utf-8-sig")
        print(f"\nGuardado en {reports / 'comparacion_cv.csv'}\n{nota}")
        return

    if args.variant == "ambas":
        ap.error("--stage final requiere una sola variante: completo o sin_sensibles")
    r = run_final(args.variant, args.folds, args.seed, args.mlp_epochs, use_mlflow,
                  models=models, search=args.search, force_model=args.model)
    print(f"\nVariante: {args.variant}   Modelo: {r['best']}   Umbral: {r['threshold']:.2f}")
    if args.model and r["auto_best"] != r["best"]:
        print(f"(selección manual; por F2 habría ganado {r['auto_best']})")
    print(f"Parámetros: {_loggable(r['params'])}")
    print(cv_table({r['best']: r['results'][r['best']]}, args.variant,
                   {r['best']: r['threshold']}).to_string(index=False))
    print("\nEvaluación única en el conjunto de prueba (con el umbral elegido en validación):")
    for k, v in r["test_metrics"].items():
        print(f"  {k:<10} {v:.3f}")
    c = r["confusion"]
    print(f"  matriz de confusión: VN={c['tn']} FP={c['fp']} FN={c['fn']} VP={c['tp']}")
    print(f"  (referencia, umbral 0.5: recall {r['test_at_05']['recall']:.3f}, "
          f"precisión {r['test_at_05']['precision']:.3f}, F2 {r['test_at_05']['f2']:.3f})")
    if r["mlflow"]:
        print(f"\nRegistrado en MLflow: modelo 'retencion-riesgo' versión {r['mlflow']['version']}")
        print("Para dejarlo como versión activa: python -m retencion.models.tracking promover "
              f"{r['mlflow']['version']}")


if __name__ == "__main__":
    main()
