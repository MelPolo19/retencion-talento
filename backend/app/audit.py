"""
Servicio de registro de trazabilidad (HU27).

Reglas:
- Solo inserción (nunca modifica ni elimina registros previos).
- Nunca guarda contraseñas, tokens ni datos personales de empleados.
"""
from __future__ import annotations

import logging
from typing import Optional

from sqlalchemy.orm import Session

from backend.app.models import AuditLog, User

logger = logging.getLogger("backend.audit")

VALID_OUTCOMES = frozenset({"ok", "denied", "error"})


def record_audit(
    db: Session,
    *,
    action: str,
    user: Optional[User] = None,
    user_id: Optional[int] = None,
    user_role: Optional[str] = None,
    resource: Optional[str] = None,
    outcome: str = "ok",
    detail: Optional[str] = None,
    commit: bool = False,
) -> Optional[AuditLog]:
    """
    Agrega un evento a la tabla audit_logs.
    Si commit=True persiste inmediatamente (útil en lecturas o fallos de login).
    Si commit=False lo agrega a la transacción actual para confirmarse junto al cambio.
    """
    resolved_user_id = user.id if user is not None else user_id
    resolved_role = user.role if user is not None else user_role
    safe_outcome = outcome if outcome in VALID_OUTCOMES else "ok"
    safe_resource = resource[:120] if resource else None
    safe_detail = detail[:300] if detail else None

    entry = AuditLog(
        user_id=resolved_user_id,
        user_role=resolved_role,
        action=action[:64],
        resource=safe_resource,
        outcome=safe_outcome,
        detail=safe_detail,
    )
    db.add(entry)
    if commit:
        try:
            db.commit()
        except Exception as exc:
            db.rollback()
            logger.warning(
                "No se pudo guardar evento de auditoría action=%s: %s",
                action,
                type(exc).__name__,
            )
            return None
    return entry
