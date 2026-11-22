"""
Esquemas Pydantic v2 para validación de entrada y serialización de salida.
Las contraseñas nunca se devuelven en las respuestas.
"""
from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal, Optional

from pydantic import BaseModel, EmailStr, Field, StringConstraints, model_validator

PASSWORD_MIN_LENGTH = 10
PASSWORD_MAX_LENGTH = 128

NameStr = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=200),
]


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------

class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=PASSWORD_MAX_LENGTH)


class TokenResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    role: str
    name: str


class MeResponse(BaseModel):
    id: int
    email: str
    name: str
    role: str

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Users
# ---------------------------------------------------------------------------

class UserCreate(BaseModel):
    email: EmailStr
    name: NameStr
    password: str = Field(
        min_length=PASSWORD_MIN_LENGTH,
        max_length=PASSWORD_MAX_LENGTH,
        description=f"Mínimo {PASSWORD_MIN_LENGTH}, máximo {PASSWORD_MAX_LENGTH} caracteres",
    )
    role: Literal["admin", "rrhh"] = "rrhh"


class UserPatch(BaseModel):
    name: Optional[NameStr] = None
    role: Optional[Literal["admin", "rrhh"]] = None
    active: Optional[bool] = None
    password: Optional[str] = Field(
        default=None,
        min_length=PASSWORD_MIN_LENGTH,
        max_length=PASSWORD_MAX_LENGTH,
    )

    @model_validator(mode="before")
    @classmethod
    def reject_nulls(cls, data: Any) -> Any:
        if isinstance(data, dict):
            for field in ("name", "role", "active", "password"):
                if field in data and data[field] is None:
                    raise ValueError(f"El campo '{field}' no puede ser null.")
        return data


class UserResponse(BaseModel):
    id: int
    email: str
    name: str
    role: str
    active: bool
    created_at: datetime

    model_config = {"from_attributes": True}
