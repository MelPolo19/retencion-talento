"""
Rutas de carga y gestión de datasets de empleados (HU06–HU07).
Prefijo: /datasets
Roles permitidos: rrhh y admin vía require_role.
"""
from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Any, Optional

from fastapi import (
    APIRouter,
    Depends,
    File,
    HTTPException,
    Query,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import JSONResponse
from sqlalchemy import case, func
from sqlalchemy.orm import Session

from backend.app.audit import record_audit
from backend.app.csv_schema import validate_csv_content
from backend.app.db import get_db
from backend.app.deps import require_role
from backend.app.models import Dataset, Employee, Prediction, Recommendation, User
from backend.app.settings_store import (
    classify_confidence,
    classify_risk_level,
    get_effective_high_risk_threshold,
    get_effective_max_csv_rows,
)
from backend.app.schemas import (
    DatasetListItem,
    DatasetSyncResponse,
    DatasetUploadResponse,
    EmployeeListItem,
)

router = APIRouter(prefix="/datasets", tags=["datasets"])
logger = logging.getLogger("backend.datasets")

# Acceso para roles admin y rrhh
_auth_dep = Depends(require_role("admin", "rrhh"))

MAX_FILE_BYTES = 5 * 1024 * 1024  # 5 MB
CHUNK_SIZE = 64 * 1024  # 64 KB
MAX_ROWS = 5000


async def _read_and_validate_csv(
    file: UploadFile,
) -> tuple[str, list[dict[str, Any]], list[str], list[dict[str, Any]]]:
    """
    Lee, decodifica y valida un archivo CSV subido por multipart/form-data.
    Devuelve (clean_filename, valid_employees, warnings, errors).
    Lanza HTTPException 400/413 ante extensión inválida, exceso de tamaño o codificación inválida.
    """
    filename = file.filename or ""

    if not filename.lower().endswith(".csv"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Solo se permiten archivos con extensión .csv.",
        )

    raw_basename = Path(filename).name
    clean_filename = re.sub(r"[\x00-\x1f\x7f-\x9f]", "", raw_basename)[:200]
    if not clean_filename:
        clean_filename = "archivo.csv"

    byte_chunks: list[bytes] = []
    total_bytes = 0

    while True:
        chunk = await file.read(CHUNK_SIZE)
        if not chunk:
            break
        total_bytes += len(chunk)
        if total_bytes > MAX_FILE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="El archivo excede el tamaño máximo permitido de 5 MB.",
            )
        byte_chunks.append(chunk)

    raw_data = b"".join(byte_chunks)

    if not raw_data or len(raw_data.strip()) == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El archivo CSV está vacío o no contiene filas de datos.",
        )

    try:
        content_str = raw_data.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            content_str = raw_data.decode("utf-8")
        except UnicodeDecodeError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="El archivo debe tener codificación UTF-8 o UTF-8-SIG válida.",
            )

    valid_employees, warnings, errors = validate_csv_content(content_str)
    return clean_filename, valid_employees, warnings, errors


@router.post(
    "",
    response_model=DatasetUploadResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[_auth_dep],
)
async def upload_dataset(
    file: UploadFile = File(...),
    current_user: User = Depends(require_role("admin", "rrhh")),
    db: Session = Depends(get_db),
) -> Any:
    """
    Carga y valida un archivo CSV de empleados.
    - Solo extensión .csv
    - Máximo 5 MB (leído por trozos, 413 si excede)
    - Codificación UTF-8 o UTF-8-SIG
    - Validación fila por fila con máximo 20 errores
    - Columnas sensibles (Age, Gender, MaritalStatus) se ignoran con warning
    - Guarda Dataset y Employees en una sola transacción atómica
    """
    clean_filename, valid_employees, warnings, errors = await _read_and_validate_csv(file)

    if errors:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={
                "detail": "El archivo CSV contiene errores de validación.",
                "errors": errors[:20],
            },
        )

    if not valid_employees:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El archivo CSV está vacío o no contiene filas de datos.",
        )

    max_rows = get_effective_max_csv_rows(db)
    if len(valid_employees) > max_rows:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"El archivo excede el límite máximo de {max_rows} filas.",
        )

    # 6. Guardar Dataset y Employees en una única transacción atómica
    try:
        dataset = Dataset(
            filename=clean_filename,
            rows=len(valid_employees),
            uploaded_by=current_user.id,
        )
        db.add(dataset)
        db.flush()

        employees = [
            Employee(
                dataset_id=dataset.id,
                employee_id=emp["employee_id"],
                job_role=emp["job_role"],
                department=emp["department"],
                data=emp["data"],
            )
            for emp in valid_employees
        ]
        db.add_all(employees)
        record_audit(
            db,
            action="datasets.uploaded",
            user=current_user,
            resource=f"dataset:{dataset.id}",
            detail=f"Archivo: {dataset.filename} ({dataset.rows} filas)",
        )
        db.commit()
        db.refresh(dataset)
    except Exception as exc:
        db.rollback()
        logger.error("Error al persistir dataset en base de datos: %s", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error interno al guardar los datos del dataset.",
        ) from exc

    # Registrar en log la carga sin datos de personas
    logger.info(
        "Carga de dataset completada: dataset_id=%d, rows=%d, user_id=%d",
        dataset.id,
        dataset.rows,
        current_user.id,
    )

    return DatasetUploadResponse(
        id=dataset.id,
        filename=dataset.filename,
        rows=dataset.rows,
        created_at=dataset.created_at,
        warnings=warnings,
    )


