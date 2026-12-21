"""
Pruebas para HU24 y HU25: exportación de reporte de riesgo y planes de retención en CSV.
Rutas:
  - GET /api/v1/datasets/{id}/export/risk.csv
  - GET /api/v1/datasets/{id}/export/plans.csv
"""
from __future__ import annotations

import codecs
import csv
import io
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.core.security import create_access_token
from backend.app.db import Base, get_db
from backend.app.main import app
from backend.app.models import Dataset, Employee, Prediction, Recommendation, User
from backend.app.predictor_dep import get_predictor
from backend.app.routers.exports import (
    PLANS_CSV_HEADERS,
    RISK_CSV_HEADERS,
    sanitize_csv_cell,
)
from retencion.llm.schema import SENSITIVE_VARS


class FakeExplainPredictor:
    """Predictor liviano para pruebas determinísticas de exportación CSV."""

    version = "1.0-test"
    threshold = 0.30

    def __init__(self, include_sensitive_factor: bool = False):
        self.include_sensitive_factor = include_sensitive_factor
        self.explain_calls = 0

    def explain(self, df, k: int = 5):
        self.explain_calls += 1
        assert not (set(df.columns) & SENSITIVE_VARS)
        out = []
        for _, row in df.iterrows():
            emp_num = row.get("EmployeeNumber", 0)
            factors = [
                {
                    "factor": "Horas extra",
                    "variable": "OverTime",
                    "valor": row.get("OverTime", "Yes"),
                    "impacto": 0.1432,
                    "direccion": "aumenta el riesgo",
                    "actionable": True,
                },
                {
                    "factor": "Satisfacción laboral",
                    "variable": "JobSatisfaction",
                    "valor": 2,
                    "impacto": -0.052,
                    "direccion": "reduce el riesgo",
                    "actionable": True,
                },
                {
                    "factor": "Ingreso mensual",
                    "variable": "MonthlyIncome",
                    "valor": 3500,
                    "impacto": 0.041,
                    "direccion": "aumenta el riesgo",
                    "actionable": True,
                },
                {
                    "factor": "Equilibrio vida-trabajo",
                    "variable": "WorkLifeBalance",
                    "valor": 3,
                    "impacto": -0.021,
                    "direccion": "reduce el riesgo",
                    "actionable": True,
                },
                {
                    "factor": "Años en la empresa",
                    "variable": "YearsAtCompany",
                    "valor": int(emp_num) % 10,
                    "impacto": 0.015,
                    "direccion": "aumenta el riesgo",
                    "actionable": False,
                },
            ]
            if self.include_sensitive_factor:
                factors = [
                    {
                        "factor": "Edad",
                        "variable": "Age",
                        "valor": 35,
                        "impacto": 0.25,
                        "direccion": "aumenta el riesgo",
                        "actionable": False,
                    },
                    {
                        "factor": "Género",
                        "variable": "Gender",
                        "valor": "Female",
                        "impacto": 0.20,
                        "direccion": "aumenta el riesgo",
                        "actionable": False,
                    },
                    {
                        "factor": "Estado civil",
                        "variable": "MaritalStatus",
                        "valor": "Single",
                        "impacto": 0.18,
                        "direccion": "aumenta el riesgo",
                        "actionable": False,
                    },
                    *factors,
                ]
            out.append(factors)
        return out


def parse_csv_response(response) -> tuple[list[str], list[list[str]]]:
    """Valida BOM UTF-8 y parsea el CSV devuelto."""
    raw = response.content
    assert raw.startswith(codecs.BOM_UTF8), "Falta BOM UTF-8 (utf-8-sig)"
    decoded = raw.decode("utf-8-sig")
    rows = list(csv.reader(io.StringIO(decoded)))
    assert len(rows) >= 1
    return rows[0], rows[1:]


