"""
Configuración de SQLAlchemy 2: engine y sesión.
"""
from __future__ import annotations

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from backend.app.core.config import settings

# Para SQLite añadimos check_same_thread=False (necesario con FastAPI).
connect_args = (
    {"check_same_thread": False}
    if settings.DATABASE_URL.startswith("sqlite")
    else {}
)

engine = create_engine(settings.DATABASE_URL, connect_args=connect_args)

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