@router.post(
    "/{dataset_id}/sync",
    response_model=DatasetSyncResponse,
    status_code=status.HTTP_200_OK,
    dependencies=[_auth_dep],
)
async def sync_dataset_employees(
    dataset_id: int,
    file: UploadFile = File(...),
    current_user: User = Depends(require_role("admin", "rrhh")),
    db: Session = Depends(get_db),
) -> Any:
    """
    Actualiza o sincroniza los empleados de una carga existente por EmployeeNumber (HU08).
    - Los empleados existentes se actualizan en sitio (conservando su employee_pk y
      todo el historial previo de evaluaciones y planes de retención).
    - Los empleados nuevos se agregan a la carga.
    - Los empleados existentes ausentes en el CSV se conservan intactos.
    - La operación queda registrada en audit_logs ('datasets.synced').
    """
    dataset = db.get(Dataset, dataset_id)
    if dataset is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Dataset no encontrado.",
        )

    _, valid_employees, warnings, errors = await _read_and_validate_csv(file)

    if errors:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={
                "detail": "El archivo CSV contiene errores de validación.",
                "errors": errors[:20],
            },
        )

    if not valid_employees:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El archivo CSV está vacío o no contiene filas de datos.",
        )

    existing_rows = (
        db.query(Employee)
        .filter(Employee.dataset_id == dataset_id)
        .all()
    )
    existing_by_emp_id = {emp.employee_id: emp for emp in existing_rows}

    new_emp_ids = [
        emp["employee_id"]
        for emp in valid_employees
        if emp["employee_id"] not in existing_by_emp_id
    ]
    max_rows = get_effective_max_csv_rows(db)
    resulting_total = len(existing_by_emp_id) + len(new_emp_ids)
    if resulting_total > max_rows:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"La sincronización superaría el límite máximo de {max_rows} empleados por carga.",
        )

    updated_count = 0
    created_count = 0
    touched_ids: set[int] = set()
    to_insert: list[Employee] = []

    try:
        for emp_data in valid_employees:
            emp_id = emp_data["employee_id"]
            existing = existing_by_emp_id.get(emp_id)
            if existing is not None:
                existing.job_role = emp_data["job_role"]
                existing.department = emp_data["department"]
                existing.data = emp_data["data"]
                updated_count += 1
                touched_ids.add(emp_id)
            else:
                to_insert.append(
                    Employee(
                        dataset_id=dataset.id,
                        employee_id=emp_id,
                        job_role=emp_data["job_role"],
                        department=emp_data["department"],
                        data=emp_data["data"],
                    )
                )
                created_count += 1

        if to_insert:
            db.add_all(to_insert)

        dataset.rows = resulting_total
        unchanged_existing = len(existing_by_emp_id) - len(touched_ids)

        record_audit(
            db,
            action="datasets.synced",
            user=current_user,
            resource=f"dataset:{dataset.id}",
            detail=(
                f"Actualizados: {updated_count}, agregados: {created_count}, "
                f"sin cambios: {unchanged_existing}, total: {resulting_total}"
            ),
        )
        db.commit()
        db.refresh(dataset)
    except Exception as exc:
        db.rollback()
        logger.error(
            "Error al sincronizar dataset_id=%d: %s",
            dataset_id,
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error interno al sincronizar los datos del dataset.",
        ) from exc

    logger.info(
        "Sincronización completada: dataset_id=%d, updated=%d, created=%d, total=%d, user_id=%d",
        dataset.id,
        updated_count,
        created_count,
        resulting_total,
        current_user.id,
    )

    return DatasetSyncResponse(
        dataset_id=dataset.id,
        filename=dataset.filename,
        total_rows=resulting_total,
        created=created_count,
        updated=updated_count,
        unchanged_existing=unchanged_existing,
        warnings=warnings,
    )


