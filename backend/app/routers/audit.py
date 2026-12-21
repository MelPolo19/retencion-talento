"""
Rutas de consulta de accesos y operaciones relevantes (HU27).
Prefijo: /audit-logs
Solo lectura y solo para rol 'admin' (registro inmutable).
"""
from __future__ import annotations

from datetime import date, datetime, time, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from backend.app.db import get_db
from backend.app.deps import require_role
from backend.app.models import AuditLog
from backend.app.schemas import AuditLogItem, AuditLogListResponse

router = APIRouter(prefix="/audit-logs", tags=["auditoria"])

_admin_dep = Depends(require_role("admin"))


def _serialize_entry(entry: AuditLog) -> AuditLogItem:
    created_at = entry.created_at
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=timezone.utc)
    else:
        created_at = created_at.astimezone(timezone.utc)

    actor = entry.user
    return AuditLogItem(
        id=entry.id,
        user_id=entry.user_id,
        user_name=actor.name if actor is not None else None,
        user_email=actor.email if actor is not None else None,
        user_role=entry.user_role or (actor.role if actor is not None else None),
        action=entry.action,
        resource=entry.resource,
        outcome=entry.outcome if entry.outcome in ("ok", "denied", "error") else "ok",
        detail=entry.detail,
        created_at=created_at,
    )


@router.get(
    "",
    response_model=AuditLogListResponse,
    dependencies=[_admin_dep],
)
def list_audit_logs(
    action: Optional[str] = Query(default=None, max_length=64),
    outcome: Optional[Literal["ok", "denied", "error"]] = Query(default=None),
    user_id: Optional[int] = Query(default=None, ge=1),
    date_from: Optional[date] = Query(default=None),
    date_to: Optional[date] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> AuditLogListResponse:
    """
    Lista los eventos de trazabilidad (solo lectura, solo administrador).
    Ordenados del más reciente al más antiguo.
    """
    if date_from is not None and date_to is not None and date_from > date_to:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="La fecha inicial no puede ser posterior a la fecha final.",
        )

    query = db.query(AuditLog)

    if action:
        trimmed_action = action.strip()
        if trimmed_action.endswith("."):
            query = query.filter(AuditLog.action.startswith(trimmed_action))
        else:
            query = query.filter(AuditLog.action == trimmed_action)

    if outcome is not None:
        query = query.filter(AuditLog.outcome == outcome)

    if user_id is not None:
        query = query.filter(AuditLog.user_id == user_id)

    if date_from is not None:
        start_dt = datetime.combine(date_from, time.min, tzinfo=timezone.utc)
        query = query.filter(AuditLog.created_at >= start_dt)

    if date_to is not None:
        end_dt = datetime.combine(date_to, time.max, tzinfo=timezone.utc)
        query = query.filter(AuditLog.created_at <= end_dt)

    total = query.count()
    entries = (
        query.order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )

    return AuditLogListResponse(
        total=total,
        items=[_serialize_entry(entry) for entry in entries],
    )
