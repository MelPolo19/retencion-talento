"""
Rutas de autenticación:
  POST /api/v1/auth/login
  GET  /api/v1/auth/me
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from backend.app.core.security import (
    _DUMMY_HASH,
    create_access_token,
    verify_password,
)
from backend.app.db import get_db
from backend.app.deps import get_current_user
from backend.app.models import User
from backend.app.schemas import LoginRequest, MeResponse, TokenResponse

router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger("backend.auth")

# Parámetros de bloqueo temporal
_MAX_FAILED = 5
_LOCKOUT_MINUTES = 15


@router.post("/login", response_model=TokenResponse)
def login(body: LoginRequest, db: Session = Depends(get_db)) -> TokenResponse:
    """
    Autentica con email y contraseña.
    - El email se normaliza a minúsculas.
    - La verificación de contraseña se ejecuta SIEMPRE (con _DUMMY_HASH si el
      usuario no existe), lo que hace el tiempo de respuesta constante y evita
      timing attacks que revelen si un correo está registrado.
    - Mensaje de error genérico en todos los casos de fallo.
    - Bloqueo temporal de 15 min tras 5 intentos fallidos.
    """
    email_lower = body.email.lower()

    # Buscar usuario (via SQLAlchemy, sin SQL a mano)
    user: User | None = (
        db.query(User).filter(User.email == email_lower).first()
    )

    # Verificar contraseña SIEMPRE — contra el hash real o contra _DUMMY_HASH.
    # Esto garantiza tiempo de cómputo constante independientemente de si
    # el correo existe, mitigando los timing attacks.
    hashed_to_check = user.hashed_password if user is not None else _DUMMY_HASH
    password_ok = verify_password(body.password, hashed_to_check)

    # Mensaje genérico para todos los fallos
    generic_error = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Credenciales incorrectas.",
    )

    # Si el usuario no existe: la verificación ya se ejecutó, devolvemos error
    if user is None:
        raise generic_error

    # Verificar bloqueo temporal (antes de evaluar password_ok)
    now = datetime.now(timezone.utc)
    if user.locked_until is not None:
        lock_time = user.locked_until
        # Asegurar timezone-aware (SQLite puede devolver naive)
        if lock_time.tzinfo is None:
            lock_time = lock_time.replace(tzinfo=timezone.utc)
        if now < lock_time:
            remaining = int((lock_time - now).total_seconds() // 60) + 1
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Cuenta bloqueada temporalmente. Intenta en {remaining} minuto(s).",
            )
        else:
            # El bloqueo expiró; reiniciar contador
            user.failed_login_attempts = 0
            user.locked_until = None

    # Comprobar contraseña + estado activo
    if not (password_ok and user.active):
        user.failed_login_attempts += 1
        if user.failed_login_attempts >= _MAX_FAILED:
            user.locked_until = now + timedelta(minutes=_LOCKOUT_MINUTES)
            user.failed_login_attempts = 0
            logger.warning(
                "Cuenta bloqueada temporalmente: user_id=%d tras %d intentos fallidos",
                user.id,
                _MAX_FAILED,
            )
        db.commit()
        raise generic_error

    # Login exitoso: resetear contador
    user.failed_login_attempts = 0
    user.locked_until = None
    # Capturamos valores ANTES del commit para evitar lazy-load sobre objeto expirado
    user_id_val = user.id
    user_role_val = user.role
    user_name_val = user.name
    db.commit()

    token = create_access_token({"sub": str(user_id_val), "role": user_role_val})
    return TokenResponse(
        access_token=token,
        token_type="bearer",
        role=user_role_val,
        name=user_name_val,
    )


@router.get("/me", response_model=MeResponse)
def me(current_user: User = Depends(get_current_user)) -> MeResponse:
    """Devuelve los datos del usuario autenticado."""
    return MeResponse.model_validate(current_user)