@pytest.fixture
def env(monkeypatch):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    with SessionLocal() as db:
        admin = User(
            email="admin@export.test",
            name="Admin",
            hashed_password="x",
            role="admin",
            active=True,
        )
        rrhh = User(
            email="rrhh@export.test",
            name="RRHH",
            hashed_password="x",
            role="rrhh",
            active=True,
        )
        otro = User(
            email="otro@export.test",
            name="Otro",
            hashed_password="x",
            role="otro",
            active=True,
        )
        db.add_all([admin, rrhh, otro])
        db.flush()

        headers = {
            u.role: {"Authorization": f"Bearer {create_access_token({'sub': str(u.id)})}"}
            for u in (admin, rrhh, otro)
        }

        ds_full = Dataset(filename="carga_completa.csv", rows=3, uploaded_by=rrhh.id)
        ds_empty_preds = Dataset(filename="sin_pred.csv", rows=1, uploaded_by=rrhh.id)
        db.add_all([ds_full, ds_empty_preds])
        db.flush()

        emp1 = Employee(
            dataset_id=ds_full.id,
            employee_id=101,
            department="Investigación",
            job_role="Analista sénior",
            data={
                "EmployeeNumber": 101,
                "OverTime": "No",
                "Age": 42,
                "Gender": "Male",
                "MaritalStatus": "Married",
            },
        )
        emp2 = Employee(
            dataset_id=ds_full.id,
            employee_id=202,
            department="Ventas",
            job_role="Ejecutivo comercial",
            data={
                "EmployeeNumber": 202,
                "OverTime": "Yes",
                "Age": 29,
                "Gender": "Female",
                "MaritalStatus": "Single",
            },
        )
        emp3 = Employee(
            dataset_id=ds_full.id,
            employee_id=303,
            department="RR. HH.",
            job_role="Especialista",
            data={"EmployeeNumber": 303, "OverTime": "No"},
        )
        emp_no_pred = Employee(
            dataset_id=ds_empty_preds.id,
            employee_id=404,
            department="Ventas",
            job_role="Vendedor",
            data={"EmployeeNumber": 404, "OverTime": "No"},
        )
        db.add_all([emp1, emp2, emp3, emp_no_pred])
        db.flush()

        db.add_all(
            [
                Prediction(
                    employee_pk=emp1.id,
                    dataset_id=ds_full.id,
                    probability=0.1234,
                    at_risk=False,
                    threshold=0.30,
                    model_version="1.0-test",
                ),
                Prediction(
                    employee_pk=emp2.id,
                    dataset_id=ds_full.id,
                    probability=0.7856,
                    at_risk=True,
                    threshold=0.30,
                    model_version="1.0-test",
                ),
                Prediction(
                    employee_pk=emp3.id,
                    dataset_id=ds_full.id,
                    probability=0.412,
                    at_risk=True,
                    threshold=0.30,
                    model_version="1.0-test",
                ),
            ]
        )

        t1 = datetime(2026, 11, 20, 10, 0, 0, tzinfo=timezone.utc)
        t2 = t1 + timedelta(hours=2)

        db.add_all(
            [
                Recommendation(
                    employee_pk=emp2.id,
                    dataset_id=ds_full.id,
                    created_by=rrhh.id,
                    plan={
                        "resumen": "Riesgo elevado asociado a horas extra.",
                        "nivel_riesgo": "alto",
                        "acciones": [
                            {
                                "factor": "OverTime",
                                "accion": "Redistribuir carga semanal.",
                                "prioridad": "alta",
                                "plazo": "30 dias",
                                "justificacion": "Reduce desgaste.",
                            }
                        ],
                        "advertencias": ["Estimación estadística."],
                    },
                    raw_response="{}",
                    input_snapshot={},
                    prompt_version="plan_retencion_v1",
                    llm_model="fake-llm",
                    status="aplicado",
                    comment="Reunión agendada con jefatura.",
                    created_at=t1,
                    updated_at=t1,
                ),
                Recommendation(
                    employee_pk=emp3.id,
                    dataset_id=ds_full.id,
                    created_by=admin.id,
                    plan={
                        "resumen": "Seguimiento preventivo sugerido.",
                        "nivel_riesgo": "medio",
                        "acciones": [
                            {
                                "factor": "JobSatisfaction",
                                "accion": "Plan de capacitación técnica.",
                                "prioridad": "media",
                                "plazo": "60 dias",
                                "justificacion": "Mejora satisfacción.",
                            }
                        ],
                        "advertencias": [],
                    },
                    raw_response="{}",
                    input_snapshot={},
                    prompt_version="plan_retencion_v1",
                    llm_model="fake-llm",
                    status="pendiente",
                    comment=None,
                    created_at=t2,
                    updated_at=t2,
                ),
            ]
        )
        db.commit()

        state = SimpleNamespace(
            engine=engine,
            SessionLocal=SessionLocal,
            predictor=FakeExplainPredictor(),
            headers=headers,
            ds_full_id=ds_full.id,
            ds_empty_id=ds_empty_preds.id,
            emp1_pk=emp1.id,
            emp2_pk=emp2.id,
            rrhh_id=rrhh.id,
        )

    def override_get_db():
        with SessionLocal() as session:
            yield session

    monkeypatch.setattr(
        app,
        "dependency_overrides",
        {
            get_db: override_get_db,
            get_predictor: lambda: state.predictor,
        },
    )

    with TestClient(app) as client:
        state.client = client
        yield state

    engine.dispose()


