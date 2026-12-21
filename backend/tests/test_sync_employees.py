"""
Pruebas de actualización / sincronización de empleados por ID (HU08).
Cubre:
  - Empleados existentes se actualizan por EmployeeNumber y nuevos se agregan.
  - Historial previo de evaluaciones (Prediction) y planes (Recommendation) queda intacto.
  - La operación queda registrada en audit_logs ('datasets.synced').
  - Casos de error y permisos (401, 403, 404, 400 CSV inválido).
"""
from __future__ import annotations

import csv
import io

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.app.core.security import create_access_token, hash_password
from backend.app.db import Base, get_db
from backend.app.main import app
from backend.app.models import AuditLog, Dataset, Employee, Prediction, Recommendation, User

_TEST_DB_URL = "sqlite:///file::memory:?cache=shared&uri=true"

_BASE_ROW: dict[str, object] = {
    "BusinessTravel": "Travel_Rarely",
    "DailyRate": 800,
    "Department": "Sales",
    "DistanceFromHome": 5,
    "Education": 3,
    "EducationField": "Marketing",
    "EmployeeCount": 1,
    "EmployeeNumber": 1001,
    "EnvironmentSatisfaction": 3,
    "HourlyRate": 60,
    "JobInvolvement": 3,
    "JobLevel": 2,
    "JobRole": "Sales Executive",
    "JobSatisfaction": 3,
    "MonthlyIncome": 5500,
    "MonthlyRate": 12000,
    "NumCompaniesWorked": 2,
    "Over18": "Y",
    "OverTime": "No",
    "PercentSalaryHike": 14,
    "PerformanceRating": 3,
    "RelationshipSatisfaction": 3,
    "StandardHours": 80,
    "StockOptionLevel": 1,
    "TotalWorkingYears": 8,
    "TrainingTimesLastYear": 3,
    "WorkLifeBalance": 3,
    "YearsAtCompany": 4,
    "YearsInCurrentRole": 2,
    "YearsSinceLastPromotion": 1,
    "YearsWithCurrManager": 2,
}


def _build_csv_bytes(rows: list[dict[str, object]]) -> bytes:
    buf = io.StringIO()
    headers = list(rows[0].keys())
    writer = csv.DictWriter(buf, fieldnames=headers)
    writer.writeheader()
    writer.writerows(rows)
    return buf.getvalue().encode("utf-8")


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
def sync_env(db_session):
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

    ds = Dataset(filename="base.csv", rows=2, uploaded_by=rrhh.id)
    db_session.add(ds)
    db_session.flush()

    row1 = {**_BASE_ROW, "EmployeeNumber": 1001, "JobRole": "Sales Representative", "OverTime": "No"}
    row2 = {**_BASE_ROW, "EmployeeNumber": 1002, "Department": "Research & Development", "JobRole": "Research Scientist"}

    emp1 = Employee(
        dataset_id=ds.id,
        employee_id=1001,
        job_role=str(row1["JobRole"]),
        department=str(row1["Department"]),
        data=row1,
    )
    emp2 = Employee(
        dataset_id=ds.id,
        employee_id=1002,
        job_role=str(row2["JobRole"]),
        department=str(row2["Department"]),
        data=row2,
    )
    db_session.add_all([emp1, emp2])
    db_session.flush()

    pred1 = Prediction(
        employee_pk=emp1.id,
        dataset_id=ds.id,
        probability=0.45,
        at_risk=True,
        threshold=0.19,
        model_version="1",
    )
    rec1 = Recommendation(
        employee_pk=emp1.id,
        dataset_id=ds.id,
        created_by=rrhh.id,
        plan={"resumen": "Plan previo", "nivel_riesgo": "alto", "acciones": [], "advertencias": []},
        raw_response="{}",
        input_snapshot={},
        prompt_version="plan_retencion_v1",
        llm_model="gemini-3.1-flash-lite",
        status="aplicado",
        comment="Seguimiento previo",
    )
    db_session.add_all([pred1, rec1])
    db_session.commit()

    return {
        "dataset_id": ds.id,
        "emp1_pk": emp1.id,
        "rec1_id": rec1.id,
        "pred1_id": pred1.id,
        "admin_headers": {"Authorization": f"Bearer {create_access_token({'sub': str(admin.id), 'role': 'admin'})}"},
        "rrhh_headers": {"Authorization": f"Bearer {create_access_token({'sub': str(rrhh.id), 'role': 'rrhh'})}"},
        "other_headers": {"Authorization": f"Bearer {create_access_token({'sub': str(other.id), 'role': 'guest'})}"},
    }


