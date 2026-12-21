"""
Pruebas para HU13 y HU15: Predicción de riesgo, explicación SHAP e información del modelo.
Prefijos: /api/v1/datasets/{id}/predict, /api/v1/datasets/{id}/employees,
          /api/v1/employees/{id}/risk, /api/v1/model/info
"""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.app.core.config import settings
from backend.app.core.security import hash_password
from backend.app.db import Base, get_db
from backend.app.main import app
from backend.app.models import Dataset, Employee, Prediction, User
from backend.app.predictor_dep import get_predictor, reset_predictor_cache
from backend.tests.test_datasets import (
    ALL_VALID_COLUMNS,
    build_csv_str,
    make_valid_row,
)
from retencion.data import prepare as P
from retencion.models import train
from retencion.service import Predictor, SchemaError
from retencion.service.bundle import build_bundle
from tests.conftest import make_synthetic_hr

_TEST_DB_URL = "sqlite:///file::memory:?cache=shared&uri=true"


# ---------------------------------------------------------------------------
# Fixture de bundle y predictor de juguete (mismo enfoque que tests/test_service.py)
# ---------------------------------------------------------------------------

@pytest.fixture(scope="module")
def toy_predictor(tmp_path_factory):
    base = tmp_path_factory.mktemp("toy_svc")
    pre_dir = base / "models" / "preprocessor" / "sin_sensibles"
    raw_df = make_synthetic_hr(seed=42)
    raw_csv = base / "raw.csv"
    raw_df.to_csv(raw_csv, index=False)
    P.run(raw_csv, base / "data" / "processed" / "sin_sensibles", pre_dir, exclude=P.SENSITIVE_COLS)
    d = train.load_variant("sin_sensibles", base)
    model = train.build_models(42, 2, ["logreg"])[0]["logreg"]().fit(d["X_bal"], d["y_bal"])
    manifest = {
        "modelo": "logreg",
        "variante": "sin_sensibles",
        "version": "1.0-test",
        "umbral": 0.30,
        "columnas": d["meta"]["columnas"],
        "variables_salida": d["meta"]["variables_salida"],
        "trained_at": "2026-11-20T12:00:00Z",
    }
    out = build_bundle(base / "bundle", model, pre_dir / "preprocessor.joblib", d["X_tr"].sample(30, random_state=1), manifest)
    return Predictor.load(out)


# ---------------------------------------------------------------------------
# Fixtures de base de datos, cliente y usuario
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
def client(db_engine, toy_predictor):
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=db_engine)

    def override_get_db():
        session = TestingSession()
        try:
            yield session
        finally:
            session.close()

    def override_get_predictor():
        return toy_predictor

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_predictor] = override_get_predictor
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


@pytest.fixture
def dataset_con_empleados(client, auth_headers) -> int:
    """Carga un dataset con 4 empleados variados para pruebas de predicción."""
    rows = [
        make_valid_row(101, overtime="Yes"),
        make_valid_row(102, overtime="No"),
        make_valid_row(103, overtime="Yes"),
        make_valid_row(104, overtime="No"),
    ]
    csv_content = build_csv_str(ALL_VALID_COLUMNS, rows)
    files = {"file": ("empleados.csv", csv_content, "text/csv")}
    r = client.post("/api/v1/datasets", files=files, headers=auth_headers)
    assert r.status_code == 201
    return r.json()["id"]


# ---------------------------------------------------------------------------
# 1. Carga del modelo y dependencia get_predictor() (503 si no disponible)
# ---------------------------------------------------------------------------

class TestPredictorDep:
    def test_503_cuando_no_hay_modelo(self, client, auth_headers, monkeypatch, tmp_path):
        """Si la carpeta no existe o el bundle es inválido, responde 503 con detail en español."""
        # Remover override de test para usar la lógica real de get_predictor
        app.dependency_overrides.pop(get_predictor, None)
        reset_predictor_cache()

        # Apuntar a un directorio inexistente
        monkeypatch.setattr(settings, "MODEL_BUNDLE_PATH", str(tmp_path / "carpeta_inexistente"))

        r = client.get("/api/v1/model/info", headers=auth_headers)
        assert r.status_code == 503
        data = r.json()
        assert data["detail"] == "Modelo no disponible"
        # Sin rutas en la respuesta
        assert "carpeta_inexistente" not in str(data)

        reset_predictor_cache()


