"""Generación e historial de planes de retención y seguimiento de RR. HH."""
from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timezone
from typing import Literal

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.audit import record_audit
from backend.app.db import get_db
from backend.app.deps import require_role
from backend.app.llm_dep import get_llm_client
from backend.app.models import Dataset, Employee, Recommendation, User
from backend.app.predictor_dep import get_predictor
from backend.app.settings_store import (
    KEY_RISK_THRESHOLD,
    get_effective_high_risk_threshold,
    get_effective_risk_threshold,
)
from retencion.llm import NoEnRiesgo, PlanGenerationError, SinFactoresAccionables, generate_plan
from retencion.llm.client import LLMClient
from retencion.llm.generate import build_entrada
from retencion.llm.schema import Accion, SENSITIVE_VARS
from retencion.service.predictor import Predictor, SchemaError

logger = logging.getLogger(__name__)
_plan_error = "No se pudo generar un plan válido"
_sensitive_names = re.compile(
    r"\b(?:" + "|".join(sorted(SENSITIVE_VARS)) + r")\b", re.IGNORECASE
)


class RecommendationRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request):
            try:
                return await handler(request)
            except RequestValidationError:
                # Evita que FastAPI devuelva valores de entrada rechazados.
                raise HTTPException(status_code=422, detail="Datos de solicitud inválidos.") from None

        return handle


router = APIRouter(tags=["recomendaciones"], route_class=RecommendationRoute)
_auth = Depends(require_role("admin", "rrhh"))


class RecommendationUpdate(BaseModel):
    status: Literal["aplicado", "descartado"]
    comment: str | None = Field(default=None, max_length=1000)

    @field_validator("comment", mode="before")
    @classmethod
    def strip_comment(cls, value):
        return (value.strip() or None) if isinstance(value, str) else value

    @field_validator("comment")
    @classmethod
    def check_comment(cls, value: str | None) -> str | None:
        if value is not None and _sensitive_names.search(value):
            raise ValueError("El comentario menciona un atributo sensible.")
        return value


class RecommendationResponse(BaseModel):
    resumen: str
    nivel_riesgo: Literal["alto", "medio"]
    acciones: list[Accion]
    advertencias: list[str]
    id: int
    employee_id: int
    dataset_id: int
    status: Literal["pendiente", "aplicado", "descartado"]
    comment: str | None
    prompt_version: str
    llm_model: str
    created_at: datetime


def _find_employee(db: Session, employee_id: int, dataset_id: int) -> Employee:
    if db.scalar(select(Dataset.id).where(Dataset.id == dataset_id)) is None:
        raise HTTPException(status_code=404, detail="Dataset no encontrado.")
    employee = db.scalar(
        select(Employee).where(
            Employee.dataset_id == dataset_id, Employee.employee_id == employee_id
        )
    )
    if employee is None:
        raise HTTPException(status_code=404, detail="Empleado no encontrado en el dataset indicado.")
    return employee


def _response(recommendation: Recommendation, employee_id: int) -> RecommendationResponse:
    created_at = recommendation.created_at
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=timezone.utc)
    return RecommendationResponse(
        **recommendation.plan,
        id=recommendation.id,
        employee_id=employee_id,
        dataset_id=recommendation.dataset_id,
        status=recommendation.status,
        comment=recommendation.comment,
        prompt_version=recommendation.prompt_version,
        llm_model=recommendation.llm_model,
        created_at=created_at,
    )


