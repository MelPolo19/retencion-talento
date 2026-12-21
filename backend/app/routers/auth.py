"""
Rutas de autenticación:
  POST  /api/v1/auth/login
  GET   /api/v1/auth/me
  PATCH /api/v1/auth/me/password
"""
from __future__ import annotations

import hmac
import logging
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from backend.app.audit import record_audit
from backend.app.core.security import (
    _DUMMY_HASH,
    create_access_token,
    hash_password,
    verify_password,
)
from backend.app.db import get_db
from backend.app.deps import get_current_user
from backend.app.models import User
from backend.app.schemas import (
    ChangePasswordRequest,
    LoginRequest,
    MeResponse,
    TokenResponse,
)


router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger("backend.auth")

# Parámetros de bloqueo temporal
_MAX_FAILED = 5
_LOCKOUT_MINUTES = 15


def _ensure_not_locked(user: User, now: datetime) -> None:
    """Verifica si la cuenta está bloqueada; si el bloqueo expiró, limpia el estado."""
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
        # El bloqueo expiró; reiniciar contador
        user.failed_login_attempts = 0
        user.locked_until = None


def _record_failed_attempt(user: User, now: datetime, db: Session) -> None:
    """Incrementa intentos fallidos y bloquea la cuenta tras _MAX_FAILED fallos."""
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

    # Si el usuario no existe: la verificación ya se ejecutó, registramos intento fallido sin guardar el correo
    if user is None:
        record_audit(
            db,
            action="auth.login_failed",
            outcome="denied",
            detail="Intento de inicio de sesión con credenciales incorrectas",
            commit=True,
        )
        raise generic_error

    # Verificar bloqueo temporal (antes de evaluar password_ok)
    now = datetime.now(timezone.utc)
    _ensure_not_locked(user, now)

    # Comprobar contraseña + estado activo
    if not (password_ok and user.active):
        user_id_fail = user.id
        user_role_fail = user.role
        _record_failed_attempt(user, now, db)
        record_audit(
            db,
            action="auth.login_failed",
            user_id=user_id_fail,
            user_role=user_role_fail,
            outcome="denied",
            detail="Contraseña incorrecta o cuenta inactiva",
            commit=True,
        )
        raise generic_error

    # Login exitoso: resetear contador
    user.failed_login_attempts = 0
    user.locked_until = None
    # Capturamos valores ANTES del commit para evitar lazy-load sobre objeto expirado
    user_id_val = user.id
    user_role_val = user.role
    user_name_val = user.name
    record_audit(
        db,
        action="auth.login_success",
        user_id=user_id_val,
        user_role=user_role_val,
        outcome="ok",
        detail="Inicio de sesión exitoso",
    )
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


@router.patch("/me/password", status_code=status.HTTP_204_NO_CONTENT)
def change_password(
    body: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    """
    Permite al usuario autenticado (cualquier rol) cambiar su propia contraseña.
    - Comparte el contador de intentos fallidos y bloqueo temporal con el login.
    - Responde 400 si la contraseña actual es incorrecta o si la nueva coincide
      con la actual.
    - No registra datos de la petición ni devuelve cuerpo (204).
    """
    now = datetime.now(timezone.utc)
    _ensure_not_locked(current_user, now)

    if not verify_password(body.current_password, current_user.hashed_password):
        _record_failed_attempt(current_user, now, db)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La contraseña actual no es correcta",
        )

    if hmac.compare_digest(
        body.new_password.encode("utf-8"),
        body.current_password.encode("utf-8"),
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La nueva contraseña debe ser distinta de la actual",
        )

    current_user.hashed_password = hash_password(body.new_password)
    current_user.failed_login_attempts = 0
    current_user.locked_until = None
    record_audit(
        db,
        action="auth.password_changed",
        user=current_user,
        outcome="ok",
        detail="Contraseña propia actualizada",
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