# ---------------------------------------------------------------------------
# Pruebas unitarias de sanitize_csv_cell
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("=1+1", "'=1+1"),
        ("+SUM(A1:A2)", "'+SUM(A1:A2)"),
        ("-2+3", "'-2+3"),
        ("@cmd|' /C calc'!A0", "'@cmd|' /C calc'!A0"),
        ("\t=1+1", "'\t=1+1"),
        ("\r=1+1", "'\r=1+1"),
        ("Texto normal", "Texto normal"),
        (None, ""),
        (42, "42"),
    ],
)
def test_sanitize_csv_cell(raw, expected):
    assert sanitize_csv_cell(raw) == expected


# ---------------------------------------------------------------------------
# HU24: GET /api/v1/datasets/{id}/export/risk.csv
# ---------------------------------------------------------------------------

class TestExportRiskCsv:
    def test_401_sin_token(self, env):
        r = env.client.get(f"/api/v1/datasets/{env.ds_full_id}/export/risk.csv")
        assert r.status_code == 401

    def test_403_rol_no_autorizado(self, env):
        r = env.client.get(
            f"/api/v1/datasets/{env.ds_full_id}/export/risk.csv",
            headers=env.headers["otro"],
        )
        assert r.status_code == 403

    def test_404_dataset_inexistente(self, env):
        r = env.client.get(
            "/api/v1/datasets/99999/export/risk.csv",
            headers=env.headers["rrhh"],
        )
        assert r.status_code == 404
        assert r.json()["detail"] == "Dataset no encontrado."

    def test_409_dataset_sin_predicciones(self, env):
        r = env.client.get(
            f"/api/v1/datasets/{env.ds_empty_id}/export/risk.csv",
            headers=env.headers["rrhh"],
        )
        assert r.status_code == 409
        assert "predicciones" in r.json()["detail"].lower()

    @pytest.mark.parametrize("role", ["rrhh", "admin"])
    def test_happy_path_cabeceras_orden_contenido_y_bom(self, env, role):
        r = env.client.get(
            f"/api/v1/datasets/{env.ds_full_id}/export/risk.csv",
            headers=env.headers[role],
        )
        assert r.status_code == 200
        assert r.headers["content-type"].startswith("text/csv")
        assert (
            r.headers["content-disposition"]
            == f'attachment; filename="riesgo_dataset_{env.ds_full_id}.csv"'
        )

        header, rows = parse_csv_response(r)
        assert header == RISK_CSV_HEADERS
        assert len(rows) == 3

        # Ordenado por probabilidad descendente: 202 (78.6), 303 (41.2), 101 (12.3)
        assert [row[0] for row in rows] == ["202", "303", "101"]

        # Fila 0: emp 202 (riesgo elevado, prob 0.7856 vs umbral 0.30 -> margen 0.4856 -> Alta)
        assert rows[0][1] == "Ventas"
        assert rows[0][2] == "Ejecutivo comercial"
        assert rows[0][3] == "78.6"
        assert rows[0][4] == "Riesgo elevado"
        assert rows[0][5] == "Alta"
        assert rows[0][6] == "1.0-test"
        assert " | " in rows[0][7]
        assert len(rows[0][7].split(" | ")) == 5
        assert "Horas extra" in rows[0][7]

        # Fila 2: emp 101 (riesgo bajo, tildes preservadas, prob 0.1234 vs umbral 0.30 -> margen 0.1766 -> Media)
        assert rows[2][1] == "Investigación"
        assert rows[2][2] == "Analista sénior"
        assert rows[2][3] == "12.3"
        assert rows[2][4] == "Riesgo bajo"
        assert rows[2][5] == "Media"
        assert rows[2][6] == "1.0-test"

        # Ausencia absoluta de atributos sensibles
        decoded = r.content.decode("utf-8-sig")
        for forbidden in ("Age", "Gender", "MaritalStatus", "Edad", "Género", "Estado civil"):
            assert forbidden not in decoded

    def test_filtra_factores_sensibles_si_el_predictor_los_devuelve(self, env):
        env.predictor = FakeExplainPredictor(include_sensitive_factor=True)
        r = env.client.get(
            f"/api/v1/datasets/{env.ds_full_id}/export/risk.csv",
            headers=env.headers["rrhh"],
        )
        assert r.status_code == 200
        decoded = r.content.decode("utf-8-sig")
        for forbidden in ("Age", "Gender", "MaritalStatus", "Edad", "Género", "Estado civil"):
            assert forbidden not in decoded

        _, rows = parse_csv_response(r)
        assert len(rows[0][7].split(" | ")) == 5

    def test_escape_csv_injection_en_celdas_de_riesgo(self, env):
        with env.SessionLocal() as db:
            emp = db.get(Employee, env.emp2_pk)
            emp.department = "=1+1"
            emp.job_role = "+HYPERLINK(\"http://evil\")"
            db.commit()

        r = env.client.get(
            f"/api/v1/datasets/{env.ds_full_id}/export/risk.csv",
            headers=env.headers["rrhh"],
        )
        assert r.status_code == 200
        _, rows = parse_csv_response(r)
        assert rows[0][1] == "'=1+1"
        assert rows[0][2] == "'+HYPERLINK(\"http://evil\")"

    def test_sin_n_mas_1_consultas_sql(self, env):
        queries: list[str] = []

        def listener(_conn, _cursor, statement, _parameters, _context, _executemany):
            queries.append(statement)

        event.listen(env.engine, "before_cursor_execute", listener)
        try:
            r = env.client.get(
                f"/api/v1/datasets/{env.ds_full_id}/export/risk.csv",
                headers=env.headers["rrhh"],
            )
            assert r.status_code == 200
            # Auth user + dataset check + 1 join query + 1 insert de auditoría (máx 4 consultas SQL)
            assert len(queries) <= 4
            assert env.predictor.explain_calls == 1
        finally:
            event.remove(env.engine, "before_cursor_execute", listener)

    def test_respeta_filtros_de_riesgo_departamento_y_busqueda_hu24(self, env):
        # Filtro risk=bajo -> solo emp 101
        r_low = env.client.get(
            f"/api/v1/datasets/{env.ds_full_id}/export/risk.csv?risk=bajo",
            headers=env.headers["rrhh"],
        )
        assert r_low.status_code == 200
        _, rows_low = parse_csv_response(r_low)
        assert [row[0] for row in rows_low] == ["101"]

        # Filtro dept=Ventas + q=202 -> solo emp 202
        r_filtered = env.client.get(
            f"/api/v1/datasets/{env.ds_full_id}/export/risk.csv?risk=alto&dept=Ventas&q=EMP-202",
            headers=env.headers["rrhh"],
        )
        assert r_filtered.status_code == 200
        _, rows_filtered = parse_csv_response(r_filtered)
        assert [row[0] for row in rows_filtered] == ["202"]

        # Filtros sin coincidencias -> 409
        r_none = env.client.get(
            f"/api/v1/datasets/{env.ds_full_id}/export/risk.csv?dept=Inexistente",
            headers=env.headers["rrhh"],
        )
        assert r_none.status_code == 409