# ---------------------------------------------------------------------------
# 2. POST /datasets/{id}/predict
# ---------------------------------------------------------------------------

class TestDatasetPredict:
    def test_predict_sin_token_401(self, client, dataset_con_empleados):
        r = client.post(f"/api/v1/datasets/{dataset_con_empleados}/predict")
        assert r.status_code == 401

    def test_predict_dataset_inexistente_404(self, client, auth_headers):
        r = client.post("/api/v1/datasets/99999/predict", headers=auth_headers)
        assert r.status_code == 404
        assert r.json()["detail"] == "Dataset no encontrado."

    def test_predict_feliz_y_datos_guardados(self, client, auth_headers, dataset_con_empleados, db_session):
        r = client.post(f"/api/v1/datasets/{dataset_con_empleados}/predict", headers=auth_headers)
        assert r.status_code == 200
        data = r.json()
        assert data["dataset_id"] == dataset_con_empleados
        assert data["employees"] == 4
        assert isinstance(data["at_risk"], int)
        assert 0 <= data["at_risk"] <= 4
        assert data["model_version"] == "1.0-test"
        assert data["threshold"] == 0.30

        # Verificar que se persistieron las predicciones en base de datos
        preds = db_session.query(Prediction).filter(Prediction.dataset_id == dataset_con_empleados).all()
        assert len(preds) == 4
        for p in preds:
            assert isinstance(p.probability, float)
            assert 0.0 <= p.probability <= 1.0
            assert p.at_risk == (p.probability >= 0.30)
            assert p.model_version == "1.0-test"
            assert p.threshold == 0.30

    def test_repredict_idempotente(self, client, auth_headers, dataset_con_empleados, db_session):
        # Primera ejecución
        r1 = client.post(f"/api/v1/datasets/{dataset_con_empleados}/predict", headers=auth_headers)
        assert r1.status_code == 200
        conteo1 = db_session.query(Prediction).filter(Prediction.dataset_id == dataset_con_empleados).count()
        assert conteo1 == 4

        # Segunda ejecución (debe reemplazar, no duplicar)
        r2 = client.post(f"/api/v1/datasets/{dataset_con_empleados}/predict", headers=auth_headers)
        assert r2.status_code == 200
        conteo2 = db_session.query(Prediction).filter(Prediction.dataset_id == dataset_con_empleados).count()
        assert conteo2 == 4
        assert r1.json() == r2.json()

    def test_predict_schema_error_422(self, client, auth_headers, dataset_con_empleados, db_session):
        """Si los empleados guardados carecen de una columna necesaria, se genera SchemaError -> 422."""
        # Modificar Employee.data para borrar una columna requerida por el modelo
        emps = db_session.query(Employee).filter(Employee.dataset_id == dataset_con_empleados).all()
        for emp in emps:
            d = dict(emp.data)
            d.pop("OverTime", None)
            emp.data = d
        db_session.commit()

        r = client.post(f"/api/v1/datasets/{dataset_con_empleados}/predict", headers=auth_headers)
        assert r.status_code == 422
        assert "OverTime" in r.json()["detail"] or "esquema" in r.json()["detail"].lower()

    def test_predict_inconsistencia_fila_faltante_500_sin_guardar(
        self, client, auth_headers, dataset_con_empleados, db_session, toy_predictor
    ):
        """Si el Predictor devuelve una fila de menos, responde 500 y no guarda nada."""
        class IncompletePredictor:
            version = toy_predictor.version
            threshold = toy_predictor.threshold

            def predict(self, df):
                res = toy_predictor.predict(df)
                return res.iloc[:-1]

        app.dependency_overrides[get_predictor] = lambda: IncompletePredictor()
        try:
            r = client.post(f"/api/v1/datasets/{dataset_con_empleados}/predict", headers=auth_headers)
            assert r.status_code == 500
            assert r.json()["detail"] == "Inconsistencia al calcular las predicciones."

            count = db_session.query(Prediction).filter(Prediction.dataset_id == dataset_con_empleados).count()
            assert count == 0
        finally:
            app.dependency_overrides[get_predictor] = lambda: toy_predictor

    def test_predict_inconsistencia_employee_id_duplicado_500_sin_guardar(
        self, client, auth_headers, dataset_con_empleados, db_session, toy_predictor
    ):
        """Si el Predictor devuelve un employee_id repetido, responde 500 y no guarda nada."""
        class DuplicateIdPredictor:
            version = toy_predictor.version
            threshold = toy_predictor.threshold

            def predict(self, df):
                res = toy_predictor.predict(df).copy()
                if len(res) > 1:
                    res.iloc[1, res.columns.get_loc("employee_id")] = res.iloc[0]["employee_id"]
                return res

        app.dependency_overrides[get_predictor] = lambda: DuplicateIdPredictor()
        try:
            r = client.post(f"/api/v1/datasets/{dataset_con_empleados}/predict", headers=auth_headers)
            assert r.status_code == 500
            assert r.json()["detail"] == "Inconsistencia al calcular las predicciones."

            count = db_session.query(Prediction).filter(Prediction.dataset_id == dataset_con_empleados).count()
            assert count == 0
        finally:
            app.dependency_overrides[get_predictor] = lambda: toy_predictor


