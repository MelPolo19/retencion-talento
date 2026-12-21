"""
Pruebas de parámetros generales del sistema (HU26).
Cubre:
  - GET /api/v1/settings (valores por defecto y personalizados, roles rrhh y admin).
  - PATCH /api/v1/settings (solo admin; 403 para rrhh; 401 sin token).
  - Validación de rangos y coherencia (high_risk_threshold > risk_threshold -> 422).
  - Registro automático de cambios en audit_logs ('settings.updated').
  - POST /api/v1/settings/reset restaura valores por defecto y registra auditoría.
  - Propagación efectiva del umbral configurado en GET /api/v1/model/info.
"""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.app.core.security import create_access_token, hash_password
from backend.app.db import Base, get_db
from backend.app.main import app
from backend.app.models import AuditLog, User
from backend.app.predictor_dep import get_predictor

_TEST_DB_URL = "sqlite:///file::memory:?cache=shared&uri=true"


class _StubPredictor:
    version = "1"
    threshold = 0.19
    manifest = {"version": "1", "umbral": 0.19, "variant": "sin_sensibles"}


@pytest.fixture(scope="function")
def db_engine():
    engine = create_engine(
        _TEST_DB_URL,
        connect_args={"check_same_thread": False, "uri": True},
    )
    Base.metadata.create_all(bind=engine)
    yield engine
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


@pytest.fixture(scope="function")
def db_session(db_engine):
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=db_engine)
    session = TestingSession()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture(scope="function")
def client(db_engine):
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=db_engine)

    def _override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db
    app.dependency_overrides[get_predictor] = lambda: _StubPredictor()
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()


@pytest.fixture
def users_headers(db_session):
    admin = User(
        email="admin@empresa.com",
        name="Admin Config",
        hashed_password=hash_password("AdminClaveSegura123"),
        role="admin",
        active=True,
    )
    rrhh = User(
        email="rrhh@empresa.com",
        name="Analista",
        hashed_password=hash_password("RrhhClaveSegura123"),
        role="rrhh",
        active=True,
    )
    db_session.add_all([admin, rrhh])
    db_session.commit()
    return {
        "admin": {"Authorization": f"Bearer {create_access_token({'sub': str(admin.id), 'role': 'admin'})}"},
        "rrhh": {"Authorization": f"Bearer {create_access_token({'sub': str(rrhh.id), 'role': 'rrhh'})}"},
    }


def test_settings_defaults_update_reset_and_audit(
    client: TestClient, db_session, users_headers
) -> None:
    """Flujo feliz HU26: consultar defaults, actualizar, propagar a /model/info, auditar y resetear."""
    # 1. Defaults iniciales
    resp_get = client.get("/api/v1/settings", headers=users_headers["rrhh"])
    assert resp_get.status_code == 200
    body = resp_get.json()
    assert body["risk_threshold"] == body["risk_threshold_default"]
    assert body["risk_threshold_is_custom"] is False
    assert body["high_risk_threshold"] == 0.40
    assert body["max_csv_rows"] == 5000

    # 2. Admin actualiza parámetros
    resp_patch = client.patch(
        "/api/v1/settings",
        headers=users_headers["admin"],
        json={
            "risk_threshold": 0.25,
            "high_risk_threshold": 0.55,
            "max_csv_rows": 2000,
        },
    )
    assert resp_patch.status_code == 200
    updated = resp_patch.json()
    assert updated["risk_threshold"] == 0.25
    assert updated["risk_threshold_is_custom"] is True
    assert updated["high_risk_threshold"] == 0.55
    assert updated["max_csv_rows"] == 2000
    assert updated["updated_by_name"] == "Admin Config"

    # 3. Propagación consistente a GET /model/info
    resp_info = client.get("/api/v1/model/info", headers=users_headers["rrhh"])
    assert resp_info.status_code == 200
    assert resp_info.json()["threshold"] == 0.25

    # 4. Cambio registrado en auditoría
    audits = (
        db_session.query(AuditLog)
        .filter(AuditLog.action == "settings.updated")
        .all()
    )
    assert len(audits) == 1
    assert "0.25" in (audits[0].detail or "")

    # 5. Restablecer a valores por defecto
    resp_reset = client.post("/api/v1/settings/reset", headers=users_headers["admin"])
    assert resp_reset.status_code == 200
    reset_body = resp_reset.json()
    assert reset_body["risk_threshold_is_custom"] is False
    assert reset_body["high_risk_threshold"] == 0.40
    assert reset_body["max_csv_rows"] == 5000