@router.get(
    "",
    response_model=list[DatasetListItem],
    dependencies=[_auth_dep],
)
def list_datasets(db: Session = Depends(get_db)) -> list[DatasetListItem]:
    """Lista de cargas de datasets con estado de predicción, ordenadas más recientes primero."""
    datasets = (
        db.query(Dataset)
        .order_by(Dataset.created_at.desc(), Dataset.id.desc())
        .all()
    )

    if not datasets:
        return []

    dataset_ids = [ds.id for ds in datasets]
    stats_rows = (
        db.query(
            Prediction.dataset_id,
            func.count(Prediction.id).label("pred_count"),
            func.coalesce(
                func.sum(case((Prediction.at_risk.is_(True), 1), else_=0)),
                0,
            ).label("at_risk_count"),
        )
        .filter(Prediction.dataset_id.in_(dataset_ids))
        .group_by(Prediction.dataset_id)
        .all()
    )
    stats_by_id = {
        row.dataset_id: (int(row.pred_count), int(row.at_risk_count))
        for row in stats_rows
    }

    result: list[DatasetListItem] = []
    for ds in datasets:
        pred_count, at_risk_count = stats_by_id.get(ds.id, (0, 0))
        predicted = pred_count > 0
        result.append(
            DatasetListItem(
                id=ds.id,
                filename=ds.filename,
                rows=ds.rows,
                created_at=ds.created_at,
                predicted=predicted,
                at_risk_count=at_risk_count if predicted else None,
            )
        )
    return result


@router.get(
    "/{dataset_id}/employees",
    response_model=list[EmployeeListItem],
    dependencies=[_auth_dep],
)
def list_dataset_employees(
    dataset_id: int,
    risk: Optional[str] = Query(default=None),
    sort: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
) -> list[EmployeeListItem]:
    """
    Lista de empleados de un dataset específico.
    Extiende con probability y at_risk (null si aún no se ejecutó la predicción).
    Parámetros opcionales:
    - risk=alto|bajo (alto = at_risk true, bajo = false)
    - sort=probability|-probability (los sin predicción van al final)
    Valores inválidos -> 422.
    Devuelve 404 si el dataset no existe.
    """
    if risk is not None and risk not in ("alto", "bajo"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Parámetro 'risk' inválido. Debe ser 'alto' o 'bajo'.",
        )

    if sort is not None and sort not in ("probability", "-probability"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Parámetro 'sort' inválido. Debe ser 'probability' o '-probability'.",
        )

    dataset = db.get(Dataset, dataset_id)
    if dataset is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Dataset no encontrado.",
        )

    query = (
        db.query(Employee, Prediction)
        .outerjoin(Prediction, Prediction.employee_pk == Employee.id)
        .filter(Employee.dataset_id == dataset_id)
    )

    if risk == "alto":
        query = query.filter(Prediction.at_risk.is_(True))
    elif risk == "bajo":
        query = query.filter(Prediction.at_risk.is_(False))

    if sort == "probability":
        query = query.order_by(Prediction.probability.asc().nullslast(), Employee.employee_id.asc())
    elif sort == "-probability":
        query = query.order_by(Prediction.probability.desc().nullslast(), Employee.employee_id.asc())
    else:
        query = query.order_by(Employee.employee_id.asc())

    rows = query.all()
    high_threshold = get_effective_high_risk_threshold(db)

    return [
        EmployeeListItem(
            employee_id=emp.employee_id,
            job_role=emp.job_role,
            department=emp.department,
            probability=pred.probability if pred is not None else None,
            at_risk=pred.at_risk if pred is not None else None,
            risk_level=(
                classify_risk_level(
                    float(pred.probability),
                    float(pred.threshold),
                    high_threshold,
                )
                if pred is not None
                else None
            ),
            confidence=(
                classify_confidence(
                    float(pred.probability),
                    float(pred.threshold),
                )
                if pred is not None
                else None
            ),
        )
        for emp, pred in rows
    ]


@router.delete(
    "/{dataset_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[_auth_dep],
)
def delete_dataset(
    dataset_id: int,
    current_user: User = Depends(require_role("admin", "rrhh")),
    db: Session = Depends(get_db),
) -> Response:
    """
    Elimina una carga de datos junto con sus empleados, predicciones y planes asociados
    en una única transacción atómica.
    - 204 si se eliminó correctamente.
    - 404 si el dataset no existe.
    """
    dataset = db.get(Dataset, dataset_id)
    if dataset is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Dataset no encontrado.",
        )

    deleted_filename = dataset.filename
    try:
        db.query(Recommendation).filter(
            Recommendation.dataset_id == dataset_id
        ).delete(synchronize_session=False)
        db.query(Prediction).filter(Prediction.dataset_id == dataset_id).delete(
            synchronize_session=False
        )
        db.query(Employee).filter(Employee.dataset_id == dataset_id).delete(
            synchronize_session=False
        )
        db.delete(dataset)
        record_audit(
            db,
            action="datasets.deleted",
            user=current_user,
            resource=f"dataset:{dataset_id}",
            detail=f"Carga eliminada: {deleted_filename}",
        )
        db.commit()
    except Exception as exc:
        db.rollback()
        logger.error(
            "Error al eliminar dataset_id=%d: %s", dataset_id, type(exc).__name__
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error interno al eliminar la carga de datos.",
        ) from exc

    logger.info(
        "Dataset eliminado: dataset_id=%d, user_id=%d",
        dataset_id,
        current_user.id,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