# ---------------------------------------------------------------------------
# 3. GET /datasets/{id}/employees con probability, at_risk, risk y sort
# ---------------------------------------------------------------------------

class TestDatasetEmployeesExtended:
    def test_lista_antes_y_despues_de_predecir(self, client, auth_headers, dataset_con_empleados):
        # Antes de predecir: probability y at_risk son null
        r_pre = client.get(f"/api/v1/datasets/{dataset_con_empleados}/employees", headers=auth_headers)
        assert r_pre.status_code == 200
        items_pre = r_pre.json()
        assert len(items_pre) == 4
        for item in items_pre:
            assert "employee_id" in item
            assert "job_role" in item
            assert "department" in item
            assert item["probability"] is None
            assert item["at_risk"] is None

        # Predecir
        client.post(f"/api/v1/datasets/{dataset_con_empleados}/predict", headers=auth_headers)

        # Después de predecir: tienen valores
        r_post = client.get(f"/api/v1/datasets/{dataset_con_empleados}/employees", headers=auth_headers)
        assert r_post.status_code == 200
        items_post = r_post.json()
        assert len(items_post) == 4
        for item in items_post:
            assert isinstance(item["probability"], float)
            assert isinstance(item["at_risk"], bool)
            assert "job_role" in item
            assert "department" in item

    def test_filtros_risk_alto_y_bajo(self, client, auth_headers, dataset_con_empleados):
        client.post(f"/api/v1/datasets/{dataset_con_empleados}/predict", headers=auth_headers)

        # Filtro risk=alto
        r_alto = client.get(f"/api/v1/datasets/{dataset_con_empleados}/employees?risk=alto", headers=auth_headers)
        assert r_alto.status_code == 200
        for item in r_alto.json():
            assert item["at_risk"] is True

        # Filtro risk=bajo
        r_bajo = client.get(f"/api/v1/datasets/{dataset_con_empleados}/employees?risk=bajo", headers=auth_headers)
        assert r_bajo.status_code == 200
        for item in r_bajo.json():
            assert item["at_risk"] is False

    def test_sort_ascendente_y_descendente(self, client, auth_headers, dataset_con_empleados):
        client.post(f"/api/v1/datasets/{dataset_con_empleados}/predict", headers=auth_headers)

        # sort=probability (ascendente)
        r_asc = client.get(f"/api/v1/datasets/{dataset_con_empleados}/employees?sort=probability", headers=auth_headers)
        assert r_asc.status_code == 200
        probs_asc = [x["probability"] for x in r_asc.json()]
        assert probs_asc == sorted(probs_asc)

        # sort=-probability (descendente)
        r_desc = client.get(f"/api/v1/datasets/{dataset_con_empleados}/employees?sort=-probability", headers=auth_headers)
        assert r_desc.status_code == 200
        probs_desc = [x["probability"] for x in r_desc.json()]
        assert probs_desc == sorted(probs_desc, reverse=True)

    def test_parametros_invalidos_422(self, client, auth_headers, dataset_con_empleados):
        r_risk = client.get(f"/api/v1/datasets/{dataset_con_empleados}/employees?risk=medio", headers=auth_headers)
        assert r_risk.status_code == 422

        r_sort = client.get(f"/api/v1/datasets/{dataset_con_empleados}/employees?sort=nombre", headers=auth_headers)
        assert r_sort.status_code == 422

    def test_lista_dataset_inexistente_404(self, client, auth_headers):
        r = client.get("/api/v1/datasets/99999/employees", headers=auth_headers)
        assert r.status_code == 404
        assert r.json()["detail"] == "Dataset no encontrado."

    def test_consultas_sql_constantes_con_50_empleados(
        self, client, auth_headers, db_engine
    ):
        """
        Verifica que probability y at_risk se obtengan con UN solo outerjoin a Prediction
        y que el número de consultas SQL no crezca con el número de filas (sin N+1).
        """
        from sqlalchemy import event

        # Cargar dataset con 50 empleados
        rows_50 = [make_valid_row(300 + i) for i in range(50)]
        csv_str_50 = build_csv_str(ALL_VALID_COLUMNS, rows_50)
        up_50 = client.post(
            "/api/v1/datasets",
            files={"file": ("emp_50.csv", csv_str_50, "text/csv")},
            headers=auth_headers,
        )
        assert up_50.status_code == 201
        ds_50_id = up_50.json()["id"]

        # Predecir sobre ds_50
        client.post(f"/api/v1/datasets/{ds_50_id}/predict", headers=auth_headers)

        queries = []

        def query_listener(conn, cursor, statement, parameters, context, executemany):
            queries.append(statement)

        event.listen(db_engine, "before_cursor_execute", query_listener)
        try:
            r = client.get(f"/api/v1/datasets/{ds_50_id}/employees", headers=auth_headers)
            assert r.status_code == 200
            assert len(r.json()) == 50
            # Debe haber a lo sumo 4 consultas constantes (auth user, dataset check,
            # outerjoin employees+predictions y lectura de system_settings) — nunca N+1
            assert len(queries) <= 4
        finally:
            event.remove(db_engine, "before_cursor_execute", query_listener)