def test_settings_permissions_and_validation_errors(
    client: TestClient, users_headers
) -> None:
    """Verifica 401, 403 para rrhh en escritura y 422 ante valores fuera de rango o incoherentes."""
    # Sin token -> 401
    assert client.get("/api/v1/settings").status_code == 401
    assert client.patch("/api/v1/settings", json={"risk_threshold": 0.25}).status_code == 401

    # RRHH no puede modificar ni resetear -> 403
    assert (
        client.patch(
            "/api/v1/settings",
            headers=users_headers["rrhh"],
            json={"risk_threshold": 0.25},
        ).status_code
        == 403
    )
    assert (
        client.post("/api/v1/settings/reset", headers=users_headers["rrhh"]).status_code
        == 403
    )

    # Fuera de rango -> 422
    assert (
        client.patch(
            "/api/v1/settings",
            headers=users_headers["admin"],
            json={"risk_threshold": 0.99},
        ).status_code
        == 422
    )
    assert (
        client.patch(
            "/api/v1/settings",
            headers=users_headers["admin"],
            json={"max_csv_rows": 10},
        ).status_code
        == 422
    )

    # Coherencia: high_risk_threshold <= risk_threshold -> 422
    resp_incoherent = client.patch(
        "/api/v1/settings",
        headers=users_headers["admin"],
        json={"risk_threshold": 0.50, "high_risk_threshold": 0.40},
    )
    assert resp_incoherent.status_code == 422
    assert "estrictamente mayor" in resp_incoherent.json()["detail"].lower()

    # Cuerpo vacío -> 422
    assert (
        client.patch(
            "/api/v1/settings",
            headers=users_headers["admin"],
            json={},
        ).status_code
        == 422
    )


def test_high_risk_threshold_propagates_to_model_info_and_llm_helper(
    client: TestClient, users_headers
) -> None:
    """Verifica que high_risk_threshold se propague a /model/info y al nivel_riesgo del LLM."""
    from retencion.llm.generate import build_entrada, nivel_riesgo

    # Por defecto (0.40): 0.45 es 'alto'
    assert nivel_riesgo(0.45) == "alto"
    # Con umbral alto personalizado (0.55): 0.45 pasa a 'medio'
    assert nivel_riesgo(0.45, high_threshold=0.55) == "medio"
    assert nivel_riesgo(0.60, high_threshold=0.55) == "alto"

    entrada = build_entrada(
        0.45,
        0.19,
        [
            {
                "variable": "OverTime",
                "factor": "Horas extra",
                "valor": "Yes",
                "direccion": "aumenta el riesgo",
                "impacto": 0.12,
            }
        ],
        high_threshold=0.55,
    )
    assert entrada["nivel_riesgo"] == "medio"

    resp = client.patch(
        "/api/v1/settings",
        headers=users_headers["admin"],
        json={"high_risk_threshold": 0.55},
    )
    assert resp.status_code == 200
    info = client.get("/api/v1/model/info", headers=users_headers["rrhh"])
    assert info.status_code == 200
    assert info.json()["high_risk_threshold"] == 0.55


def test_classify_confidence_margin_bands_hu14() -> None:
    """Verifica el método documentado de confianza por margen respecto al umbral (HU14)."""
    from backend.app.settings_store import classify_confidence

    # Umbral 0.19:
    # margen >= 0.20 -> alta
    assert classify_confidence(0.45, 0.19) == "alta"
    # 0.08 <= margen < 0.20 -> media
    assert classify_confidence(0.30, 0.19) == "media"
    assert classify_confidence(0.05, 0.19) == "media"
    # margen < 0.08 -> baja (caso cercano al umbral)
    assert classify_confidence(0.22, 0.19) == "baja"
    assert classify_confidence(0.15, 0.19) == "baja"
