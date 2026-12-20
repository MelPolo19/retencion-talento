"""Pruebas de la API de recomendaciones con predicción y LLM de juguete."""
from __future__ import annotations

import json
import logging
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.core.config import settings
from backend.app.core.security import create_access_token
from backend.app.db import Base, get_db
from backend.app.llm_dep import get_llm_client
from backend.app.main import app
from backend.app.models import Dataset, Employee, Recommendation, User
from backend.app.predictor_dep import get_predictor
from retencion.llm.client import FakeLLM
from retencion.llm.schema import DISCLAIMER, SENSITIVE_VARS

PLAN = {
    "resumen": "El riesgo estimado se asocia principalmente con las horas extra.",
    "nivel_riesgo": "bajo",
    "acciones": [{
        "factor": "OverTime",
        "accion": "Revisar la carga de trabajo y reducir las horas extra.",
        "prioridad": "Alta",
        "plazo": "30 días",
        "justificacion": "Las horas extra son el factor que más aumenta el riesgo.",
    }],
    "advertencias": [],
}
RAW_PLAN = json.dumps(PLAN, ensure_ascii=False)
POST = "/api/v1/employees/101/recommendation"
HISTORY = "/api/v1/employees/101/recommendations"
PLAN_ERROR = {"detail": "No se pudo generar un plan válido"}
PUBLIC_KEYS = set(PLAN) | {
    "id", "employee_id", "dataset_id", "status", "comment", "prompt_version",
    "llm_model", "created_at",
}


class ToyPredictor:
    probability = 0.41
    threshold = 0.30
    variable = "OverTime"

    def risk_detail(self, row):
        assert row["EmployeeNumber"].item() == 101
        assert not set(row.columns) & SENSITIVE_VARS
        return {
            "probability": self.probability,
            "threshold": self.threshold,
            "factors": [
                {
                    "factor": "Factor principal", "variable": self.variable,
                    "valor": "Yes", "impacto": 0.14, "direccion": "aumenta el riesgo",
                },
                *({"variable": name, "valor": "dato privado"} for name in sorted(SENSITIVE_VARS)),
            ],
        }


class TestRecommendationClient(TestClient):
    __test__ = False

    def request(self, *args, **kwargs):
        response = super().request(*args, **kwargs)
        assert all(name not in response.text for name in SENSITIVE_VARS)
        return response


@pytest.fixture
def api(monkeypatch):
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine)
    with sessions() as db:
        rrhh = User(email="rrhh@example.test", name="RRHH", hashed_password="sin-uso", role="rrhh")
        admin = User(email="admin@example.test", name="Admin", hashed_password="sin-uso", role="admin")
        other = User(email="otro@example.test", name="Otro", hashed_password="sin-uso", role="otro")
        db.add_all([rrhh, admin, other])
        db.flush()
        rrhh_id = rrhh.id
        headers = {
            user.role: {"Authorization": f"Bearer {create_access_token({'sub': str(user.id)})}"}
            for user in (rrhh, admin, other)
        }
        datasets = [
            Dataset(filename=f"carga{i}.csv", rows=1, uploaded_by=rrhh_id)
            for i in (1, 2)
        ]
        db.add_all(datasets)
        db.flush()
        dataset_id, other_dataset_id = (dataset.id for dataset in datasets)
        employees = [
            Employee(
                dataset_id=dataset.id, employee_id=101, job_role="Ventas", department="Ventas",
                data={"EmployeeNumber": 101, "OverTime": "Yes", **dict.fromkeys(SENSITIVE_VARS, "privado")},
            )
            for dataset in datasets
        ]
        db.add_all(employees)
        db.flush()
        employee_pk = employees[0].id
        db.commit()

    state = SimpleNamespace(
        db=sessions, predictor=ToyPredictor(), llm=FakeLLM([RAW_PLAN] * 3),
        dataset_id=dataset_id, other_dataset_id=other_dataset_id,
        employee_pk=employee_pk, user_id=rrhh_id, headers=headers, request_db=None,
    )

    def get_test_db():
        with sessions() as db:
            state.request_db = db
            yield db

    monkeypatch.setattr(app, "dependency_overrides", {
        get_db: get_test_db,
        get_predictor: lambda: state.predictor,
        get_llm_client: lambda: state.llm,
    })
    # Las tablas de prueba ya existen. El cliente no ejecuta el lifespan de la app.
    state.client = TestRecommendationClient(app)
    try:
        yield state
    finally:
        state.client.close()
        engine.dispose()


def create(api, role="rrhh"):
    return api.client.post(POST, params={"dataset_id": api.dataset_id}, headers=api.headers[role])


def assert_no_rows(api):
    with api.db() as db:
        assert db.scalars(select(Recommendation)).all() == []


