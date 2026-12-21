"""
Punto de entrada de la API FastAPI.
Arranca con: uvicorn backend.app.main:app --reload
"""
from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import unquote

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.responses import Response
from starlette.staticfiles import StaticFiles
from starlette.types import Scope

from backend.app.core.config import settings
from backend.app.create_admin import bootstrap_initial_admin
from backend.app.db import Base, SessionLocal, engine
from backend.app.routers import audit, auth, datasets, exports, history, predictions, recommendations, system_settings, users

logger = logging.getLogger("backend.main")

# Carpeta compilada del frontend por defecto (raíz del repositorio / frontend / dist)
DEFAULT_FRONTEND_DIST_PATH = Path(__file__).resolve().parents[2] / "frontend" / "dist"

# Prefijos de la API y utilidades que nunca deben resolverse con index.html
_RESERVED_ROOT_SEGMENTS = frozenset({"api", "docs", "redoc", "openapi.json", "health"})

# Cabeceras de seguridad aplicadas a todas las respuestas del frontend
_FRONTEND_BASE_SECURITY_HEADERS: dict[str, str] = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
}
_HF_FRAME_ANCESTORS = "frame-ancestors 'self' https://huggingface.co https://*.hf.space"


def _is_reserved_path(url_path: str) -> bool:
    """Devuelve True si la ruta pertenece a prefijos reservados del backend."""
    trimmed = url_path.lstrip("/")
    if not trimmed:
        return False
    first_segment = trimmed.split("/", 1)[0]
    return first_segment in _RESERVED_ROOT_SEGMENTS


def _has_traversal_segment(scope: Scope, normalized_path: str) -> bool:
    """Detecta intentos de path traversal ('..') en la ruta recibida o normalizada."""
    candidates: list[str] = [scope.get("path", ""), normalized_path]
    raw_path = scope.get("raw_path")
    if isinstance(raw_path, bytes):
        decoded_raw = raw_path.decode("latin-1")
        candidates.append(decoded_raw)
        candidates.append(unquote(decoded_raw))

    for candidate in candidates:
        if ".." in candidate.replace("\\", "/").split("/"):
            return True
    return False


def _should_skip_spa_fallback(url_path: str) -> bool:
    """Evita caer a index.html en rutas bajo assets/ o con extensión en su último segmento."""
    trimmed = url_path.lstrip("/")
    if not trimmed:
        return False
    if trimmed == "assets" or trimmed.startswith("assets/"):
        return True
    last_segment = trimmed.rstrip("/").rsplit("/", 1)[-1]
    return "." in last_segment


class SPAStaticFiles(StaticFiles):
    """Sirve archivos estáticos de dist y cae a index.html para rutas del frontend."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        url_path = scope.get("path", "")
        if _is_reserved_path(url_path) or _has_traversal_segment(scope, path):
            raise StarletteHTTPException(status_code=404)

        served_index = url_path.strip("/") in ("", "index.html")
        try:
            response = await super().get_response(path, scope)
        except StarletteHTTPException as exc:
            if (
                exc.status_code == 404
                and scope["method"] in ("GET", "HEAD")
                and not _should_skip_spa_fallback(url_path)
            ):
                response = await super().get_response("index.html", scope)
                served_index = True
            else:
                raise

        for header, value in _FRONTEND_BASE_SECURITY_HEADERS.items():
            response.headers[header] = value
        if settings.ALLOW_HF_EMBED:
            response.headers["Content-Security-Policy"] = _HF_FRAME_ANCESTORS
        else:
            response.headers["X-Frame-Options"] = "DENY"
        if served_index:
            response.headers["Cache-Control"] = "no-cache"
        return response


def resolve_frontend_dist_path(override: str | Path | None = None) -> Path:
    """Resuelve el directorio compilado del frontend desde override, entorno o defecto."""
    if override is not None:
        return Path(override)
    env_path = os.environ.get("FRONTEND_DIST_PATH")
    if env_path is not None and env_path.strip():
        return Path(env_path.strip())
    return DEFAULT_FRONTEND_DIST_PATH


@asynccontextmanager
async def lifespan(application: FastAPI):
    """
    Crea las tablas al arrancar (en producción se usa Alembic para migraciones).
    Si existen INITIAL_ADMIN_EMAIL e INITIAL_ADMIN_PASSWORD, crea el primer
    administrador de forma idempotente (útil en entornos sin terminal como HF Spaces).
    """
    Base.metadata.create_all(bind=engine)
    if settings.INITIAL_ADMIN_EMAIL and settings.INITIAL_ADMIN_PASSWORD:
        with SessionLocal() as db:
            try:
                bootstrap_initial_admin(
                    db,
                    email=settings.INITIAL_ADMIN_EMAIL,
                    name=settings.INITIAL_ADMIN_NAME,
                    password=settings.INITIAL_ADMIN_PASSWORD,
                )
            except Exception as exc:
                logger.warning(
                    "No se pudo crear el administrador inicial desde entorno: %s",
                    type(exc).__name__,
                )
    yield


def create_app(frontend_dist_path: str | Path | None = None) -> FastAPI:
    """Construye la aplicación FastAPI y monta el frontend solo si existe dist/index.html."""
    application = FastAPI(
        title="Retención de Talento — API",
        version="0.1.0",
        docs_url="/docs",
        redoc_url="/redoc",
        lifespan=lifespan,
    )

    # CORS limitado al origen del frontend configurado en entorno
    application.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.FRONTEND_ORIGIN],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition"],
    )

    @application.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        """Devuelve 422 solo con loc, msg y type (sin exponer input, ctx ni url)."""
        errors = [
            {
                "loc": list(err["loc"]),
                "msg": err["msg"],
                "type": err["type"],
            }
            for err in exc.errors()
        ]
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            content={"detail": errors},
        )

    # Rutas
    application.include_router(auth.router, prefix="/api/v1")
    application.include_router(users.router, prefix="/api/v1")
    application.include_router(datasets.router, prefix="/api/v1")
    application.include_router(exports.router, prefix="/api/v1")
    application.include_router(predictions.router, prefix="/api/v1")
    application.include_router(recommendations.router, prefix="/api/v1")
    application.include_router(history.router, prefix="/api/v1")
    application.include_router(audit.router, prefix="/api/v1")
    application.include_router(system_settings.router, prefix="/api/v1")

    @application.get("/health", tags=["utilidades"])
    def health() -> dict:
        """Verificación de estado, sin autenticación."""
        return {"status": "ok"}

    dist_dir = resolve_frontend_dist_path(frontend_dist_path)
    if dist_dir.is_dir() and (dist_dir / "index.html").is_file():
        application.mount(
            "/",
            SPAStaticFiles(directory=str(dist_dir), html=True),
            name="frontend",
        )

    return application


app = create_app()