# ---------------------------------------------------------------------------
# 4. GET /employees/{employee_id}/risk?dataset_id=...
# ---------------------------------------------------------------------------

class TestEmployeeRiskDetail:
    def test_risk_sin_token_401(self, client, dataset_con_empleados):
        r = client.get(f"/api/v1/employees/101/risk?dataset_id={dataset_con_empleados}")
        assert r.status_code == 401

    def test_risk_parametro_dataset_id_requerido(self, client, auth_headers):
        r = client.get("/api/v1/employees/101/risk", headers=auth_headers)
        assert r.status_code == 422

    def test_risk_empleado_o_dataset_inexistente_404(self, client, auth_headers, dataset_con_empleados):
        # Dataset inexistente
        r1 = client.get("/api/v1/employees/101/risk?dataset_id=99999", headers=auth_headers)
        assert r1.status_code == 404

        # Empleado inexistente en el dataset
        r2 = client.get(f"/api/v1/employees/99999/risk?dataset_id={dataset_con_empleados}", headers=auth_headers)
        assert r2.status_code == 404
        assert "no encontrado" in r2.json()["detail"].lower()

    def test_risk_detalle_formato_exacto_y_sin_variables_sensibles(self, client, auth_headers, dataset_con_empleados):
        r = client.get(f"/api/v1/employees/101/risk?dataset_id={dataset_con_empleados}", headers=auth_headers)
        assert r.status_code == 200
        data = r.json()

        # Contrato exacto docs/api.md §3
        assert data["employee_id"] == 101
        assert data["dataset_id"] == dataset_con_empleados
        assert data["department"] == "Sales"
        assert data["job_role"] == "Sales Executive"
        assert isinstance(data["probability"], float)
        assert isinstance(data["threshold"], float)
        assert isinstance(data["at_risk"], bool)
        assert data["model_version"] == "1.0-test"

        factors = data["factors"]
        assert len(factors) == 5
        for f in factors:
            assert "factor" in f and isinstance(f["factor"], str)
            assert "variable" in f and isinstance(f["variable"], str)
            assert "valor" in f
            assert "impacto" in f and isinstance(f["impacto"], float)
            assert "direccion" in f and isinstance(f["direccion"], str)
            assert "actionable" in f and isinstance(f["actionable"], bool)

            # Regla de seguridad: NUNCA Age, Gender ni MaritalStatus
            assert f["variable"] not in {"Age", "Gender", "MaritalStatus"}
            assert f["factor"] not in {"Edad", "Género", "Estado civil"}

    def test_risk_misma_entrada_mismo_resultado_y_coincide_con_recommendation(
        self, client, auth_headers, dataset_con_empleados, db_session, toy_predictor
    ):
        """
        Verifica determinismo SHAP:
        1) Dos llamadas seguidas a GET /employees/{id}/risk devuelven exactamente los mismos factores.
        2) POST /employees/{id}/recommendation recibe exactamente los mismos factores SHAP que GET /risk.
        """
        import json
        from backend.app.llm_dep import get_llm_client
        from backend.app.models import Recommendation
        from retencion.llm.client import FakeLLM

        # Elegir un empleado en riesgo con al menos un factor accionable
        r_pred = client.post(
            f"/api/v1/datasets/{dataset_con_empleados}/predict",
            headers=auth_headers,
        )
        assert r_pred.status_code == 200

        # Ajustar umbral temporalmente si hiciera falta garantizar at_risk=True en datos sintéticos
        emp_id = 101
        r1 = client.get(
            f"/api/v1/employees/{emp_id}/risk?dataset_id={dataset_con_empleados}",
            headers=auth_headers,
        )
        r2 = client.get(
            f"/api/v1/employees/{emp_id}/risk?dataset_id={dataset_con_empleados}",
            headers=auth_headers,
        )
        assert r1.status_code == 200 and r2.status_code == 200
        d1, d2 = r1.json(), r2.json()
        assert d1 == d2

        accionable = next((f for f in d1["factors"] if f["actionable"]), None)
        assert accionable is not None, "Se esperaba al menos un factor accionable en el top-5"

        plan_json = json.dumps(
            {
                "resumen": "El colaborador presenta factores de riesgo prioritarios a atender.",
                "acciones": [
                    {
                        "factor": accionable["variable"],
                        "accion": "Revisar este factor con el líder directo y acordar ajustes.",
                        "prioridad": "alta",
                        "plazo": "30 dias",
                        "justificacion": "Es uno de los factores principales detectados en el análisis.",
                    }
                ],
            },
            ensure_ascii=False,
        )

        orig_threshold = toy_predictor.threshold
        toy_predictor.threshold = 0.0
        app.dependency_overrides[get_llm_client] = lambda: FakeLLM([plan_json])
        try:
            r_rec = client.post(
                f"/api/v1/employees/{emp_id}/recommendation?dataset_id={dataset_con_empleados}",
                headers=auth_headers,
            )
            assert r_rec.status_code == 201
            rec_id = r_rec.json()["id"]
        finally:
            toy_predictor.threshold = orig_threshold
            app.dependency_overrides.pop(get_llm_client, None)

        rec = db_session.get(Recommendation, rec_id)
        assert rec is not None
        snapshot_factors = rec.input_snapshot["factores"]
        expected_factors = [
            {
                "variable": f["variable"],
                "nombre": f["factor"],
                "valor_actual": f["valor"],
                "efecto": f["direccion"],
                "impacto_puntos": round(f["impacto"] * 100, 1),
                "accionable": f["actionable"],
            }
            for f in d1["factors"]
        ]
        assert snapshot_factors == expected_factors


