"""Registro y versionado de modelos con MLflow (HU12)."""
from __future__ import annotations

import json
from pathlib import Path

import mlflow
from mlflow import MlflowClient

from retencion.data.prepare import ROOT

MODEL_NAME = "retencion-riesgo"
EXPERIMENT = "retencion-talento"
DEFAULT_URI = f"sqlite:///{(ROOT / 'mlflow.db').as_posix()}"


def setup(tracking_uri: str = DEFAULT_URI, experiment: str = EXPERIMENT) -> None:
    mlflow.set_tracking_uri(tracking_uri)
    mlflow.set_experiment(experiment)


def _flat(prefix: str, d: dict) -> dict:
    return {f"{prefix}_{k}": float(v) for k, v in d.items()}


def log_cv_run(variant: str, name: str, params: dict, result: dict, meta: dict) -> None:
    """Una corrida de validación cruzada: parámetros, media y desviación por métrica."""
    with mlflow.start_run(run_name=f"cv | {variant} | {name}"):
        mlflow.set_tags({"etapa": "validacion_cruzada", "variante": variant, "modelo": name})
        mlflow.log_params({**params, "semilla": meta["semilla"], "n_variables": meta["n_variables_salida"]})
        mlflow.log_metrics({**_flat("cv_mean", result["mean"]), **_flat("cv_std", result["std"])})


def log_final_run(
    variant: str,
    name: str,
    model,
    params: dict,
    cv_result: dict,
    test_metrics: dict,
    confusion: dict,
    meta: dict,
    data_dir: Path,
    model_dir: Path,
    register: bool = True,
    umbral: float = 0.5,
    seleccion: str = "automatica",
):
    """Corrida final: evaluación única en prueba y registro del modelo como nueva versión."""
    with mlflow.start_run(run_name=f"final | {variant} | {name}") as run:
        mlflow.set_tags(
            {
                "etapa": "final",
                "variante": variant,
                "modelo": name,
                "dataset_sha256": meta["entrada"]["sha256"],
                "seleccion": seleccion,
            }
        )
        mlflow.log_params({**params, "semilla": meta["semilla"], "n_variables": meta["n_variables_salida"],
                           "umbral": umbral})
        mlflow.log_metrics(
            {**_flat("cv_mean", cv_result["mean"]), **_flat("test", test_metrics)}
        )
        mlflow.log_dict(confusion, "matriz_confusion_test.json")
        mlflow.log_artifact(str(model_dir / "preprocessor.joblib"), artifact_path="preprocesador")
        mlflow.log_artifact(str(data_dir / "metadata.json"), artifact_path="preprocesador")

        info = mlflow.sklearn.log_model(
            model,
            name="model",
            serialization_format="cloudpickle",
            registered_model_name=MODEL_NAME if register else None,
        )
        version = None
        if register:
            client = MlflowClient()
            versions = client.search_model_versions(f"name='{MODEL_NAME}'")
            version = max(int(v.version) for v in versions)
            client.set_model_version_tag(MODEL_NAME, str(version), "variante", variant)
            client.set_model_version_tag(MODEL_NAME, str(version), "modelo", name)
            client.set_model_version_tag(MODEL_NAME, str(version), "umbral", f"{umbral:.2f}")
            client.set_model_version_tag(MODEL_NAME, str(version), "seleccion", seleccion)
            client.set_model_version_tag(
                MODEL_NAME, str(version), "recall_test", f"{test_metrics['recall']:.4f}"
            )
        return {"run_id": run.info.run_id, "version": version, "model_uri": info.model_uri}


def promote(version: int, alias: str = "champion") -> None:
    """Marca una versión como la activa. Las demás quedan registradas pero sin alias."""
    MlflowClient().set_registered_model_alias(MODEL_NAME, alias, str(version))


def load_model(version: int | str = "champion"):
    """Carga una versión específica (número) o la que tenga el alias (por defecto, 'champion')."""
    uri = f"models:/{MODEL_NAME}@{version}" if isinstance(version, str) else f"models:/{MODEL_NAME}/{version}"
    return mlflow.sklearn.load_model(uri)


def get_threshold(version: int | str = "champion") -> float:
    """Umbral de decisión de una versión (el que se eligió en validación al registrarla)."""
    client = MlflowClient()
    if isinstance(version, str):
        v = client.get_model_version_by_alias(MODEL_NAME, version)
    else:
        v = client.get_model_version(MODEL_NAME, str(version))
    return float(v.tags.get("umbral", 0.5))


def list_versions() -> list[dict]:
    client = MlflowClient()
    out = []
    for found in sorted(client.search_model_versions(f"name='{MODEL_NAME}'"), key=lambda v: int(v.version)):
        v = client.get_model_version(MODEL_NAME, found.version)  # la búsqueda no trae los alias
        run = client.get_run(v.run_id)
        out.append(
            {
                "version": int(v.version),
                "aliases": list(v.aliases),
                "variante": v.tags.get("variante"),
                "modelo": v.tags.get("modelo"),
                "umbral": v.tags.get("umbral"),
                "recall_test": run.data.metrics.get("test_recall"),
                "f1_test": run.data.metrics.get("test_f1"),
                "auc_test": run.data.metrics.get("test_auc"),
            }
        )
    return out


def main() -> None:
    import argparse

    ap = argparse.ArgumentParser(description="HU12: ver y promover versiones del modelo registrado")
    ap.add_argument("accion", choices=["listar", "promover"])
    ap.add_argument("version", nargs="?", type=int, help="número de versión (solo para promover)")
    ap.add_argument("--tracking-uri", default=DEFAULT_URI)
    args = ap.parse_args()
    setup(args.tracking_uri)

    if args.accion == "promover":
        if args.version is None:
            ap.error("indica el número de versión a promover")
        promote(args.version)
        print(f"La versión {args.version} es ahora la activa (alias 'champion').")
    for v in list_versions():
        def f(x):
            return "-" if x is None else f"{x:.3f}"
        marca = "  <- champion" if "champion" in v["aliases"] else ""
        print(
            f"v{v['version']}  {v['variante']:<14} {v['modelo']:<18} "
            f"umbral={v['umbral'] or '-'} recall={f(v['recall_test'])} f1={f(v['f1_test'])} auc={f(v['auc_test'])}{marca}"
        )


if __name__ == "__main__":
    main()
