"""
Configuración central de la aplicación.
Lee variables de entorno desde .env; falla al arrancar si falta JWT_SECRET
o no cumple los requisitos mínimos de seguridad.
"""
from __future__ import annotations

from pathlib import Path
from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Ruta absoluta al archivo .env ubicado en la raíz del repositorio
REPO_ROOT = Path(__file__).resolve().parents[3]
ENV_FILE_PATH = REPO_ROOT / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ENV_FILE_PATH),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    DATABASE_URL: str = "sqlite:///./app.db"
    JWT_SECRET: str  # obligatorio; sin valor por defecto
    JWT_EXPIRE_MINUTES: int = 60
    FRONTEND_ORIGIN: str = "http://localhost:5173"
    MODEL_BUNDLE_PATH: str = "models/bundle"
    GEMINI_API_KEY: str | None = Field(default="", repr=False)
    GEMINI_MODEL: str = "gemini-3.1-flash-lite"
    ALLOW_HF_EMBED: bool = False
    INITIAL_ADMIN_EMAIL: str | None = None
    INITIAL_ADMIN_NAME: str = "Administrador"
    INITIAL_ADMIN_PASSWORD: str | None = Field(default=None, repr=False)

    @field_validator("JWT_SECRET")
    @classmethod
    def jwt_secret_must_be_secure(cls, v: str) -> str:
        if not v or v.strip() == "":
            raise ValueError(
                "JWT_SECRET no puede estar vacío. "
                "Define un valor seguro en .env antes de arrancar."
            )
        if v.startswith("cambia-esto"):
            raise ValueError(
                "JWT_SECRET no puede comenzar con 'cambia-esto'. "
                "Cámbialo por un secreto aleatorio real."
            )
        if len(v) < 32:
            raise ValueError(
                "JWT_SECRET debe tener al menos 32 caracteres."
            )
        return v


# Instancia única exportada; se importa en toda la app.
settings = Settings()
