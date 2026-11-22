"""
Dependencias FastAPI reutilizables:
- get_current_user: extrae y verifica el JWT, devuelve el usuario activo.
- require_role: fábrica de dependencias para verificar roles en el servidor.
"""
from __future__ import annotations

from typing import Callable

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt.exceptions import InvalidTokenError
from sqlalchemy.orm import Session

from backend.app.core.security import decode_access_token
from backend.app.db import get_db
from backend.app.models import User

http_bearer = HTTPBearer(auto_error=False)


def get_current_user(
    auth: HTTPAuthorizationCredentials | None = Depends(http_bearer),
    db: Session = Depends(get_db),
) -> User:
    """
    Extrae el usuario del JWT. Devuelve 401 si falta el token, si el esquema no
    es Bearer, si el token es inválido/expirado, o si el usuario no existe/está inactivo.
    """
    credentials_exc = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="No autenticado",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if auth is None or not auth.credentials or auth.scheme.lower() != "bearer":
        raise credentials_exc

    try:
        payload = decode_access_token(auth.credentials)
        raw_sub = payload.get("sub")
        if raw_sub is None:
            raise credentials_exc
        # Convierte sub a int de forma segura; sub no numérico → 401
        try:
            user_id = int(raw_sub)
        except (ValueError, TypeError):
            raise credentials_exc
    except InvalidTokenError:
        raise credentials_exc

    user = db.get(User, user_id)
    if user is None or not user.active:
        raise credentials_exc
    return user


def require_role(*roles: str) -> Callable:
    """
    Fábrica de dependencias que exige que el usuario tenga uno de los roles
    indicados. La verificación siempre ocurre en el servidor.

    Uso:
        @router.get("/...", dependencies=[Depends(require_role("admin"))])
    """

    def _check(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="No tienes permiso para realizar esta acción.",
            )
        return current_user

    return _check
