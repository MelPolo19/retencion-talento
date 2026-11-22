"""
Utilidades de seguridad: hash de contraseñas con Argon2 y manejo de JWT.
Librería JWT: PyJWT (no python-jose).
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from jwt.exceptions import InvalidTokenError

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, VerificationError, InvalidHashError

from backend.app.core.config import settings

# ---------------------------------------------------------------------------
# Contraseñas
# ---------------------------------------------------------------------------

# Instancia de Argon2 con parámetros recomendados
_ph = PasswordHasher()

# Hash generado una sola vez al arrancar: sirve para la verificación dummy
# cuando el email no existe (mitiga timing attacks sin hardcodear un hash).
_DUMMY_HASH: str = _ph.hash("__dummy_password_never_used__")


def hash_password(plain: str) -> str:
    """Devuelve el hash Argon2 de la contraseña en texto plano."""
    return _ph.hash(plain)


def verify_password(plain: str, hashed: str) -> bool:
    """Devuelve True si la contraseña coincide; False si no. Nunca lanza."""
    try:
        return _ph.verify(hashed, plain)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


# ---------------------------------------------------------------------------
# JWT  (PyJWT ≥ 2.8, HS256, claims "exp" y "sub" requeridos)
# ---------------------------------------------------------------------------

ALGORITHM = "HS256"


def create_access_token(data: dict[str, Any]) -> str:
    """Genera un JWT firmado con JWT_SECRET y expiración configurable."""
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + timedelta(
        minutes=settings.JWT_EXPIRE_MINUTES
    )
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, settings.JWT_SECRET, algorithm=ALGORITHM)


def decode_access_token(token: str) -> dict[str, Any]:
    """
    Decodifica y verifica el JWT con PyJWT.
    Exige los claims 'exp' y 'sub'.
    Lanza jwt.exceptions.InvalidTokenError si es inválido o ha expirado.
    """
    return jwt.decode(
        token,
        settings.JWT_SECRET,
        algorithms=[ALGORITHM],
        options={"require": ["exp", "sub"]},
    )
