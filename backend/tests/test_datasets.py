"""
Pruebas para HU06–HU07: Carga y validación de CSV de empleados.
Prefijo: /api/v1/datasets
"""
from __future__ import annotations

import io
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.app.core.security import create_access_token, hash_password
from backend.app.db import Base, get_db
from backend.app.main import app
from backend.app.models import Dataset, Employee, Prediction, Recommendation, User

_TEST_DB_URL = "sqlite:///file::memory:?cache=shared&uri=true"

# Columnas requeridas mínimas para construir CSVs falsos en los tests
ALL_VALID_COLUMNS = [
    "Age",
    "Attrition",
    "BusinessTravel",
    "DailyRate",
    "Department",
    "DistanceFromHome",
    "Education",
    "EducationField",
    "EmployeeCount",
    "EmployeeNumber",
    "EnvironmentSatisfaction",
    "Gender",
    "HourlyRate",
    "JobInvolvement",
    "JobLevel",
    "JobRole",
    "JobSatisfaction",
    "MaritalStatus",
    "MonthlyIncome",
    "MonthlyRate",
    "NumCompaniesWorked",
    "Over18",
    "OverTime",
    "PercentSalaryHike",
    "PerformanceRating",
    "RelationshipSatisfaction",
    "StandardHours",
    "StockOptionLevel",
    "TotalWorkingYears",
    "TrainingTimesLastYear",
    "WorkLifeBalance",
    "YearsAtCompany",
    "YearsInCurrentRole",
    "YearsSinceLastPromotion",
    "YearsWithCurrManager",
]


def make_valid_row(emp_num: int = 1, overtime: str = "Yes") -> list:
    return [
        35,  # Age
        "No",  # Attrition
        "Travel_Rarely",  # BusinessTravel
        800,  # DailyRate
        "Sales",  # Department
        5,  # DistanceFromHome
        3,  # Education
        "Marketing",  # EducationField
        1,  # EmployeeCount
        emp_num,  # EmployeeNumber
        3,  # EnvironmentSatisfaction
        "Female",  # Gender
        65,  # HourlyRate
        3,  # JobInvolvement
        2,  # JobLevel
        "Sales Executive",  # JobRole
        4,  # JobSatisfaction
        "Single",  # MaritalStatus
        5200,  # MonthlyIncome
        14000,  # MonthlyRate
        2,  # NumCompaniesWorked
        "Y",  # Over18
        overtime,  # OverTime
        14,  # PercentSalaryHike
        3,  # PerformanceRating
        3,  # RelationshipSatisfaction
        80,  # StandardHours
        1,  # StockOptionLevel
        8,  # TotalWorkingYears
        3,  # TrainingTimesLastYear
        3,  # WorkLifeBalance
        6,  # YearsAtCompany
        4,  # YearsInCurrentRole
        1,  # YearsSinceLastPromotion
        4,  # YearsWithCurrManager
    ]


