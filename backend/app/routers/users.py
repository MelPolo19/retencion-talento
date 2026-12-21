"""
Rutas de gestión de usuarios (solo admin):
  GET   /api/v1/users
  POST  /api/v1/users
  PATCH /api/v1/users/{id}
"""
from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.audit import record_audit
from backend.app.core.security import hash_password
from backend.app.db import get_db
from backend.app.deps import require_role
from backend.app.models import User
from backend.app.schemas import UserCreate, UserPatch, UserResponse

router = APIRouter(prefix="/users", tags=["users"])
logger = logging.getLogger("backend.users")

# Dependencia base para requerir rol admin
_admin_dep = Depends(require_role("admin"))


@router.get("", response_model=list[UserResponse], dependencies=[_admin_dep])
def list_users(db: Session = Depends(get_db)) -> list[User]:
    """Devuelve la lista de todos los usuarios."""
    return db.query(User).all()


@router.post(
    "",
    response_model=UserResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_user(
    body: UserCreate,
    current_user: User = Depends(require_role("admin")),
    db: Session = Depends(get_db),
) -> User:
    """
    Crea un nuevo usuario.
    - El email se normaliza a minúsculas.
    - Captura IntegrityError devolviendo 409 ante emails duplicados.
    - Registra el alta sin datos personales completos.
    """
    email_lower = body.email.lower()
    existing = db.query(User).filter(User.email == email_lower).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="El correo ya está registrado.",
        )
    user = User(
        email=email_lower,
        name=body.name,
        hashed_password=hash_password(body.password),
        role=body.role,
        active=True,
    )
    db.add(user)
    try:
        db.flush()
        record_audit(
            db,
            action="users.created",
            user=current_user,
            resource=f"user:{user.id}",
            detail=f"Rol asignado: {user.role}",
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="El correo ya está registrado.",
        )
    db.refresh(user)
    logger.info("Alta de usuario realizada: user_id=%d, role=%s", user.id, user.role)
    return user


@router.patch("/{user_id}", response_model=UserResponse)
def update_user(
    user_id: int,
    body: UserPatch,
    current_user: User = Depends(require_role("admin")),
    db: Session = Depends(get_db),
) -> User:
    """
    Actualiza parcialmente un usuario (nombre, rol, estado, contraseña).
    - Un admin no puede desactivarse ni cambiar su propio rol (403).
    - Ninguna operación puede dejar el sistema sin admins activos (409).
    - Al cambiar contraseña o poner active=true, reinicia failed_login_attempts y locked_until.
    - Registra cambios de rol o estado DESPUÉS de db.commit() exitoso.
    """
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Usuario no encontrado.",
        )

    update_data = body.model_dump(exclude_unset=True)

    # 1. Un admin no puede desactivarse ni cambiar su propio rol (403)
    if user.id == current_user.id:
        if "active" in update_data and update_data["active"] is False:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="No puedes desactivar tu propia cuenta de administrador.",
            )
        if "role" in update_data and update_data["role"] != current_user.role:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="No puedes cambiar tu propio rol de administrador.",
            )

    # 2. Ninguna operación puede dejar el sistema sin admins activos (409)
    if user.role == "admin" and user.active:
        will_deactivate = "active" in update_data and update_data["active"] is False
        will_change_role = "role" in update_data and update_data["role"] != "admin"
        if will_deactivate or will_change_role:
            active_admins_count = (
                db.query(User)
                .filter(User.role == "admin", User.active.is_(True))
                .count()
            )
            if active_admins_count <= 1:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="No se puede realizar la operación: el sistema no puede quedar sin administradores activos.",
                )

    # Registrar qué campos se modificaron (nunca valores de contraseña)
    changed_fields = sorted(update_data.keys())

    # 3. Al cambiar contraseña o poner active=true, reinicia failed_login_attempts y locked_until
    if "password" in update_data:
        user.hashed_password = hash_password(update_data.pop("password"))
        user.failed_login_attempts = 0
        user.locked_until = None

    if update_data.get("active") is True:
        user.failed_login_attempts = 0
        user.locked_until = None

    # Guardar valores anteriores antes de aplicar cambios
    old_role = user.role
    old_active = user.active
    role_changed = "role" in update_data and update_data["role"] != old_role
    active_changed = "active" in update_data and update_data["active"] != old_active

    for field, value in update_data.items():
        setattr(user, field, value)

    audit_detail = (
        f"Campos actualizados: {', '.join(changed_fields)}"
        if changed_fields
        else "Sin cambios"
    )
    record_audit(
        db,
        action="users.updated",
        user=current_user,
        resource=f"user:{user.id}",
        detail=audit_detail,
    )

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Error de integridad al actualizar usuario.",
        )

    db.refresh(user)

    # Logging de auditoría DESPUÉS de db.commit() exitoso
    if role_changed:
        logger.info(
            "Cambio de rol: user_id=%d, old_role=%s, new_role=%s por admin_id=%d",
            user.id,
            old_role,
            user.role,
            current_user.id,
        )

    if active_changed:
        logger.info(
            "Cambio de estado: user_id=%d, old_active=%s, new_active=%s por admin_id=%d",
            user.id,
            old_active,
            user.active,
            current_user.id,
        )

    return user
