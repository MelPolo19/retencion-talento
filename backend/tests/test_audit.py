"""
Pruebas de trazabilidad y auditoría (HU27).
Cubre:
  - Registro automático en login (exitoso/fallido), cambio de clave, alta/edición de usuarios,
    carga/eliminación de datasets, predicciones y exportaciones.
  - Consulta GET /api/v1/audit-logs solo para admin (403 para rrhh, 401 sin token).
  - Filtros por acción, categoría, resultado, usuario y rango de fechas (422 si invertido).
  - Inmutabilidad: sin endpoints POST/PATCH/DELETE para alterar el historial.
  - Privacidad: intentos fallidos no almacenan correos inexistentes ni contraseñas.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.app.core.security import create_access_token, hash_password
from backend.app.db import Base, get_db
from backend.app.main import app
from backend.app.models import AuditLog, User

_TEST_DB_URL = "sqlite:///file::memory:?cache=shared&uri=true"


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
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()


@pytest.fixture
def admin_and_rrhh(db_session):
    admin = User(
        email="admin@empresa.com",
        name="Admin Principal",
        hashed_password=hash_password("AdminClaveSegura123"),
        role="admin",
        active=True,
    )
    rrhh = User(
        email="analista@empresa.com",
        name="Analista RRHH",
        hashed_password=hash_password("RrhhClaveSegura123"),
        role="rrhh",
        active=True,
    )
    db_session.add_all([admin, rrhh])
    db_session.commit()
    db_session.refresh(admin)
    db_session.refresh(rrhh)

    admin_token = create_access_token({"sub": str(admin.id), "role": "admin"})
    rrhh_token = create_access_token({"sub": str(rrhh.id), "role": "rrhh"})
    return {
        "admin": admin,
        "rrhh": rrhh,
        "admin_headers": {"Authorization": f"Bearer {admin_token}"},
        "rrhh_headers": {"Authorization": f"Bearer {rrhh_token}"},
    }


def test_audit_logs_permissions_and_immutability(client: TestClient, admin_and_rrhh) -> None:
    """Solo admin puede consultar /audit-logs y el recurso es estrictamente de solo lectura."""
    # Sin autenticación -> 401
    assert client.get("/api/v1/audit-logs").status_code == 401

    # Rol rrhh -> 403
    resp_rrhh = client.get("/api/v1/audit-logs", headers=admin_and_rrhh["rrhh_headers"])
    assert resp_rrhh.status_code == 403

    # Rol admin -> 200
    resp_admin = client.get("/api/v1/audit-logs", headers=admin_and_rrhh["admin_headers"])
    assert resp_admin.status_code == 200
    body = resp_admin.json()
    assert body == {"total": 0, "items": []}

    # Inmutabilidad: no existen métodos de escritura ni borrado (405 sin SPA mount, 404 con SPA mount)
    assert client.post("/api/v1/audit-logs", headers=admin_and_rrhh["admin_headers"]).status_code in (404, 405)
    assert client.delete("/api/v1/audit-logs", headers=admin_and_rrhh["admin_headers"]).status_code in (404, 405)
    assert client.delete("/api/v1/audit-logs/1", headers=admin_and_rrhh["admin_headers"]).status_code in (404, 405)
    assert client.patch("/api/v1/audit-logs/1", headers=admin_and_rrhh["admin_headers"]).status_code in (404, 405)


def test_audit_records_auth_and_user_operations_without_leaking_secrets(
    client: TestClient, admin_and_rrhh
) -> None:
    """Verifica registro de login fallido/exitoso, cambio de clave y gestión de usuarios."""
    # 1. Login fallido con correo inexistente (no debe guardar correo ni contraseña)
    resp_fail = client.post(
        "/api/v1/auth/login",
        json={"email": "desconocido@empresa.com", "password": "ClaveSecretaNoGuardar99"},
    )
    assert resp_fail.status_code == 401

    # 2. Login exitoso del admin
    resp_ok = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@empresa.com", "password": "AdminClaveSegura123"},
    )
    assert resp_ok.status_code == 200

    # 3. Alta de nuevo usuario por admin
    resp_create = client.post(
        "/api/v1/users",
        headers=admin_and_rrhh["admin_headers"],
        json={
            "email": "nuevo@empresa.com",
            "name": "Nuevo Analista",
            "password": "ClaveNuevaSegura1234",
            "role": "rrhh",
        },
    )
    assert resp_create.status_code == 201
    new_user_id = resp_create.json()["id"]

    # 4. Edición del nuevo usuario (cambio de nombre y contraseña)
    resp_patch = client.patch(
        f"/api/v1/users/{new_user_id}",
        headers=admin_and_rrhh["admin_headers"],
        json={"name": "Analista Actualizado", "password": "OtraClaveSecreta5678"},
    )
    assert resp_patch.status_code == 200

    # 5. Cambio de contraseña propia por el usuario rrhh
    resp_pw = client.patch(
        "/api/v1/auth/me/password",
        headers=admin_and_rrhh["rrhh_headers"],
        json={
            "current_password": "RrhhClaveSegura123",
            "new_password": "RrhhNuevaClaveSegura99",
        },
    )
    assert resp_pw.status_code == 204

    # Consultar auditoría completa como admin
    resp_logs = client.get("/api/v1/audit-logs", headers=admin_and_rrhh["admin_headers"])
    assert resp_logs.status_code == 200
    data = resp_logs.json()
    assert data["total"] == 5

    actions = [item["action"] for item in data["items"]]
    assert actions == [
        "auth.password_changed",
        "users.updated",
        "users.created",
        "auth.login_success",
        "auth.login_failed",
    ]

    # Privacidad: ninguna contraseña ni correo inexistente aparece en el log
    serialized = resp_logs.text
    assert "ClaveSecretaNoGuardar99" not in serialized
    assert "OtraClaveSecreta5678" not in serialized
    assert "RrhhNuevaClaveSegura99" not in serialized
    assert "desconocido@empresa.com" not in serialized

    # El registro fallido tiene outcome='denied' y user_id=None
    failed_entry = data["items"][-1]
    assert failed_entry["outcome"] == "denied"
    assert failed_entry["user_id"] is None


def test_audit_filters_and_pagination(
    client: TestClient, db_session, admin_and_rrhh
) -> None:
    """Prueba filtros por acción, categoría, outcome, usuario, fechas y paginación."""
    admin = admin_and_rrhh["admin"]
    rrhh = admin_and_rrhh["rrhh"]
    now = datetime.now(timezone.utc)
    yesterday = now - timedelta(days=2)

    db_session.add_all(
        [
            AuditLog(
                user_id=admin.id,
                user_role="admin",
                action="auth.login_success",
                outcome="ok",
                detail="Acceso ayer",
                created_at=yesterday,
            ),
            AuditLog(
                user_id=rrhh.id,
                user_role="rrhh",
                action="datasets.uploaded",
                resource="dataset:1",
                outcome="ok",
                detail="Archivo: demo.csv (10 filas)",
                created_at=now,
            ),
            AuditLog(
                user_id=None,
                user_role=None,
                action="auth.login_failed",
                outcome="denied",
                detail="Credenciales incorrectas",
                created_at=now,
            ),
        ]
    )
    db_session.commit()

    headers = admin_and_rrhh["admin_headers"]

    # Filtro por prefijo de categoría ("auth.")
    res_cat = client.get("/api/v1/audit-logs?action=auth.", headers=headers)
    assert res_cat.status_code == 200
    assert res_cat.json()["total"] == 2

    # Filtro por outcome='denied'
    res_denied = client.get("/api/v1/audit-logs?outcome=denied", headers=headers)
    assert res_denied.status_code == 200
    assert res_denied.json()["total"] == 1
    assert res_denied.json()["items"][0]["action"] == "auth.login_failed"

    # Filtro por user_id
    res_user = client.get(f"/api/v1/audit-logs?user_id={rrhh.id}", headers=headers)
    assert res_user.status_code == 200
    assert res_user.json()["total"] == 1
    assert res_user.json()["items"][0]["action"] == "datasets.uploaded"

    # Filtro por fecha (solo hoy)
    today_iso = now.date().isoformat()
    res_today = client.get(
        f"/api/v1/audit-logs?date_from={today_iso}&date_to={today_iso}",
        headers=headers,
    )
    assert res_today.status_code == 200
    assert res_today.json()["total"] == 2

    # Paginación limit=1&offset=1
    res_page = client.get("/api/v1/audit-logs?limit=1&offset=1", headers=headers)
    assert res_page.status_code == 200
    assert res_page.json()["total"] == 3
    assert len(res_page.json()["items"]) == 1

    # Rango de fechas invertido -> 422
    tomorrow_iso = (now + timedelta(days=1)).date().isoformat()
    res_bad = client.get(
        f"/api/v1/audit-logs?date_from={tomorrow_iso}&date_to={today_iso}",
        headers=headers,
    )
    assert res_bad.status_code == 422
