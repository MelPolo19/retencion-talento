"""
Pruebas del historial consolidado de evaluaciones y planes por empleado (HU23).
Cubre:
  - Consulta consolidada entre varias cargas (fecha, versión de modelo, riesgo y planes).
  - Filtros por período (date_from / date_to) y validación de rango invertido (422).
  - Empleado inexistente -> 404.
  - Permisos: 401 sin token, 403 para rol inválido, 200 para rrhh y admin.
"""
from __future__ import annotations

from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.app.core.security import create_access_token, hash_password
from backend.app.db import Base, get_db
from backend.app.main import app
from backend.app.models import Dataset, Employee, Prediction, Recommendation, User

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
def seeded_history(db_session):
    admin = User(
        email="admin@empresa.com",
        name="Admin",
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
    other = User(
        email="otro@empresa.com",
        name="Externo",
        hashed_password=hash_password("OtroClaveSegura123"),
        role="guest",
        active=True,
    )
    db_session.add_all([admin, rrhh, other])
    db_session.flush()

    dt_oct = datetime(2026, 10, 15, 10, 0, tzinfo=timezone.utc)
    dt_nov = datetime(2026, 11, 20, 14, 30, tzinfo=timezone.utc)

    ds1 = Dataset(filename="octubre.csv", rows=1, uploaded_by=rrhh.id, created_at=dt_oct)
    ds2 = Dataset(filename="noviembre.csv", rows=1, uploaded_by=rrhh.id, created_at=dt_nov)
    db_session.add_all([ds1, ds2])
    db_session.flush()

    emp1 = Employee(
        dataset_id=ds1.id,
        employee_id=1052,
        job_role="Sales Representative",
        department="Sales",
        data={"EmployeeNumber": 1052, "OverTime": "Yes"},
    )
    emp2 = Employee(
        dataset_id=ds2.id,
        employee_id=1052,
        job_role="Sales Executive",
        department="Sales",
        data={"EmployeeNumber": 1052, "OverTime": "No"},
    )
    db_session.add_all([emp1, emp2])
    db_session.flush()

    pred1 = Prediction(
        employee_pk=emp1.id,
        dataset_id=ds1.id,
        probability=0.58,
        at_risk=True,
        threshold=0.19,
        model_version="1",
        created_at=dt_oct,
    )
    pred2 = Prediction(
        employee_pk=emp2.id,
        dataset_id=ds2.id,
        probability=0.14,
        at_risk=False,
        threshold=0.19,
        model_version="2",
        created_at=dt_nov,
    )
    db_session.add_all([pred1, pred2])

    rec1 = Recommendation(
        employee_pk=emp1.id,
        dataset_id=ds1.id,
        created_by=rrhh.id,
        plan={
            "resumen": "Riesgo elevado en octubre por horas extra.",
            "nivel_riesgo": "alto",
            "acciones": [
                {
                    "factor": "OverTime",
                    "accion": "Reequilibrar carga semanal.",
                    "prioridad": "alta",
                    "plazo": "30 dias",
                    "justificacion": "Horas extra constantes.",
                }
            ],
            "advertencias": ["Es una estimación estadística; la decisión final es de RR. HH."],
        },
        raw_response="{}",
        input_snapshot={},
        prompt_version="plan_retencion_v1",
        llm_model="gemini-3.1-flash-lite",
        status="aplicado",
        comment="Se ajustó horario en octubre.",
        created_at=dt_oct,
    )
    db_session.add(rec1)
    db_session.commit()

    return {
        "admin_headers": {"Authorization": f"Bearer {create_access_token({'sub': str(admin.id), 'role': 'admin'})}"},
        "rrhh_headers": {"Authorization": f"Bearer {create_access_token({'sub': str(rrhh.id), 'role': 'rrhh'})}"},
        "other_headers": {"Authorization": f"Bearer {create_access_token({'sub': str(other.id), 'role': 'guest'})}"},
        "ds1_id": ds1.id,
        "ds2_id": ds2.id,
    }


@pytest.mark.parametrize("role_key", ["rrhh_headers", "admin_headers"])
def test_employee_history_returns_evaluations_and_plans_across_datasets(
    client: TestClient, seeded_history, role_key: str
) -> None:
    """Devuelve evaluaciones y planes ordenados del más reciente al más antiguo."""
    resp = client.get("/api/v1/employees/1052/history", headers=seeded_history[role_key])
    assert resp.status_code == 200
    body = resp.json()

    assert body["employee_id"] == 1052
    assert body["latest_department"] == "Sales"
    assert body["latest_job_role"] == "Sales Executive"

    assert len(body["evaluations"]) == 2
    assert body["evaluations"][0]["dataset_filename"] == "noviembre.csv"
    assert body["evaluations"][0]["model_version"] == "2"
    assert body["evaluations"][0]["at_risk"] is False
    assert body["evaluations"][1]["dataset_filename"] == "octubre.csv"
    assert body["evaluations"][1]["model_version"] == "1"
    assert body["evaluations"][1]["at_risk"] is True

    assert len(body["plans"]) == 1
    assert body["plans"][0]["dataset_filename"] == "octubre.csv"
    assert body["plans"][0]["status"] == "aplicado"
    assert body["plans"][0]["prompt_version"] == "plan_retencion_v1"
    assert body["plans"][0]["comment"] == "Se ajustó horario en octubre."


def test_employee_history_period_filter_and_validation(
    client: TestClient, seeded_history
) -> None:
    """Filtra evaluaciones y planes por date_from y date_to, y rechaza rango invertido."""
    headers = seeded_history["rrhh_headers"]

    # Solo octubre
    resp_oct = client.get(
        "/api/v1/employees/1052/history?date_from=2026-10-01&date_to=2026-10-31",
        headers=headers,
    )
    assert resp_oct.status_code == 200
    body_oct = resp_oct.json()
    assert len(body_oct["evaluations"]) == 1
    assert body_oct["evaluations"][0]["dataset_filename"] == "octubre.csv"
    assert len(body_oct["plans"]) == 1

    # Solo noviembre (evaluación sin planes)
    resp_nov = client.get(
        "/api/v1/employees/1052/history?date_from=2026-11-01&date_to=2026-11-30",
        headers=headers,
    )
    assert resp_nov.status_code == 200
    body_nov = resp_nov.json()
    assert len(body_nov["evaluations"]) == 1
    assert body_nov["evaluations"][0]["dataset_filename"] == "noviembre.csv"
    assert body_nov["plans"] == []

    # Rango sin resultados devuelve 200 vacío (el empleado sí existe)
    resp_empty = client.get(
        "/api/v1/employees/1052/history?date_from=2025-01-01&date_to=2025-12-31",
        headers=headers,
    )
    assert resp_empty.status_code == 200
    assert resp_empty.json()["evaluations"] == []
    assert resp_empty.json()["plans"] == []

    # Rango invertido -> 422
    resp_bad = client.get(
        "/api/v1/employees/1052/history?date_from=2026-12-01&date_to=2026-10-01",
        headers=headers,
    )
    assert resp_bad.status_code == 422


def test_employee_history_errors_and_permissions(
    client: TestClient, seeded_history
) -> None:
    """Verifica 401 sin token, 403 para rol no autorizado y 404 para empleado inexistente."""
    assert client.get("/api/v1/employees/1052/history").status_code == 401
    assert (
        client.get(
            "/api/v1/employees/1052/history",
            headers=seeded_history["other_headers"],
        ).status_code
        == 403
    )
    assert (
        client.get(
            "/api/v1/employees/999999/history",
            headers=seeded_history["rrhh_headers"],
        ).status_code
        == 404
    )
