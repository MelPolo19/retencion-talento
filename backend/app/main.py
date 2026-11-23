"""
Punto de entrada de la API FastAPI.
Arranca con: uvicorn backend.app.main:app --reload
"""
from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.app.core.config import settings
from backend.app.db import Base, engine
from backend.app.routers import auth, datasets, predictions, recommendations, users


@asynccontextmanager
async def lifespan(application: FastAPI):
    """
    Crea las tablas al arrancar (en producción se usa Alembic para migraciones).
    Mover create_all al lifespan evita que se ejecute en el momento del import,
    lo que permite que los tests inyecten su propio engine antes de que la app
    intente tocar la base de datos.
    """
    Base.metadata.create_all(bind=engine)
    yield


app = FastAPI(
    title="Retención de Talento — API",
    version="0.1.0",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan,
)

# CORS limitado al origen del frontend configurado en entorno
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.FRONTEND_ORIGIN],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Rutas
app.include_router(auth.router, prefix="/api/v1")
app.include_router(users.router, prefix="/api/v1")
app.include_router(datasets.router, prefix="/api/v1")
app.include_router(predictions.router, prefix="/api/v1")
app.include_router(recommendations.router, prefix="/api/v1")


@app.get("/health", tags=["utilidades"])
def health() -> dict:
    """Verificación de estado, sin autenticación."""
    return {"status": "ok"}
