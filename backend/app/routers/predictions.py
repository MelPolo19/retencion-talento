"""
Rutas de predicción, explicabilidad y metadatos del modelo (HU13, HU15).
Prefijo general: /api/v1
Roles permitidos: rrhh y admin vía require_role.
"""
from __future__ import annotations

import logging
from typing import Any

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from backend.app.audit import record_audit
from backend.app.db import get_db
from backend.app.deps import require_role
from backend.app.models import Dataset, Employee, Prediction, User
from backend.app.predictor_dep import get_predictor
from backend.app.settings_store import (
    classify_confidence,
    classify_risk_level,
    get_effective_high_risk_threshold,
    get_effective_risk_threshold,
)
from backend.app.schemas import (
    EmployeeRiskDetailResponse,
    FactorItem,
    ModelInfoResponse,
    PredictionResponse,
)
from retencion.service.predictor import Predictor, SchemaError

router = APIRouter(tags=["predicciones"])
logger = logging.getLogger("backend.predictions")

_auth_dep = Depends(require_role("admin", "rrhh"))


@router.post(
    "/datasets/{dataset_id}/predict",
    response_model=PredictionResponse,
    status_code=status.HTTP_200_OK,
    dependencies=[_auth_dep],
)
def predict_dataset(
    dataset_id: int,
    current_user: User = Depends(require_role("admin", "rrhh")),
    db: Session = Depends(get_db),
    predictor: Predictor = Depends(get_predictor),
) -> PredictionResponse:
    """
    Calcula y guarda la predicción de riesgo para todos los empleados del dataset (HU13).
    - Carga lazy del Predictor desde configuración (503 si no disponible).
    - 404 si no existe el dataset.
    - SchemaError del Predictor -> 422 con mensaje en español, nunca 500.
    - Guarda/reemplaza las predicciones en una única transacción atómica.
    - No registra probabilidades ni datos de empleados en log; solo dataset_id, conteos y user_id.
    """
    dataset = db.get(Dataset, dataset_id)
    if dataset is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Dataset no encontrado.",
        )

    employees = (
        db.query(Employee)
        .filter(Employee.dataset_id == dataset_id)
        .order_by(Employee.id.asc())
        .all()
    )

    effective_threshold = get_effective_risk_threshold(
        db, model_default=float(predictor.threshold)
    )

    if not employees:
        return PredictionResponse(
            dataset_id=dataset_id,
            employees=0,
            at_risk=0,
            model_version=predictor.version,
            threshold=effective_threshold,
        )

    # Construir DataFrame a partir de Employee.data
    rows: list[dict[str, Any]] = []
    for emp in employees:
        d = dict(emp.data)
        if "EmployeeNumber" not in d:
            d["EmployeeNumber"] = emp.employee_id
        rows.append(d)

    df = pd.DataFrame(rows)

    try:
        pred_df = predictor.predict(df)
    except SchemaError as exc:
        logger.warning(
            "Error de esquema al predecir dataset_id=%d: %s",
            dataset_id,
            exc,
        )
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc) or "El archivo no cumple el esquema del modelo.",
        )

    # Validar que pred_df tenga el mismo número de filas que employees
    if len(pred_df) != len(employees):
        logger.error(
            "Inconsistencia en predicciones para dataset_id=%d: employees=%d, pred_df=%d",
            dataset_id,
            len(employees),
            len(pred_df),
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Inconsistencia al calcular las predicciones.",
        )

    # Mapear predicciones por employee_id (como int) y verificar que no haya repetidos
    pred_by_emp_id: dict[int, Any] = {}
    for _, row in pred_df.iterrows():
        try:
            emp_id = int(row["employee_id"])
        except (ValueError, TypeError):
            logger.error(
                "Inconsistencia en predicciones para dataset_id=%d: employee_id inválido en pred_df (filas=%d)",
                dataset_id,
                len(pred_df),
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Inconsistencia al calcular las predicciones.",
            )

        if emp_id in pred_by_emp_id:
            logger.error(
                "Inconsistencia en predicciones para dataset_id=%d: employee_id duplicado en pred_df (filas=%d)",
                dataset_id,
                len(pred_df),
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Inconsistencia al calcular las predicciones.",
            )

        pred_by_emp_id[emp_id] = row

    new_predictions: list[Prediction] = []
    at_risk_count = 0

    for emp in employees:
        emp_id = int(emp.employee_id)
        pred_info = pred_by_emp_id.get(emp_id)
        if pred_info is None:
            logger.error(
                "Inconsistencia en predicciones para dataset_id=%d: empleado no encontrado en pred_df (employees=%d, pred_by_id=%d)",
                dataset_id,
                len(employees),
                len(pred_by_emp_id),
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Inconsistencia al calcular las predicciones.",
            )

        prob = float(pred_info["probability"])
        risk = prob >= effective_threshold
        if risk:
            at_risk_count += 1

        new_predictions.append(
            Prediction(
                employee_pk=emp.id,
                dataset_id=dataset_id,
                probability=prob,
                at_risk=risk,
                threshold=effective_threshold,
                model_version=predictor.version,
            )
        )

    # Guardar/reemplazar en UNA transacción atómica
    try:
        db.query(Prediction).filter(Prediction.dataset_id == dataset_id).delete(
            synchronize_session=False
        )
        db.add_all(new_predictions)
        record_audit(
            db,
            action="predictions.run",
            user=current_user,
            resource=f"dataset:{dataset_id}",
            detail=f"Evaluados: {len(employees)}, en riesgo: {at_risk_count}, modelo v{predictor.version}",
        )
        db.commit()
    except Exception as exc:
        db.rollback()
        logger.error(
            "Error al guardar predicciones en base de datos: %s",
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error interno al guardar las predicciones.",
        ) from exc

    # Log seguro: solo dataset_id, conteos y user_id
    logger.info(
        "Predicción completada: dataset_id=%d, employees=%d, at_risk=%d, user_id=%d",
        dataset_id,
        len(employees),
        at_risk_count,
        current_user.id,
    )

    return PredictionResponse(
        dataset_id=dataset_id,
        employees=len(employees),
        at_risk=at_risk_count,
        model_version=predictor.version,
        threshold=effective_threshold,
    )