def test_create_validated_plan_and_trace(api, monkeypatch, caplog):
    complete = api.llm.complete

    def complete_without_transaction(prompt):
        assert not api.request_db.in_transaction()
        assert all(name not in prompt for name in SENSITIVE_VARS)
        return complete(prompt)

    monkeypatch.setattr(api.llm, "complete", complete_without_transaction)
    with caplog.at_level(logging.INFO, logger="backend.app.routers.recommendations"):
        response = create(api)
    assert response.status_code == 201
    plan = response.json()
    assert (
        f"Recomendación creada: recommendation_id={plan['id']}, "
        f"dataset_id={api.dataset_id}, user_id={api.user_id}"
    ) in caplog.messages
    assert set(plan) == PUBLIC_KEYS
    assert plan["employee_id"] == 101 and plan["dataset_id"] == api.dataset_id
    assert plan["nivel_riesgo"] == "alto"
    assert plan["acciones"][0]["prioridad"] == "alta"
    assert plan["acciones"][0]["plazo"] == "30 dias"
    assert DISCLAIMER in plan["advertencias"]
    assert plan["status"] == "pendiente" and plan["comment"] is None
    assert plan["created_at"].endswith("Z")

    with api.db() as db:
        rec = db.get(Recommendation, plan["id"])
        assert rec.employee_pk == api.employee_pk
        assert rec.created_by == api.user_id
        assert rec.plan == {key: plan[key] for key in PLAN}
        assert rec.raw_response == RAW_PLAN
        assert rec.prompt_version == plan["prompt_version"] == "plan_retencion_v1"
        assert rec.llm_model == plan["llm_model"] == "fake-llm"
        snapshot = rec.input_snapshot
        assert snapshot["probabilidad_renuncia_pct"] == 41
        assert [factor["variable"] for factor in snapshot["factores"]] == ["OverTime"]
        assert json.dumps(snapshot, ensure_ascii=False, indent=2) in api.llm.prompts[0]


@pytest.mark.parametrize(
    ("attribute", "value", "status_code", "detail"),
    [
        ("probability", 0.10, 409, "El empleado no supera el umbral de riesgo"),
        ("variable", "YearsAtCompany", 422, "Sin factores sobre los que se pueda actuar"),
    ],
)
def test_no_eligible_plan(api, attribute, value, status_code, detail):
    setattr(api.predictor, attribute, value)
    response = create(api)
    assert response.status_code == status_code
    assert response.json() == {"detail": detail}
    assert api.llm.prompts == []
    assert_no_rows(api)


@pytest.mark.parametrize(
    "invalid",
    [
        "JSON inválido",
        json.dumps({**PLAN, "resumen": "El texto menciona Gender como un factor de riesgo."}),
    ],
)
def test_invalid_llm_output_leaves_no_rows(api, invalid):
    api.llm = FakeLLM([invalid, invalid])
    response = create(api)
    assert response.status_code == 502
    assert response.json() == PLAN_ERROR
    assert_no_rows(api)


def test_retry_saves_only_accepted_response(api):
    api.llm = FakeLLM(["JSON inválido", RAW_PLAN])
    response = create(api)
    assert response.status_code == 201
    assert len(api.llm.prompts) == 2
    with api.db() as db:
        assert db.scalars(select(Recommendation.raw_response)).all() == [RAW_PLAN]


def test_llm_exception_is_private(api, caplog):
    employee_data = "EmployeeNumber=101, salario confidencial"
    provider_detail = "detalle interno del proveedor"

    class FailingLLM(FakeLLM):
        def complete(self, prompt):
            raise TimeoutError(f"{provider_detail}: {employee_data}, {PLAN['resumen']}, {prompt}")

    api.llm = FailingLLM([])
    with caplog.at_level(logging.WARNING, logger="backend.app.routers.recommendations"):
        response = create(api)
    assert response.status_code == 502
    assert response.json() == PLAN_ERROR
    assert (
        f"Fallo al generar recomendación: dataset_id={api.dataset_id}, user_id={api.user_id}, "
        f"exception_type=PlanGenerationError: {PLAN_ERROR['detail']}"
    ) in caplog.messages
    for private_data in (provider_detail, employee_data, PLAN["resumen"], "OverTime", "0.41"):
        assert private_data not in caplog.text
    assert_no_rows(api)


def test_no_api_key(api, monkeypatch):
    monkeypatch.delitem(app.dependency_overrides, get_llm_client)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "")
    response = create(api)
    assert response.status_code == 503
    assert response.json() == {"detail": "Servicio de IA no disponible"}
    assert_no_rows(api)


@pytest.mark.parametrize("method,path", [("POST", POST), ("GET", HISTORY)])
@pytest.mark.parametrize("missing", ["employee", "dataset"])
def test_missing_employee_or_dataset(api, method, path, missing):
    if missing == "employee":
        path = path.replace("/101/", "/999/")
    dataset_id = 999 if missing == "dataset" else api.dataset_id
    response = api.client.request(
        method, path, params={"dataset_id": dataset_id}, headers=api.headers["rrhh"]
    )
    assert response.status_code == 404


