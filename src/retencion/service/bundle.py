"""Empaquetado del modelo para el backend (HU13).

El 'bundle' es una carpeta autocontenida: el backend la carga sin depender de MLflow ni de la
carpeta data/. Contenido: model.pkl, preprocessor.joblib, background.csv (muestra de entrenamiento,
ya transformada, que SHAP usa como referencia) y manifest.json (versión, umbral, columnas).

Seguridad: model.pkl y preprocessor.joblib son pickles; solo se cargan desde una carpeta propia y de
confianza (nunca de un archivo subido por un usuario).
"""
from __future__ import annotations

import argparse
import json
import shutil
from datetime import datetime, timezone
from pathlib import Path

import cloudpickle
import pandas as pd

from retencion.data.prepare import ROOT

SCHEMA_VERSION = 1
DEFAULT_DIR = ROOT / "models" / "bundle"


def build_bundle(out_dir: Path, model, preprocessor_path: Path, background: pd.DataFrame, manifest: dict) -> Path:
    """Escribe el bundle a partir de objetos ya cargados (sin MLflow: se puede probar en aislamiento)."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    with open(out_dir / "model.pkl", "wb") as f:
        cloudpickle.dump(model, f)
    shutil.copyfile(preprocessor_path, out_dir / "preprocessor.joblib")
    background.to_csv(out_dir / "background.csv", index=False)
    manifest = {"schema_version": SCHEMA_VERSION, "creado_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                **manifest}
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    return out_dir


def export_from_mlflow(out_dir: Path = DEFAULT_DIR, variant: str = "sin_sensibles", version: str | int = "champion",
                       n_background: int = 200, seed: int = 42, root: Path = ROOT,
                       tracking_uri: str | None = None) -> Path:
    """Exporta una versión registrada en MLflow (por defecto la 'champion') como bundle."""
    from mlflow import MlflowClient

    from retencion.models import tracking
    from retencion.models.train import VARIANTS, load_variant

    tracking.setup(tracking_uri or tracking.DEFAULT_URI)
    client = MlflowClient()
    mv = (client.get_model_version_by_alias(tracking.MODEL_NAME, version) if isinstance(version, str)
          else client.get_model_version(tracking.MODEL_NAME, str(version)))
    if mv.tags.get("variante") not in (None, variant):
        raise ValueError(f"La versión {mv.version} se entrenó con la variante '{mv.tags.get('variante')}', no '{variant}'.")
    run = client.get_run(mv.run_id)
    model = tracking.load_model(int(mv.version))
    d = load_variant(variant, root)
    n = min(n_background, len(d["X_tr"]))
    manifest = {
        "modelo": mv.tags.get("modelo"), "variante": variant, "version": str(mv.version), "run_id": mv.run_id,
        "umbral": float(mv.tags.get("umbral", 0.5)),
        "columnas": d["meta"]["columnas"], "variables_salida": d["meta"]["variables_salida"],
        "metricas": {k: run.data.metrics.get(k) for k in ("test_recall", "test_auc", "test_f1")},
        "dataset_sha256": d["meta"]["entrada"]["sha256"], "n_background": n,
    }
    pre = root / "models" / "preprocessor" / VARIANTS[variant] / "preprocessor.joblib"
    return build_bundle(out_dir, model, pre, d["X_tr"].sample(n, random_state=seed), manifest)


def main() -> None:
    ap = argparse.ArgumentParser(description="HU13: exportar el modelo registrado como bundle para el backend")
    ap.add_argument("--variant", choices=["completo", "sin_sensibles"], default="sin_sensibles")
    ap.add_argument("--version", default="champion", help="número de versión o alias")
    ap.add_argument("--out", type=Path, default=DEFAULT_DIR)
    args = ap.parse_args()
    version = int(args.version) if args.version.isdigit() else args.version
    out = export_from_mlflow(args.out, args.variant, version)
    m = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
    print(f"Bundle listo en {out}\n  modelo={m['modelo']} versión={m['version']} variante={m['variante']} umbral={m['umbral']}")


if __name__ == "__main__":
    main()