@router.post("/employees/{employee_id}/recommendation", status_code=201)
def create_recommendation(
    employee_id: int,
    dataset_id: int,
    user: User = _auth,
    db: Session = Depends(get_db),
    llm: LLMClient = Depends(get_llm_client),
    predictor: Predictor = Depends(get_predictor),
) -> RecommendationResponse:
    employee = _find_employee(db, employee_id, dataset_id)
    user_id, user_role, employee_pk = user.id, user.role, employee.id
    # Leer posible umbral personalizado (HU26) antes de cerrar la transacción de lectura.
    from backend.app.models import SystemSetting

    has_custom_threshold = db.get(SystemSetting, KEY_RISK_THRESHOLD) is not None
    custom_threshold = (
        get_effective_risk_threshold(db) if has_custom_threshold else None
    )
    high_threshold = get_effective_high_risk_threshold(db)
    row = {key: value for key, value in employee.data.items() if key not in SENSITIVE_VARS}
    row["EmployeeNumber"] = employee_id
    # Cierra la transacción de lectura antes de calcular el riesgo y llamar al LLM.
    db.rollback()

    try:
        risk = predictor.risk_detail(pd.DataFrame([row]))
    except SchemaError:
        raise HTTPException(
            status_code=422, detail="Error de esquema en los datos del empleado."
        ) from None

    probability = float(risk["probability"])
    threshold = custom_threshold if custom_threshold is not None else float(risk["threshold"])
    factors = risk["factors"]
    try:
        result = generate_plan(
            llm, probability, threshold, factors, high_threshold=high_threshold
        )
        snapshot = build_entrada(
            probability, threshold, factors, high_threshold=high_threshold
        )
        # El validador del módulo cubre términos en español. La API también
        # rechaza nombres de columnas sensibles en el texto generado.
        if _sensitive_names.search(json.dumps(result.plan, ensure_ascii=False)):
            raise HTTPException(status_code=502, detail=_plan_error)
    except NoEnRiesgo:
        raise HTTPException(status_code=409, detail="El empleado no supera el umbral de riesgo") from None
    except SinFactoresAccionables:
        raise HTTPException(status_code=422, detail="Sin factores sobre los que se pueda actuar") from None
    except Exception as exc:
        detail = f": {exc}" if isinstance(exc, PlanGenerationError) else ""
        logger.warning(
            "Fallo al generar recomendación: dataset_id=%d, user_id=%d, exception_type=%s%s",
            dataset_id, user_id, type(exc).__name__, detail,
        )
        raise HTTPException(status_code=502, detail=_plan_error) from None

    recommendation = Recommendation(
        employee_pk=employee_pk,
        dataset_id=dataset_id,
        created_by=user_id,
        plan=result.plan,
        raw_response=result.raw_responses[-1],
        input_snapshot=snapshot,
        prompt_version=result.prompt_version,
        llm_model=result.llm_model,
    )
    db.add(recommendation)
    db.flush()
    record_audit(
        db,
        action="recommendations.created",
        user_id=user_id,
        user_role=user_role,
        resource=f"recommendation:{recommendation.id}",
        detail=f"dataset:{dataset_id}, prompt:{result.prompt_version}",
    )
    response = _response(recommendation, employee_id)
    db.commit()
    logger.info(
        "Recomendación creada: recommendation_id=%d, dataset_id=%d, user_id=%d",
        response.id, dataset_id, user_id,
    )
    return response


@router.get("/employees/{employee_id}/recommendations")
def list_recommendations(
    employee_id: int,
    dataset_id: int,
    db: Session = Depends(get_db),
    user: User = _auth,
) -> list[RecommendationResponse]:
    employee = _find_employee(db, employee_id, dataset_id)
    recommendations = db.scalars(
        select(Recommendation)
        .where(Recommendation.employee_pk == employee.id, Recommendation.dataset_id == dataset_id)
        .order_by(Recommendation.created_at.desc(), Recommendation.id.desc())
    )
    return [_response(recommendation, employee_id) for recommendation in recommendations]


@router.patch("/recommendations/{recommendation_id}")
def update_recommendation(
    recommendation_id: int,
    payload: RecommendationUpdate,
    user: User = _auth,
    db: Session = Depends(get_db),
) -> RecommendationResponse:
    record = db.execute(
        select(Recommendation, Employee.employee_id)
        .join(Employee, Recommendation.employee_pk == Employee.id)
        .where(Recommendation.id == recommendation_id)
    ).one_or_none()
    if record is None:
        raise HTTPException(status_code=404, detail="Recomendación no encontrada.")

    recommendation, employee_id = record
    recommendation.status = payload.status
    if "comment" in payload.model_fields_set:
        recommendation.comment = payload.comment
    recommendation.updated_at = datetime.now(timezone.utc)

    user_id, user_role, dataset_id = user.id, user.role, recommendation.dataset_id
    record_audit(
        db,
        action="recommendations.updated",
        user_id=user_id,
        user_role=user_role,
        resource=f"recommendation:{recommendation_id}",
        detail=f"Estado actualizado a {payload.status}",
    )
    response = _response(recommendation, employee_id)
    db.commit()
    logger.info(
        "Recomendación actualizada: recommendation_id=%d, dataset_id=%d, user_id=%d",
        recommendation_id, dataset_id, user_id,
    )
    return response


@router.delete("/recommendations/{recommendation_id}", status_code=204)
def delete_recommendation(
    recommendation_id: int,
    user: User = _auth,
    db: Session = Depends(get_db),
) -> Response:
    """Elimina permanentemente un plan de retención por su identificador."""
    recommendation = db.get(Recommendation, recommendation_id)
    if recommendation is None:
        raise HTTPException(status_code=404, detail="Recomendación no encontrada.")

    dataset_id = recommendation.dataset_id
    user_id, user_role = user.id, user.role
    db.delete(recommendation)
    record_audit(
        db,
        action="recommendations.deleted",
        user_id=user_id,
        user_role=user_role,
        resource=f"recommendation:{recommendation_id}",
        detail=f"Plan eliminado (dataset:{dataset_id})",
    )
    db.commit()
    logger.info(
        "Recomendación eliminada: recommendation_id=%d, dataset_id=%d, user_id=%d",
        recommendation_id, dataset_id, user_id,
    )
    return Response(status_code=204)