# ---------------------------------------------------------------------------
# HU25: GET /api/v1/datasets/{id}/export/plans.csv
# ---------------------------------------------------------------------------

class TestExportPlansCsv:
    def test_401_sin_token(self, env):
        r = env.client.get(f"/api/v1/datasets/{env.ds_full_id}/export/plans.csv")
        assert r.status_code == 401

    def test_403_rol_no_autorizado(self, env):
        r = env.client.get(
            f"/api/v1/datasets/{env.ds_full_id}/export/plans.csv",
            headers=env.headers["otro"],
        )
        assert r.status_code == 403

    def test_404_dataset_inexistente(self, env):
        r = env.client.get(
            "/api/v1/datasets/99999/export/plans.csv",
            headers=env.headers["rrhh"],
        )
        assert r.status_code == 404
        assert r.json()["detail"] == "Dataset no encontrado."

    def test_409_dataset_sin_planes(self, env):
        r = env.client.get(
            f"/api/v1/datasets/{env.ds_empty_id}/export/plans.csv",
            headers=env.headers["rrhh"],
        )
        assert r.status_code == 409
        assert "planes" in r.json()["detail"].lower()

    @pytest.mark.parametrize("role", ["rrhh", "admin"])
    def test_happy_path_cabeceras_solo_con_recomendacion_y_bom(self, env, role):
        r = env.client.get(
            f"/api/v1/datasets/{env.ds_full_id}/export/plans.csv",
            headers=env.headers[role],
        )
        assert r.status_code == 200
        assert r.headers["content-type"].startswith("text/csv")
        assert (
            r.headers["content-disposition"]
            == f'attachment; filename="planes_dataset_{env.ds_full_id}.csv"'
        )

        header, rows = parse_csv_response(r)
        assert header == PLANS_CSV_HEADERS
        # Solo empleados 303 y 202 tienen recomendación (101 NO debe aparecer)
        assert len(rows) == 2
        assert [row[0] for row in rows] == ["303", "202"]

        # Fila 0: emp 303 (más reciente, pendiente, incluye versión de modelo y prompt HU25)
        assert rows[0][1] == "pendiente"
        assert rows[0][2].endswith("Z")
        assert rows[0][3] == "1.0-test"
        assert rows[0][4] == "fake-llm"
        assert rows[0][5] == "plan_retencion_v1"
        assert "Seguimiento preventivo sugerido." in rows[0][6]
        assert "Plan de capacitación técnica." in rows[0][6]
        assert rows[0][7] == ""

        # Fila 1: emp 202 (aplicado, con comentario con tilde y versiones)
        assert rows[1][1] == "aplicado"
        assert rows[1][2] == "2026-11-20T10:00:00Z"
        assert rows[1][3] == "1.0-test"
        assert rows[1][4] == "fake-llm"
        assert rows[1][5] == "plan_retencion_v1"
        assert "Riesgo elevado asociado a horas extra." in rows[1][6]
        assert "Redistribuir carga semanal." in rows[1][6]
        assert rows[1][7] == "Reunión agendada con jefatura."

        # Ausencia de atributos sensibles
        decoded = r.content.decode("utf-8-sig")
        for forbidden in ("Age", "Gender", "MaritalStatus"):
            assert forbidden not in decoded

    def test_escape_csv_injection_en_planes_y_comentarios(self, env):
        with env.SessionLocal() as db:
            rec = (
                db.query(Recommendation)
                .filter(Recommendation.employee_pk == env.emp2_pk)
                .first()
            )
            rec.comment = "=1+1"
            rec.plan = {**rec.plan, "resumen": "@SUM(1+1)"}
            db.commit()

        r = env.client.get(
            f"/api/v1/datasets/{env.ds_full_id}/export/plans.csv",
            headers=env.headers["rrhh"],
        )
        assert r.status_code == 200
        _, rows = parse_csv_response(r)
        emp2_row = next(row for row in rows if row[0] == "202")
        assert emp2_row[6].startswith("'@SUM(1+1)")
        assert emp2_row[7] == "'=1+1"

    def test_sin_n_mas_1_consultas_sql(self, env):
        queries: list[str] = []

        def listener(_conn, _cursor, statement, _parameters, _context, _executemany):
            queries.append(statement)

        event.listen(env.engine, "before_cursor_execute", listener)
        try:
            r = env.client.get(
                f"/api/v1/datasets/{env.ds_full_id}/export/plans.csv",
                headers=env.headers["rrhh"],
            )
            assert r.status_code == 200
            # Auth user + dataset check + 1 join query + 1 insert de auditoría (máx 4 consultas SQL)
            assert len(queries) <= 4
        finally:
            event.remove(env.engine, "before_cursor_execute", listener)