@router.get(
    "/employees/{employee_id}/risk",
    response_model=EmployeeRiskDetailResponse,
    dependencies=[_auth_dep],
)
def get_employee_risk(
    employee_id: int,
    dataset_id: int = Query(..., description="ID del dataset (obligatorio)"),
    current_user: User = Depends(require_role("admin", "rrhh")),
    db: Session = Depends(get_db),
    predictor: Predictor = Depends(get_predictor),
) -> EmployeeRiskDetailResponse:
    """
    Detalle de riesgo y explicación SHAP de un empleado (HU15).
    - Es 'def' síncrono para ejecutarse en el threadpool de FastAPI.
    - Requiere dataset_id obligatorio en query.
    - employee_id es el EmployeeNumber del CSV (no la PK de base de datos).
    - 404 si el empleado no está en ese dataset.
    - Factores NUNCA incluyen Age, Gender ni MaritalStatus.
    - No registra probabilidades ni datos de personas en log.
    """
    emp = (
        db.query(Employee)
        .filter(
            Employee.dataset_id == dataset_id,
            Employee.employee_id == employee_id,
        )
        .first()
    )
    if emp is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Empleado no encontrado en el dataset indicado.",
        )

    row_data = dict(emp.data)
    if "EmployeeNumber" not in row_data:
        row_data["EmployeeNumber"] = emp.employee_id
    df_row = pd.DataFrame([row_data])

    try:
        detail = predictor.risk_detail(df_row)
    except SchemaError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc) or "Error de esquema en los datos del empleado.",
        )

    # Agregar dataset_id al detalle
    detail["dataset_id"] = dataset_id

    # Garantizar que ninguna variable sensible aparezca en los factores
    clean_factors = [
        FactorItem(**f)
        for f in detail.get("factors", [])
        if f.get("variable") not in {"Age", "Gender", "MaritalStatus"}
    ]

    # Log seguro: sin probabilidades ni datos personales
    logger.info(
        "Detalle de riesgo consultado: dataset_id=%d, user_id=%d",
        dataset_id,
        current_user.id,
    )

    prob = float(detail["probability"])
    effective_threshold = get_effective_risk_threshold(
        db, model_default=float(detail["threshold"])
    )
    high_threshold = get_effective_high_risk_threshold(db)

    return EmployeeRiskDetailResponse(
        employee_id=detail["employee_id"],
        dataset_id=detail["dataset_id"],
        department=emp.department,
        job_role=emp.job_role,
        probability=prob,
        threshold=effective_threshold,
        high_risk_threshold=high_threshold,
        at_risk=prob >= effective_threshold,
        risk_level=classify_risk_level(prob, effective_threshold, high_threshold),
        confidence=classify_confidence(prob, effective_threshold),
        model_version=str(detail["model_version"]),
        factors=clean_factors,
    )


@router.get(
    "/model/info",
    response_model=ModelInfoResponse,
    dependencies=[_auth_dep],
)
def get_model_info(
    db: Session = Depends(get_db),
    predictor: Predictor = Depends(get_predictor),
) -> ModelInfoResponse:
    """
    Información y metadatos del modelo cargado a partir de su manifest.
    Si el administrador configuró umbrales en parámetros generales (HU26),
    devuelve los umbrales vigentes.
    """
    manifest = getattr(predictor, "manifest", {}) or {}
    version = str(manifest.get("version", predictor.version))
    base_threshold = float(manifest.get("umbral", predictor.threshold))
    threshold = get_effective_risk_threshold(db, model_default=base_threshold)
    high_threshold = get_effective_high_risk_threshold(db)
    variant = manifest.get("variant") or manifest.get("variante")
    trained_at = manifest.get("trained_at") or manifest.get("creado_utc")

    return ModelInfoResponse(
        version=version,
        threshold=threshold,
        high_risk_threshold=high_threshold,
        variant=variant if variant is not None else None,
        trained_at=trained_at if trained_at is not None else None,
    )
