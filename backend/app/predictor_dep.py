"""
Dependencia para carga lazy y cacheada del Predictor del modelo (HU13, HU15).
"""
from __future__ import annotations

import logging
import threading
from pathlib import Path

from fastapi import HTTPException, status

from backend.app.core.config import REPO_ROOT, settings
from retencion.service.predictor import Predictor

logger = logging.getLogger("backend.predictor")

_predictor: Predictor | None = None
_lock = threading.Lock()


def get_predictor() -> Predictor:
    """
    Retorna la instancia cacheada del Predictor.
    Se carga una sola vez (lazy) desde settings.MODEL_BUNDLE_PATH.
    Si la carpeta no existe o el bundle es inválido:
    - La app NO debe fallar al arrancar.
    - El endpoint responde 503 con {"detail": "Modelo no disponible"}.
    - Se registra el motivo en el log (sin rutas completas en la respuesta).
    """
    global _predictor
    if _predictor is not None:
        return _predictor

    with _lock:
        if _predictor is not None:
            return _predictor

        bundle_path = Path(settings.MODEL_BUNDLE_PATH)
        if not bundle_path.is_absolute():
            bundle_path = REPO_ROOT / bundle_path

        try:
            _predictor = Predictor.load(bundle_path)
            logger.info("Predictor cargado exitosamente desde configuración.")
            return _predictor
        except Exception as exc:
            logger.error("Error al cargar el bundle del modelo: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Modelo no disponible",
            )


def reset_predictor_cache() -> None:
    """Permite reiniciar el cache del predictor (útil en pruebas)."""
    global _predictor
    with _lock:
        _predictor = None
