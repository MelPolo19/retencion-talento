"""
Configuración de SQLAlchemy 2: engine y sesión.
"""
from __future__ import annotations

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from backend.app.core.config import settings


def normalize_database_url(url: str) -> str:
    """
    Normaliza URLs de PostgreSQL estilo Supabase/Neon ('postgres://' o 'postgresql://')
    para usar explícitamente el driver psycopg v3 ('postgresql+psycopg://').
    """
    trimmed = url.strip()
    if trimmed.startswith("postgres://"):
        return "postgresql+psycopg://" + trimmed[len("postgres://") :]
    if trimmed.startswith("postgresql://"):
        return "postgresql+psycopg://" + trimmed[len("postgresql://") :]
    return trimmed


_DATABASE_URL = normalize_database_url(settings.DATABASE_URL)
_IS_SQLITE = _DATABASE_URL.startswith("sqlite")

# Para SQLite añadimos check_same_thread=False (necesario con FastAPI).
# Para PostgreSQL serverless (Supabase/Neon) activamos pool_pre_ping.
connect_args = {"check_same_thread": False} if _IS_SQLITE else {}

engine = create_engine(
    _DATABASE_URL,
    connect_args=connect_args,
    pool_pre_ping=not _IS_SQLITE,
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    """Base declarativa compartida por todos los modelos."""
    pass


def get_db():
    """Dependencia FastAPI que provee y cierra la sesión de BD."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
