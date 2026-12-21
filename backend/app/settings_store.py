"""
Lectura y persistencia de parámetros generales del sistema (HU26).

Si una clave no existe en la tabla `system_settings`, se devuelve su valor
por defecto (por ejemplo, el umbral del manifest del modelo para `risk_threshold`),
garantizando retrocompatibilidad completa.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal, Optional

from sqlalchemy.orm import Session

from backend.app.models import SystemSetting

KEY_RISK_THRESHOLD = "risk_threshold"
KEY_HIGH_RISK_THRESHOLD = "high_risk_threshold"
KEY_MAX_CSV_ROWS = "max_csv_rows"

DEFAULT_FALLBACK_RISK_THRESHOLD = 0.19
DEFAULT_HIGH_RISK_THRESHOLD = 0.40
DEFAULT_MAX_CSV_ROWS = 5000

MIN_RISK_THRESHOLD = 0.05
MAX_RISK_THRESHOLD = 0.95
MIN_HIGH_RISK_THRESHOLD = 0.10
MAX_HIGH_RISK_THRESHOLD = 0.98
MIN_CSV_ROWS = 100
MAX_CSV_ROWS_LIMIT = 5000


def _get_raw(db: Session, key: str) -> Optional[SystemSetting]:
    return db.get(SystemSetting, key)


def get_effective_risk_threshold(
    db: Session,
    *,
    model_default: float = DEFAULT_FALLBACK_RISK_THRESHOLD,
) -> float:
    """Devuelve el umbral de riesgo configurado en BD o el del modelo por defecto."""
    row = _get_raw(db, KEY_RISK_THRESHOLD)
    if row is None:
        return float(model_default)
    try:
        val = float(row.value)
        if MIN_RISK_THRESHOLD <= val <= MAX_RISK_THRESHOLD:
            return val
    except ValueError:
        pass
    return float(model_default)


def get_effective_high_risk_threshold(db: Session) -> float:
    """Devuelve el umbral de riesgo alto/crítico configurado en BD o 0.40 por defecto."""
    row = _get_raw(db, KEY_HIGH_RISK_THRESHOLD)
    if row is None:
        return DEFAULT_HIGH_RISK_THRESHOLD
    try:
        val = float(row.value)
        if MIN_HIGH_RISK_THRESHOLD <= val <= MAX_HIGH_RISK_THRESHOLD:
            return val
    except ValueError:
        pass
    return DEFAULT_HIGH_RISK_THRESHOLD


def get_effective_max_csv_rows(db: Session) -> int:
    """Devuelve el límite máximo de filas por carga CSV (100–5000, defecto 5000)."""
    row = _get_raw(db, KEY_MAX_CSV_ROWS)
    if row is None:
        return DEFAULT_MAX_CSV_ROWS
    try:
        val = int(row.value)
        if MIN_CSV_ROWS <= val <= MAX_CSV_ROWS_LIMIT:
            return val
    except ValueError:
        pass
    return DEFAULT_MAX_CSV_ROWS


def set_setting_value(
    db: Session,
    *,
    key: str,
    value: Optional[str],
    user_id: int,
) -> None:
    """Guarda o elimina (si value es None) una sobreescritura en system_settings."""
    existing = db.get(SystemSetting, key)
    if value is None:
        if existing is not None:
            db.delete(existing)
        return

    now = datetime.now(timezone.utc)
    if existing is None:
        db.add(
            SystemSetting(
                key=key,
                value=value,
                updated_by=user_id,
                updated_at=now,
            )
        )
    else:
        existing.value = value
        existing.updated_by = user_id
        existing.updated_at = now


def classify_risk_level(
    probability: float,
    risk_threshold: float,
    high_risk_threshold: float,
) -> Literal["bajo", "medio", "alto"]:
    """Clasifica una probabilidad en bajo / medio / alto de forma consistente."""
    if probability < risk_threshold:
        return "bajo"
    if probability >= high_risk_threshold:
        return "alto"
    return "medio"


CONFIDENCE_MARGIN_HIGH = 0.20
CONFIDENCE_MARGIN_MEDIUM = 0.08


def classify_confidence(
    probability: float,
    threshold: float,
) -> Literal["alta", "media", "baja"]:
    """
    Nivel de confianza por margen respecto al umbral de decisión (HU14).
    Método simple y documentado (docs/modelado.md):
      - alta:  |p - umbral| >= 0.20 (claramente alejado del corte)
      - media: 0.08 <= |p - umbral| < 0.20
      - baja:  |p - umbral| < 0.08 (caso fronterizo cercano al umbral)
    Nota: no representa probabilidad calibrada (Platt/isotónica), sino certeza relativa al corte.
    """
    margin = abs(float(probability) - float(threshold))
    if margin >= CONFIDENCE_MARGIN_HIGH:
        return "alta"
    if margin >= CONFIDENCE_MARGIN_MEDIUM:
        return "media"
    return "baja"