# ---------------------------------------------------------------------------
# 5. GET /model/info
# ---------------------------------------------------------------------------

class TestModelInfo:
    def test_model_info_sin_token_401(self, client):
        r = client.get("/api/v1/model/info")
        assert r.status_code == 401

    def test_model_info_exitoso(self, client, auth_headers):
        r = client.get("/api/v1/model/info", headers=auth_headers)
        assert r.status_code == 200
        data = r.json()
        assert data["version"] == "1.0-test"
        assert data["threshold"] == 0.30
        assert data["variant"] == "sin_sensibles"
        assert data["trained_at"] == "2026-11-20T12:00:00Z"

    def test_model_info_con_campos_faltantes_devuelve_null(self, client, auth_headers, toy_predictor):
        # Crear un predictor simulado cuyo manifest carezca de variant y trained_at
        class MockPredictor:
            version = "3"
            threshold = 0.45
            manifest = {"version": "3", "umbral": 0.45}

        app.dependency_overrides[get_predictor] = lambda: MockPredictor()
        r = client.get("/api/v1/model/info", headers=auth_headers)
        assert r.status_code == 200
        data = r.json()
        assert data["version"] == "3"
        assert data["threshold"] == 0.45
        assert data["variant"] is None
        assert data["trained_at"] is None
        app.dependency_overrides[get_predictor] = lambda: toy_predictor


