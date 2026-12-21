"""
Pruebas de utilidades de despliegue (Hugging Face Spaces / PostgreSQL):
- Normalización de DATABASE_URL para psycopg v3
- Bootstrap idempotente de administrador inicial desde variables de entorno
- Cabeceras de embebido seguras cuando ALLOW_HF_EMBED está activado
"""
from __future__ import annotations

import logging

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.core.config import settings
from backend.app.core.security import verify_password
from backend.app.create_admin import bootstrap_initial_admin
from backend.app.db import Base, normalize_database_url
from backend.app.main import create_app
from backend.app.models import User


@pytest.mark.parametrize(
    ("raw_url", "expected"),
    [
        ("sqlite:///./app.db", "sqlite:///./app.db"),
        ("postgres://u:p@host:5432/db", "postgresql+psycopg://u:p@host:5432/db"),
        (
            "postgresql://u:p@host:5432/db?sslmode=require",
            "postgresql+psycopg://u:p@host:5432/db?sslmode=require",
        ),
        (
            "postgresql+psycopg://u:p@host:5432/db",
            "postgresql+psycopg://u:p@host:5432/db",
        ),
    ],
)
def test_normalize_database_url(raw_url: str, expected: str):
    assert normalize_database_url(raw_url) == expected


def test_bootstrap_initial_admin_idempotente_y_sin_logs_sensibles(caplog):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine)
    secret_pw = "ClaveBootstrapSegura#2026"

    with SessionLocal() as db:
        with caplog.at_level(logging.INFO, logger="backend.bootstrap_admin"):
            created = bootstrap_initial_admin(
                db,
                email="Admin@Empresa.com",
                name="Admin Demo",
                password=secret_pw,
            )
        assert created is True
        users = db.query(User).all()
        assert len(users) == 1
        assert users[0].email == "admin@empresa.com"
        assert users[0].role == "admin"
        assert verify_password(secret_pw, users[0].hashed_password)
        assert secret_pw not in caplog.text
        assert "admin@empresa.com" not in caplog.text

        # Segunda invocación es idempotente y no crea otro usuario
        created_again = bootstrap_initial_admin(
            db,
            email="otro@empresa.com",
            name="Otro Admin",
            password="OtraClaveSegura#2026",
        )
        assert created_again is False
        assert db.query(User).count() == 1

    engine.dispose()


def test_bootstrap_initial_admin_rechaza_clave_corta():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine)

    with SessionLocal() as db:
        with pytest.raises(ValueError, match="al menos 10"):
            bootstrap_initial_admin(
                db,
                email="admin@empresa.com",
                name="Admin",
                password="corta",
            )
        assert db.query(User).count() == 0

    engine.dispose()


def test_allow_hf_embed_usa_csp_frame_ancestors_en_vez_de_deny(tmp_path, monkeypatch):
    dist_dir = tmp_path / "dist"
    dist_dir.mkdir()
    (dist_dir / "index.html").write_text("<html><body>OK</body></html>", encoding="utf-8")

    monkeypatch.setattr(settings, "ALLOW_HF_EMBED", True)
    test_app = create_app(frontend_dist_path=dist_dir)
    with TestClient(test_app) as client:
        resp = client.get("/")
        assert resp.status_code == 200
        assert "X-Frame-Options" not in resp.headers
        assert "frame-ancestors" in resp.headers.get("Content-Security-Policy", "")
        assert "https://huggingface.co" in resp.headers["Content-Security-Policy"]
        assert resp.headers["X-Content-Type-Options"] == "nosniff"
        assert resp.headers["Referrer-Policy"] == "no-referrer"