@pytest.mark.parametrize("method,path", [
    ("POST", POST), ("GET", HISTORY), ("PATCH", "/api/v1/recommendations/1"),
])
def test_auth_required(api, method, path):
    kwargs = {"params": {"dataset_id": api.dataset_id}}
    if method == "PATCH":
        kwargs["json"] = {"status": "aplicado"}
    assert api.client.request(method, path, **kwargs).status_code == 401
    assert api.client.request(method, path, headers=api.headers["otro"], **kwargs).status_code == 403


def test_history_is_ordered_and_scoped_to_dataset(api):
    first, second = (create(api, role="admin").json() for _ in range(2))
    response = api.client.post(
        POST, params={"dataset_id": api.other_dataset_id}, headers=api.headers["rrhh"]
    )
    assert response.status_code == 201

    response = api.client.get(
        HISTORY, params={"dataset_id": api.dataset_id}, headers=api.headers["rrhh"]
    )
    assert response.status_code == 200
    assert response.json() == [second, first]
    assert all(set(plan) == PUBLIC_KEYS for plan in response.json())
    assert api.client.get(HISTORY, headers=api.headers["rrhh"]).status_code == 422


def test_patch_updates_timestamp_and_logs_only_ids(api, caplog):
    plan = create(api).json()
    path = f"/api/v1/recommendations/{plan['id']}"
    with api.db() as db:
        before = db.get(Recommendation, plan["id"]).updated_at

    with caplog.at_level(logging.INFO, logger="backend.app.routers.recommendations"):
        response = api.client.patch(
            path, json={"status": "aplicado", "comment": "  Revisión  realizada.  "},
            headers=api.headers["rrhh"],
        )
    assert response.status_code == 200
    assert response.json() == {**plan, "status": "aplicado", "comment": "Revisión  realizada."}
    with api.db() as db:
        rec = db.get(Recommendation, plan["id"])
        assert rec.updated_at > before
        assert rec.comment == "Revisión  realizada."
    assert f"recommendation_id={plan['id']}, dataset_id={api.dataset_id}, user_id={api.user_id}" in caplog.text
    assert "Revisión" not in caplog.text
    response = api.client.patch(path, json={"status": "descartado"}, headers=api.headers["rrhh"])
    assert response.status_code == 200
    assert response.json()["comment"] == "Revisión  realizada."


def test_patch_blank_comment_clears_existing_comment(api):
    plan = create(api).json()
    path = f"/api/v1/recommendations/{plan['id']}"
    headers = api.headers["rrhh"]
    first = api.client.patch(
        path, json={"status": "aplicado", "comment": "Revisión registrada."}, headers=headers,
    )
    assert first.status_code == 200
    assert first.json()["comment"] == "Revisión registrada."

    response = api.client.patch(
        path, json={"status": "descartado", "comment": "   "}, headers=headers,
    )
    assert response.status_code == 200
    assert response.json()["comment"] is None
    with api.db() as db:
        assert db.get(Recommendation, plan["id"]).comment is None


@pytest.mark.parametrize("body", [
    {"status": "pendiente"},
    {"status": " aplicado "},
    {"status": "aplicado", "comment": "x" * 1001},
    {"status": "aplicado", "comment": "MaritalStatus"},
])
def test_patch_rejects_invalid_input_without_echoing_it(api, body):
    plan = create(api).json()
    response = api.client.patch(
        f"/api/v1/recommendations/{plan['id']}", json=body, headers=api.headers["rrhh"]
    )
    assert response.status_code == 422
    with api.db() as db:
        rec = db.get(Recommendation, plan["id"])
        assert rec.status == "pendiente" and rec.comment is None


def test_patch_missing_recommendation(api):
    response = api.client.patch(
        "/api/v1/recommendations/999", json={"status": "descartado"},
        headers=api.headers["rrhh"],
    )
    assert response.status_code == 404


def test_delete_recommendation_happy_path_and_logs(api, caplog):
    plan = create(api).json()
    path = f"/api/v1/recommendations/{plan['id']}"

    with caplog.at_level(logging.INFO, logger="backend.app.routers.recommendations"):
        response = api.client.delete(path, headers=api.headers["rrhh"])

    assert response.status_code == 204
    assert response.content == b""
    with api.db() as db:
        assert db.get(Recommendation, plan["id"]) is None
    assert (
        f"recommendation_id={plan['id']}, dataset_id={api.dataset_id}, user_id={api.user_id}"
        in caplog.text
    )


def test_delete_recommendation_errors_and_permissions(api):
    assert api.client.delete("/api/v1/recommendations/999").status_code == 401
    assert (
        api.client.delete("/api/v1/recommendations/999", headers=api.headers["otro"]).status_code
        == 403
    )
    assert (
        api.client.delete("/api/v1/recommendations/999", headers=api.headers["rrhh"]).status_code
        == 404
    )