# ---------------------------------------------------------------------------
# 6. Prueba de integración: Carga CSV vía POST /datasets -> POST predict
# ---------------------------------------------------------------------------

class TestIntegracionCargaYPrediccion:
    def test_flujo_completo_carga_predict_lista_y_detalle(self, client, auth_headers):
        """
        Carga un CSV completo válido con POST /datasets, ejecuta predict y verifica
        que el Predictor acepta las columnas guardadas en Employee.data sin errores.
        """
        rows = [
            make_valid_row(201, overtime="Yes"),
            make_valid_row(202, overtime="No"),
            make_valid_row(203, overtime="Yes"),
        ]
        csv_str = build_csv_str(ALL_VALID_COLUMNS, rows)
        upload_resp = client.post(
            "/api/v1/datasets",
            files={"file": ("dataset_integracion.csv", csv_str, "text/csv")},
            headers=auth_headers,
        )
        assert upload_resp.status_code == 201
        dataset_id = upload_resp.json()["id"]

        # Ejecutar predicción sobre el dataset recién subido
        pred_resp = client.post(f"/api/v1/datasets/{dataset_id}/predict", headers=auth_headers)
        assert pred_resp.status_code == 200
        pred_data = pred_resp.json()
        assert pred_data["dataset_id"] == dataset_id
        assert pred_data["employees"] == 3

        # Consultar lista de empleados
        emp_resp = client.get(f"/api/v1/datasets/{dataset_id}/employees", headers=auth_headers)
        assert emp_resp.status_code == 200
        emp_list = emp_resp.json()
        assert len(emp_list) == 3
        emp_ids = {e["employee_id"] for e in emp_list}
        assert emp_ids == {201, 202, 203}
        assert all(e["probability"] is not None for e in emp_list)

        # Consultar detalle de riesgo para el empleado 201
        risk_resp = client.get(f"/api/v1/employees/201/risk?dataset_id={dataset_id}", headers=auth_headers)
        assert risk_resp.status_code == 200
        risk_data = risk_resp.json()
        assert risk_data["employee_id"] == 201
        assert risk_data["dataset_id"] == dataset_id
        assert len(risk_data["factors"]) == 5