def build_csv_str(header: list[str], rows: list[list]) -> str:
    lines = [",".join(str(h) for h in header)]
    for row in rows:
        lines.append(",".join(str(v) for v in row))
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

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
def client(db_engine, db_session):
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=db_engine)

    def override_get_db():
        session = TestingSession()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app, raise_server_exceptions=True) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def rrhh_user(db_session) -> User:
    user = User(
        email="rrhh@test.com",
        name="Recursos Humanos",
        hashed_password=hash_password("rrhhpass123"),
        role="rrhh",
        active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    return user


@pytest.fixture
def rrhh_token(client, rrhh_user) -> str:
    r = client.post(
        "/api/v1/auth/login",
        json={"email": "rrhh@test.com", "password": "rrhhpass123"},
    )
    assert r.status_code == 200
    return r.json()["access_token"]


@pytest.fixture
def auth_headers(rrhh_token) -> dict[str, str]:
    return {"Authorization": f"Bearer {rrhh_token}"}


# ---------------------------------------------------------------------------
# Pruebas de carga y validación de CSV
# ---------------------------------------------------------------------------

class TestDatasetUpload:
    def test_carga_valida_201(self, client, auth_headers):
        """Carga de CSV válido devuelve 201 con id, filename, rows, created_at y warnings."""
        csv_content = build_csv_str(
            ALL_VALID_COLUMNS,
            [make_valid_row(101), make_valid_row(102)],
        )
        files = {"file": ("empleados_prueba.csv", csv_content, "text/csv")}
        r = client.post("/api/v1/datasets", files=files, headers=auth_headers)
        assert r.status_code == 201
        data = r.json()
        assert data["id"] > 0
        assert data["filename"] == "empleados_prueba.csv"
        assert data["rows"] == 2
        assert "created_at" in data
        assert any("Age, Gender, MaritalStatus" in w for w in data["warnings"])

    def test_sin_token_401(self, client):
        """POST /datasets sin token devuelve 401."""
        csv_content = build_csv_str(ALL_VALID_COLUMNS, [make_valid_row(101)])
        files = {"file": ("data.csv", csv_content, "text/csv")}
        r = client.post("/api/v1/datasets", files=files)
        assert r.status_code == 401
        assert r.headers.get("www-authenticate") == "Bearer"

    def test_solo_extension_csv(self, client, auth_headers):
        """Archivos con extensiones distintas a .csv se rechazan con 400."""
        files = {"file": ("documento.xlsx", b"contenido binario", "application/octet-stream")}
        r = client.post("/api/v1/datasets", files=files, headers=auth_headers)
        assert r.status_code == 400
        assert "extensión .csv" in r.json()["detail"].lower()

    def test_archivo_mayor_5mb_413(self, client, auth_headers):
        """Archivos de más de 5 MB son rechazados con 413."""
        # 5 MB + 1024 bytes
        large_content = b"x" * (5 * 1024 * 1024 + 1024)
        files = {"file": ("grande.csv", large_content, "text/csv")}
        r = client.post("/api/v1/datasets", files=files, headers=auth_headers)
        assert r.status_code == 413
        assert "5 mb" in r.json()["detail"].lower()

    def test_falta_columna_requerida_400(self, client, auth_headers):
        """Falta de una columna requerida (p. ej. Department) devuelve 400 con lista de errores."""
        cols = [c for c in ALL_VALID_COLUMNS if c != "Department"]
        row = [v for idx, v in enumerate(make_valid_row(101)) if ALL_VALID_COLUMNS[idx] != "Department"]
        csv_content = build_csv_str(cols, [row])

        files = {"file": ("faltan_columnas.csv", csv_content, "text/csv")}
        r = client.post("/api/v1/datasets", files=files, headers=auth_headers)
        assert r.status_code == 400
        data = r.json()
        assert "errors" in data
        assert any(e["column"] == "Department" for e in data["errors"])

    def test_valor_no_permitido_en_overtime(self, client, auth_headers):
        """Valor no permitido en OverTime reporta fila 2 y columna OverTime."""
        csv_content = build_csv_str(
            ALL_VALID_COLUMNS,
            [make_valid_row(101, overtime="Invalido")],
        )
        files = {"file": ("overtime_malo.csv", csv_content, "text/csv")}
        r = client.post("/api/v1/datasets", files=files, headers=auth_headers)
        assert r.status_code == 400
        data = r.json()
        assert "errors" in data
        err = data["errors"][0]
        assert err["row"] == 2
        assert err["column"] == "OverTime"
        assert "valor no permitido" in err["message"]

    def test_mas_de_20_errores_se_cortan_en_20(self, client, auth_headers):
        """Si hay más de 20 errores en el archivo, la respuesta devuelve máximo 20."""
        # 25 filas con OverTime inválido
        rows = [make_valid_row(100 + i, overtime="Invalido") for i in range(25)]
        csv_content = build_csv_str(ALL_VALID_COLUMNS, rows)

        files = {"file": ("muchos_errores.csv", csv_content, "text/csv")}
        r = client.post("/api/v1/datasets", files=files, headers=auth_headers)
        assert r.status_code == 400
        data = r.json()
        assert len(data["errors"]) == 20

    def test_employee_number_duplicado(self, client, auth_headers):
        """EmployeeNumber repetido dentro del mismo CSV genera error 400."""
        csv_content = build_csv_str(
            ALL_VALID_COLUMNS,
            [make_valid_row(999), make_valid_row(999)],
        )
        files = {"file": ("duplicado.csv", csv_content, "text/csv")}
        r = client.post("/api/v1/datasets", files=files, headers=auth_headers)
        assert r.status_code == 400
        data = r.json()
        assert any(e["column"] == "EmployeeNumber" and "duplicado" in e["message"] for e in data["errors"])

    def test_columnas_sensibles_ignoradas_no_en_data(self, client, auth_headers, db_session):
        """Las columnas sensibles se ignoran con warning y NO se almacenan en employee.data."""
        csv_content = build_csv_str(
            ALL_VALID_COLUMNS,
            [make_valid_row(101)],
        )
        files = {"file": ("sensibles.csv", csv_content, "text/csv")}
        r = client.post("/api/v1/datasets", files=files, headers=auth_headers)
        assert r.status_code == 201
        data = r.json()
        assert any("Age, Gender, MaritalStatus" in w for w in data["warnings"])

        emp = db_session.query(Employee).filter(Employee.employee_id == 101).first()
        assert emp is not None
        assert "Age" not in emp.data
        assert "Gender" not in emp.data
        assert "MaritalStatus" not in emp.data

    def test_celda_1e999_e_inf_rechazadas_400(self, client, auth_headers):
        """Celdas con 1e999 o inf devuelven 400 con 'debe ser un número entero' y nunca 500."""
        # 1e999 provoca OverflowError en float
        row_overflow = make_valid_row(101)
        idx_rate = ALL_VALID_COLUMNS.index("DailyRate")
        row_overflow[idx_rate] = "1e999"
        csv_overflow = build_csv_str(ALL_VALID_COLUMNS, [row_overflow])

        r1 = client.post(
            "/api/v1/datasets",
            files={"file": ("overflow.csv", csv_overflow, "text/csv")},
            headers=auth_headers,
        )
        assert r1.status_code == 400
        assert r1.status_code != 500
        assert any(e["column"] == "DailyRate" and "debe ser un número entero" in e["message"] for e in r1.json()["errors"])

        # inf
        row_inf = make_valid_row(102)
        row_inf[idx_rate] = "inf"
        csv_inf = build_csv_str(ALL_VALID_COLUMNS, [row_inf])

        r2 = client.post(
            "/api/v1/datasets",
            files={"file": ("inf.csv", csv_inf, "text/csv")},
            headers=auth_headers,
        )
        assert r2.status_code == 400
        assert r2.status_code != 500
        assert any(e["column"] == "DailyRate" and "debe ser un número entero" in e["message"] for e in r2.json()["errors"])

    def test_celda_200000_caracteres_400(self, client, auth_headers):
        """Celda de 200000 caracteres se rechaza con 400 y nunca 500."""
        row_large = make_valid_row(101)
        idx_role = ALL_VALID_COLUMNS.index("JobRole")
        row_large[idx_role] = "A" * 200000
        csv_large = build_csv_str(ALL_VALID_COLUMNS, [row_large])

        r = client.post(
            "/api/v1/datasets",
            files={"file": ("large_cell.csv", csv_large, "text/csv")},
            headers=auth_headers,
        )
        assert r.status_code == 400
        assert r.status_code != 500
        data = r.json()
        assert "errors" in data
        assert any("campo demasiado grande" in e["message"] or e["column"] == "JobRole" for e in data["errors"])

    def test_job_level_decimal_rechazado_400(self, client, auth_headers):
        """JobLevel 2.7 se rechaza con 400 y mensaje 'debe ser un número entero'."""
        row_decimal = make_valid_row(101)
        idx_jl = ALL_VALID_COLUMNS.index("JobLevel")
        row_decimal[idx_jl] = "2.7"
        csv_decimal = build_csv_str(ALL_VALID_COLUMNS, [row_decimal])

        r = client.post(
            "/api/v1/datasets",
            files={"file": ("decimal.csv", csv_decimal, "text/csv")},
            headers=auth_headers,
        )
        assert r.status_code == 400
        assert r.status_code != 500
        data = r.json()
        assert "errors" in data
        assert any(e["column"] == "JobLevel" and "debe ser un número entero" in e["message"] for e in data["errors"])

    def test_encabezado_duplicado_400(self, client, auth_headers):
        """Encabezado con columnas duplicadas se rechaza con 400 'Columna duplicada: X'."""
        dup_header = ALL_VALID_COLUMNS + ["Department"]
        row = make_valid_row(101) + ["Sales"]
        csv_dup = build_csv_str(dup_header, [row])

        r = client.post(
            "/api/v1/datasets",
            files={"file": ("dup_header.csv", csv_dup, "text/csv")},
            headers=auth_headers,
        )
        assert r.status_code == 400
        assert r.status_code != 500
        data = r.json()
        assert "errors" in data
        assert any(e["column"] == "Department" and "Columna duplicada: Department" in e["message"] for e in data["errors"])

    def test_csv_vacio_400(self, client, auth_headers):
        """CSV completamente vacío responde 400."""
        files = {"file": ("vacio.csv", "", "text/csv")}
        r = client.post("/api/v1/datasets", files=files, headers=auth_headers)
        assert r.status_code == 400
        assert "vacío" in r.json()["detail"].lower()

    def test_rollback_si_falla_a_mitad(self, client, auth_headers, db_session):
        """Si ocurre un error durante la inserción en base de datos, se hace rollback completo."""
        csv_content = build_csv_str(
            ALL_VALID_COLUMNS,
            [make_valid_row(101), make_valid_row(102)],
        )
        files = {"file": ("fallo.csv", csv_content, "text/csv")}

        with patch("sqlalchemy.orm.Session.commit", side_effect=Exception("Fallo en commit")):
            r = client.post("/api/v1/datasets", files=files, headers=auth_headers)
            assert r.status_code == 500

        # Verificar que ni el dataset ni los empleados quedaron guardados
        assert db_session.query(Dataset).count() == 0
        assert db_session.query(Employee).count() == 0


# ---------------------------------------------------------------------------
# Pruebas de consultas GET /datasets y GET /datasets/{id}/employees
# ---------------------------------------------------------------------------

class TestDatasetQueries:
    def test_get_datasets_lista(self, client, auth_headers):
        """GET /datasets devuelve lista de cargas ordenadas más recientes primero."""
        csv_1 = build_csv_str(ALL_VALID_COLUMNS, [make_valid_row(1)])
        csv_2 = build_csv_str(ALL_VALID_COLUMNS, [make_valid_row(2), make_valid_row(3)])

        client.post("/api/v1/datasets", files={"file": ("d1.csv", csv_1, "text/csv")}, headers=auth_headers)
        client.post("/api/v1/datasets", files={"file": ("d2.csv", csv_2, "text/csv")}, headers=auth_headers)

        r = client.get("/api/v1/datasets", headers=auth_headers)
        assert r.status_code == 200
        datasets = r.json()
        assert len(datasets) == 2
        # d2 debe aparecer antes que d1 (más reciente primero)
        assert datasets[0]["filename"] == "d2.csv"
        assert datasets[0]["rows"] == 2
        assert datasets[0]["predicted"] is False
        assert datasets[0]["at_risk_count"] is None
        assert datasets[1]["filename"] == "d1.csv"
        assert datasets[1]["rows"] == 1
        assert datasets[1]["predicted"] is False
        assert datasets[1]["at_risk_count"] is None

    def test_get_datasets_incluye_estado_evaluada_y_conteo_riesgo(self, client, auth_headers, db_session):
        """GET /datasets reporta predicted=True y at_risk_count cuando existen predicciones."""
        csv_1 = build_csv_str(ALL_VALID_COLUMNS, [make_valid_row(101), make_valid_row(102)])
        post_resp = client.post(
            "/api/v1/datasets",
            files={"file": ("evaluada.csv", csv_1, "text/csv")},
            headers=auth_headers,
        )
        assert post_resp.status_code == 201
        ds_id = post_resp.json()["id"]

        emps = db_session.query(Employee).filter(Employee.dataset_id == ds_id).all()
        db_session.add_all(
            [
                Prediction(
                    employee_pk=emps[0].id,
                    dataset_id=ds_id,
                    probability=0.52,
                    at_risk=True,
                    threshold=0.19,
                    model_version="1",
                ),
                Prediction(
                    employee_pk=emps[1].id,
                    dataset_id=ds_id,
                    probability=0.07,
                    at_risk=False,
                    threshold=0.19,
                    model_version="1",
                ),
            ]
        )
        db_session.commit()

        r = client.get("/api/v1/datasets", headers=auth_headers)
        assert r.status_code == 200
        item = r.json()[0]
        assert item["id"] == ds_id
        assert item["predicted"] is True
        assert item["at_risk_count"] == 1

    def test_get_dataset_employees(self, client, auth_headers):
        """GET /datasets/{id}/employees devuelve los empleados de esa carga."""
        csv_content = build_csv_str(
            ALL_VALID_COLUMNS,
            [make_valid_row(1052), make_valid_row(1053)],
        )
        post_resp = client.post(
            "/api/v1/datasets",
            files={"file": ("empleados.csv", csv_content, "text/csv")},
            headers=auth_headers,
        )
        assert post_resp.status_code == 201
        dataset_id = post_resp.json()["id"]

        r = client.get(f"/api/v1/datasets/{dataset_id}/employees", headers=auth_headers)
        assert r.status_code == 200
        employees = r.json()
        assert len(employees) == 2
        assert employees[0]["employee_id"] == 1052
        assert employees[0]["job_role"] == "Sales Executive"
        assert employees[0]["department"] == "Sales"
        assert employees[1]["employee_id"] == 1053

    def test_get_dataset_inexistente_404(self, client, auth_headers):
        """GET /datasets/99999/employees devuelve 404."""
        r = client.get("/api/v1/datasets/99999/employees", headers=auth_headers)
        assert r.status_code == 404
        assert "no encontrado" in r.json()["detail"].lower()


class TestDeleteDataset:
    def test_delete_dataset_cascada_completa(self, client, auth_headers, db_session):
        """DELETE /datasets/{id} elimina dataset, empleados, predicciones y planes sin afectar otras cargas."""
        csv_1 = build_csv_str(ALL_VALID_COLUMNS, [make_valid_row(101), make_valid_row(102)])
        csv_2 = build_csv_str(ALL_VALID_COLUMNS, [make_valid_row(201)])

        r1 = client.post("/api/v1/datasets", files={"file": ("borrar.csv", csv_1, "text/csv")}, headers=auth_headers)
        r2 = client.post("/api/v1/datasets", files={"file": ("conservar.csv", csv_2, "text/csv")}, headers=auth_headers)
        assert r1.status_code == 201 and r2.status_code == 201
        ds1_id = r1.json()["id"]
        ds2_id = r2.json()["id"]

        emp1 = db_session.query(Employee).filter(Employee.dataset_id == ds1_id).first()
        user = db_session.query(User).first()
        db_session.add(
            Prediction(
                employee_pk=emp1.id,
                dataset_id=ds1_id,
                probability=0.55,
                at_risk=True,
                threshold=0.19,
                model_version="1",
            )
        )
        db_session.add(
            Recommendation(
                employee_pk=emp1.id,
                dataset_id=ds1_id,
                created_by=user.id,
                plan={"resumen": "Plan de prueba", "nivel_riesgo": "alto", "acciones": [], "advertencias": []},
                raw_response="{}",
                input_snapshot={},
                prompt_version="plan_retencion_v1",
                llm_model="fake-llm",
            )
        )
        db_session.commit()

        resp = client.delete(f"/api/v1/datasets/{ds1_id}", headers=auth_headers)
        assert resp.status_code == 204
        assert resp.content == b""

        db_session.expire_all()
        assert db_session.get(Dataset, ds1_id) is None
        assert db_session.query(Employee).filter(Employee.dataset_id == ds1_id).count() == 0
        assert db_session.query(Prediction).filter(Prediction.dataset_id == ds1_id).count() == 0
        assert db_session.query(Recommendation).filter(Recommendation.dataset_id == ds1_id).count() == 0

        # La segunda carga permanece intacta
        assert db_session.get(Dataset, ds2_id) is not None
        assert db_session.query(Employee).filter(Employee.dataset_id == ds2_id).count() == 1

    def test_delete_dataset_inexistente_404(self, client, auth_headers):
        """DELETE /datasets/99999 devuelve 404."""
        r = client.delete("/api/v1/datasets/99999", headers=auth_headers)
        assert r.status_code == 404
        assert "no encontrado" in r.json()["detail"].lower()

    def test_delete_dataset_sin_sesion_401_y_rol_invalido_403(self, client, db_session):
        """DELETE /datasets/{id} rechaza peticiones sin token (401) o con rol no permitido (403)."""
        r_401 = client.delete("/api/v1/datasets/1")
        assert r_401.status_code == 401

        other = User(
            email="invitado@example.test",
            name="Invitado",
            hashed_password=hash_password("ClaveSegura123!"),
            role="otro",
            active=True,
        )
        db_session.add(other)
        db_session.commit()
        other_headers = {"Authorization": f"Bearer {create_access_token({'sub': str(other.id)})}"}

        r_403 = client.delete("/api/v1/datasets/1", headers=other_headers)
        assert r_403.status_code == 403
