"""
Rutas de historial consolidado de evaluaciones y planes por empleado (HU23).
Permite consultar a través de todas las cargas CSV la fecha, versión del modelo,
riesgo estimado y planes de retención generados, con filtro opcional por período.
Roles permitidos: rrhh y admin.
"""
from __future__ import annotations

from datetime import date, datetime, time, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from backend.app.db import get_db
from backend.app.deps import require_role
from backend.app.models import Dataset, Employee, Prediction, Recommendation
from backend.app.schemas import (
    EmployeeEvaluationHistoryItem,
    EmployeeHistoryResponse,
    EmployeePlanHistoryItem,
)

router = APIRouter(tags=["historial"])

_auth_dep = Depends(require_role("admin", "rrhh"))


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


@router.get(
    "/employees/{employee_id}/history",
    response_model=EmployeeHistoryResponse,
    dependencies=[_auth_dep],
)
def get_employee_history(
    employee_id: int,
    date_from: Optional[date] = Query(default=None),
    date_to: Optional[date] = Query(default=None),
    db: Session = Depends(get_db),
) -> EmployeeHistoryResponse:
    """
    Devuelve el historial de evaluaciones de riesgo y planes de retención
    de un empleado (EmployeeNumber) a través de todas las cargas registradas.
    - 404 si el empleado no existe en ninguna carga.
    - 422 si date_from > date_to.
    """
    if date_from is not None and date_to is not None and date_from > date_to:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="La fecha inicial no puede ser posterior a la fecha final.",
        )

    latest_emp = (
        db.query(Employee)
        .join(Dataset, Employee.dataset_id == Dataset.id)
        .filter(Employee.employee_id == employee_id)
        .order_by(Dataset.created_at.desc(), Employee.id.desc())
        .first()
    )
    if latest_emp is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Empleado no encontrado en ninguna carga.",
        )

    start_dt = (
        datetime.combine(date_from, time.min, tzinfo=timezone.utc)
        if date_from is not None
        else None
    )
    end_dt = (
        datetime.combine(date_to, time.max, tzinfo=timezone.utc)
        if date_to is not None
        else None
    )

    eval_query = (
        db.query(Prediction, Employee, Dataset)
        .join(Employee, Prediction.employee_pk == Employee.id)
        .join(Dataset, Prediction.dataset_id == Dataset.id)
        .filter(Employee.employee_id == employee_id)
    )
    if start_dt is not None:
        eval_query = eval_query.filter(Prediction.created_at >= start_dt)
    if end_dt is not None:
        eval_query = eval_query.filter(Prediction.created_at <= end_dt)

    eval_rows = eval_query.order_by(
        Prediction.created_at.desc(), Prediction.id.desc()
    ).all()

    evaluations = [
        EmployeeEvaluationHistoryItem(
            prediction_id=pred.id,
            dataset_id=ds.id,
            dataset_filename=ds.filename,
            department=emp.department,
            job_role=emp.job_role,
            probability=float(pred.probability),
            threshold=float(pred.threshold),
            at_risk=bool(pred.at_risk),
            model_version=str(pred.model_version),
            evaluated_at=_ensure_utc(pred.created_at),
        )
        for pred, emp, ds in eval_rows
    ]

    plan_query = (
        db.query(Recommendation, Dataset)
        .join(Employee, Recommendation.employee_pk == Employee.id)
        .join(Dataset, Recommendation.dataset_id == Dataset.id)
        .filter(Employee.employee_id == employee_id)
    )
    if start_dt is not None:
        plan_query = plan_query.filter(Recommendation.created_at >= start_dt)
    if end_dt is not None:
        plan_query = plan_query.filter(Recommendation.created_at <= end_dt)

    plan_rows = plan_query.order_by(
        Recommendation.created_at.desc(), Recommendation.id.desc()
    ).all()

    plans = [
        EmployeePlanHistoryItem(
            id=rec.id,
            dataset_id=ds.id,
            dataset_filename=ds.filename,
            status=rec.status,
            comment=rec.comment,
            prompt_version=rec.prompt_version,
            llm_model=rec.llm_model,
            created_at=_ensure_utc(rec.created_at),
            resumen=str((rec.plan or {}).get("resumen") or ""),
            nivel_riesgo=(
                "alto"
                if (rec.plan or {}).get("nivel_riesgo") == "alto"
                else "medio"
            ),
            acciones=list((rec.plan or {}).get("acciones") or []),
            advertencias=list((rec.plan or {}).get("advertencias") or []),
        )
        for rec, ds in plan_rows
    ]

    return EmployeeHistoryResponse(
        employee_id=employee_id,
        latest_department=latest_emp.department,
        latest_job_role=latest_emp.job_role,
        evaluations=evaluations,
        plans=plans,
    )