def test_sync_updates_existing_adds_new_preserves_history_and_audits(
    client: TestClient, db_session, sync_env
) -> None:
    """Caso feliz HU08: upsert por ID, historial intacto y trazabilidad en audit_logs."""
    # 1001 se actualiza (puesto y OverTime), 1003 es nuevo, 1002 no viene en el CSV y se conserva
    csv_bytes = _build_csv_bytes(
        [
            {
                **_BASE_ROW,
                "EmployeeNumber": 1001,
                "JobRole": "Sales Executive",
                "OverTime": "Yes",
                "Age": 34,  # sensible -> debe ignorarse con warning
            },
            {
                **_BASE_ROW,
                "EmployeeNumber": 1003,
                "Department": "Human Resources",
                "JobRole": "Human Resources",
            },
        ]
    )

    resp = client.post(
        f"/api/v1/datasets/{sync_env['dataset_id']}/sync",
        headers=sync_env["rrhh_headers"],
        files={"file": ("actualizacion.csv", csv_bytes, "text/csv")},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["dataset_id"] == sync_env["dataset_id"]
    assert body["updated"] == 1
    assert body["created"] == 1
    assert body["unchanged_existing"] == 1
    assert body["total_rows"] == 3
    assert any("Age" in w for w in body["warnings"])

    db_session.expire_all()

    # 1. Empleado 1001 actualizado manteniendo el mismo PK y sin guardar 'Age'
    emp1 = (
        db_session.query(Employee)
        .filter(Employee.dataset_id == sync_env["dataset_id"], Employee.employee_id == 1001)
        .one()
    )
    assert emp1.id == sync_env["emp1_pk"]
    assert emp1.job_role == "Sales Executive"
    assert emp1.data["OverTime"] == "Yes"
    assert "Age" not in emp1.data

    # 2. Empleado 1003 creado y 1002 intacto
    emp_ids = sorted(
        e.employee_id
        for e in db_session.query(Employee)
        .filter(Employee.dataset_id == sync_env["dataset_id"])
        .all()
    )
    assert emp_ids == [1001, 1002, 1003]

    # 3. Historial previo de predicciones y planes queda intacto
    pred = db_session.get(Prediction, sync_env["pred1_id"])
    rec = db_session.get(Recommendation, sync_env["rec1_id"])
    assert pred is not None and pred.employee_pk == sync_env["emp1_pk"]
    assert rec is not None and rec.status == "aplicado" and rec.comment == "Seguimiento previo"

    # 4. Operación registrada en trazabilidad (audit_logs)
    audit = (
        db_session.query(AuditLog)
        .filter(AuditLog.action == "datasets.synced")
        .one_or_none()
    )
    assert audit is not None
    assert audit.resource == f"dataset:{sync_env['dataset_id']}"
    assert "Actualizados: 1" in (audit.detail or "")
    assert "agregados: 1" in (audit.detail or "")


def test_sync_errors_and_permissions(client: TestClient, sync_env) -> None:
    """Verifica 401, 403, 404 y 400 cuando el CSV es inválido."""
    valid_csv = _build_csv_bytes([{**_BASE_ROW, "EmployeeNumber": 2001}])

    # Sin token -> 401
    assert (
        client.post(
            f"/api/v1/datasets/{sync_env['dataset_id']}/sync",
            files={"file": ("sync.csv", valid_csv, "text/csv")},
        ).status_code
        == 401
    )

    # Rol no autorizado -> 403
    assert (
        client.post(
            f"/api/v1/datasets/{sync_env['dataset_id']}/sync",
            headers=sync_env["other_headers"],
            files={"file": ("sync.csv", valid_csv, "text/csv")},
        ).status_code
        == 403
    )

    # Dataset inexistente -> 404
    assert (
        client.post(
            "/api/v1/datasets/99999/sync",
            headers=sync_env["admin_headers"],
            files={"file": ("sync.csv", valid_csv, "text/csv")},
        ).status_code
        == 404
    )

    # CSV inválido (valor no permitido en OverTime) -> 400 con lista de errores
    bad_csv = _build_csv_bytes([{**_BASE_ROW, "EmployeeNumber": 1001, "OverTime": "TalVez"}])
    resp_bad = client.post(
        f"/api/v1/datasets/{sync_env['dataset_id']}/sync",
        headers=sync_env["rrhh_headers"],
        files={"file": ("malo.csv", bad_csv, "text/csv")},
    )
    assert resp_bad.status_code == 400
    assert len(resp_bad.json()["errors"]) >= 1
