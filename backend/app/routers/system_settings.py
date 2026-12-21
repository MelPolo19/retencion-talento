"""
Rutas de parámetros generales del sistema (HU26).
Prefijo: /settings
- GET /settings: accesible a rrhh y admin (lectura de umbrales vigentes).
- PATCH /settings y POST /settings/reset: exclusivamente para rol 'admin',
  con validación de rangos/coherencia y registro automático en audit_logs.
"""
from __future__ import annotations

from datetime import timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from backend.app.audit import record_audit
from backend.app.db import get_db
from backend.app.deps import require_role
from backend.app.models import SystemSetting, User
from backend.app.predictor_dep import get_predictor
from backend.app.schemas import SystemSettingsResponse, SystemSettingsUpdate
from backend.app.settings_store import (
    DEFAULT_FALLBACK_RISK_THRESHOLD,
    DEFAULT_HIGH_RISK_THRESHOLD,
    DEFAULT_MAX_CSV_ROWS,
    KEY_HIGH_RISK_THRESHOLD,
    KEY_MAX_CSV_ROWS,
    KEY_RISK_THRESHOLD,
    get_effective_high_risk_threshold,
    get_effective_max_csv_rows,
    get_effective_risk_threshold,
    set_setting_value,
)

router = APIRouter(prefix="/settings", tags=["parametros"])

_read_dep = Depends(require_role("admin", "rrhh"))
_admin_dep = Depends(require_role("admin"))


def _resolve_model_default_threshold() -> float:
    """Obtiene el umbral base del modelo sin fallar si el bundle aún no está disponible."""
    try:
        predictor = get_predictor()
        return float(predictor.threshold)
    except HTTPException:
        return DEFAULT_FALLBACK_RISK_THRESHOLD


def _build_settings_response(
    db: Session, model_default: float
) -> SystemSettingsResponse:
    rows = {row.key: row for row in db.query(SystemSetting).all()}

    risk_val = get_effective_risk_threshold(db, model_default=model_default)
    high_val = get_effective_high_risk_threshold(db)
    max_rows_val = get_effective_max_csv_rows(db)

    latest_row: Optional[SystemSetting] = None
    for row in rows.values():
        if latest_row is None or row.updated_at > latest_row.updated_at:
            latest_row = row

    updated_at = None
    updated_by_name = None
    if latest_row is not None:
        dt = latest_row.updated_at
        updated_at = (
            dt.replace(tzinfo=timezone.utc)
            if dt.tzinfo is None
            else dt.astimezone(timezone.utc)
        )
        updated_by_name = (
            latest_row.updater.name if latest_row.updater is not None else None
        )

    return SystemSettingsResponse(
        risk_threshold=round(risk_val, 4),
        risk_threshold_default=round(model_default, 4),
        risk_threshold_is_custom=KEY_RISK_THRESHOLD in rows,
        high_risk_threshold=round(high_val, 4),
        high_risk_threshold_default=DEFAULT_HIGH_RISK_THRESHOLD,
        high_risk_threshold_is_custom=KEY_HIGH_RISK_THRESHOLD in rows,
        max_csv_rows=max_rows_val,
        max_csv_rows_default=DEFAULT_MAX_CSV_ROWS,
        max_csv_rows_is_custom=KEY_MAX_CSV_ROWS in rows,
        updated_at=updated_at,
        updated_by_name=updated_by_name,
    )


@router.get(
    "",
    response_model=SystemSettingsResponse,
    dependencies=[_read_dep],
)
def get_system_settings(db: Session = Depends(get_db)) -> SystemSettingsResponse:
    """Devuelve los parámetros generales vigentes junto con sus valores por defecto."""
    model_default = _resolve_model_default_threshold()
    return _build_settings_response(db, model_default)


@router.patch(
    "",
    response_model=SystemSettingsResponse,
)
def update_system_settings(
    body: SystemSettingsUpdate,
    current_user: User = _admin_dep,
    db: Session = Depends(get_db),
) -> SystemSettingsResponse:
    """
    Actualiza parámetros generales del sistema (solo administrador).
    - Valida rangos y exige high_risk_threshold > risk_threshold.
    - Enviar null en un campo restablece ese parámetro a su valor por defecto.
    - Registra todos los cambios en audit_logs ('settings.updated').
    """
    fields_set = body.model_fields_set
    if not fields_set:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Debes indicar al menos un parámetro para actualizar.",
        )

    model_default = _resolve_model_default_threshold()
    current_risk = get_effective_risk_threshold(db, model_default=model_default)
    current_high = get_effective_high_risk_threshold(db)
    current_max_rows = get_effective_max_csv_rows(db)

    next_risk = (
        model_default
        if "risk_threshold" in fields_set and body.risk_threshold is None
        else (
            round(float(body.risk_threshold), 4)
            if "risk_threshold" in fields_set and body.risk_threshold is not None
            else current_risk
        )
    )
    next_high = (
        DEFAULT_HIGH_RISK_THRESHOLD
        if "high_risk_threshold" in fields_set and body.high_risk_threshold is None
        else (
            round(float(body.high_risk_threshold), 4)
            if "high_risk_threshold" in fields_set
            and body.high_risk_threshold is not None
            else current_high
        )
    )
    next_max_rows = (
        DEFAULT_MAX_CSV_ROWS
        if "max_csv_rows" in fields_set and body.max_csv_rows is None
        else (
            int(body.max_csv_rows)
            if "max_csv_rows" in fields_set and body.max_csv_rows is not None
            else current_max_rows
        )
    )

    if next_high <= next_risk:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="El umbral de riesgo alto debe ser estrictamente mayor que el umbral de riesgo elevado.",
        )

    changes: list[str] = []
    if "risk_threshold" in fields_set:
        set_setting_value(
            db,
            key=KEY_RISK_THRESHOLD,
            value=None if body.risk_threshold is None else f"{next_risk:.4f}",
            user_id=current_user.id,
        )
        changes.append(f"umbral_riesgo: {current_risk:.2f} -> {next_risk:.2f}")

    if "high_risk_threshold" in fields_set:
        set_setting_value(
            db,
            key=KEY_HIGH_RISK_THRESHOLD,
            value=None if body.high_risk_threshold is None else f"{next_high:.4f}",
            user_id=current_user.id,
        )
        changes.append(f"umbral_alto: {current_high:.2f} -> {next_high:.2f}")

    if "max_csv_rows" in fields_set:
        set_setting_value(
            db,
            key=KEY_MAX_CSV_ROWS,
            value=None if body.max_csv_rows is None else str(next_max_rows),
            user_id=current_user.id,
        )
        changes.append(f"max_filas_csv: {current_max_rows} -> {next_max_rows}")

    record_audit(
        db,
        action="settings.updated",
        user=current_user,
        resource="system_settings",
        detail="; ".join(changes),
    )
    db.commit()
    return _build_settings_response(db, model_default)


@router.post(
    "/reset",
    response_model=SystemSettingsResponse,
)
def reset_system_settings(
    current_user: User = _admin_dep,
    db: Session = Depends(get_db),
) -> SystemSettingsResponse:
    """Restablece todos los parámetros generales a sus valores por defecto (solo admin)."""
    model_default = _resolve_model_default_threshold()
    db.query(SystemSetting).delete(synchronize_session=False)
    record_audit(
        db,
        action="settings.updated",
        user=current_user,
        resource="system_settings",
        detail="Parámetros generales restablecidos a sus valores por defecto",
    )
    db.commit()
    return _build_settings_response(db, model_default)
