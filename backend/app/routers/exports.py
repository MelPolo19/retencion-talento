"""
Rutas de exportación en formato CSV (HU24 y HU25).
Prefijo: /datasets
Roles permitidos: rrhh y admin vía require_role.
"""
from __future__ import annotations

import codecs
import csv
import io
import logging
from datetime import timezone
from typing import Any, Iterable, Iterator

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from backend.app.audit import record_audit
from backend.app.db import get_db
from backend.app.deps import require_role
from backend.app.models import Dataset, Employee, Prediction, Recommendation, User
from backend.app.predictor_dep import get_predictor
from retencion.llm.schema import SENSITIVE_VARS
from retencion.service.predictor import Predictor, SchemaError

router = APIRouter(prefix="/datasets", tags=["exportaciones"])
logger = logging.getLogger("backend.exports")

_auth_dep = Depends(require_role("admin", "rrhh"))

_CSV_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")
_SENSITIVE_LABELS = frozenset({"Edad", "Género", "Estado civil"})

RISK_CSV_HEADERS = [
    "employee_id",
    "departamento",
    "puesto",
    "probabilidad_pct",
    "nivel",
    "top5_factores_shap",
]

PLANS_CSV_HEADERS = [
    "employee_id",
    "estado",
    "fecha",
    "plan",
    "comentario",
]


def sanitize_csv_cell(value: Any) -> str:
    """
    Convierte un valor a texto seguro para CSV.
    Protección contra CSV injection (OWASP): si el texto comienza por
    =, +, -, @, tabulación o retorno de carro, antepone una comilla simple.
    """
    if value is None:
        return ""
    text = str(value)
    if text and text[0] in _CSV_FORMULA_PREFIXES:
        return "'" + text
    return text


def _iter_csv_bytes(header: list[str], rows: Iterable[list[Any]]) -> Iterator[bytes]:
    """Genera filas CSV en streaming con BOM UTF-8 (utf-8-sig) para Excel."""
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")

    yield codecs.BOM_UTF8

    writer.writerow([sanitize_csv_cell(col) for col in header])
    yield buffer.getvalue().encode("utf-8")
    buffer.seek(0)
    buffer.truncate(0)

    for row in rows:
        writer.writerow([sanitize_csv_cell(cell) for cell in row])
        yield buffer.getvalue().encode("utf-8")
        buffer.seek(0)
        buffer.truncate(0)


def _format_shap_factors(factors: list[dict[str, Any]]) -> str:
    """Formatea los top 5 factores SHAP (excluyendo variables sensibles) unidos por ' | '."""
    formatted: list[str] = []
    for item in factors:
        if not isinstance(item, dict):
            continue
        variable = str(item.get("variable") or "")
        label = str(item.get("factor") or variable).strip()
        if variable in SENSITIVE_VARS or label in _SENSITIVE_LABELS:
            continue

        impact_raw = item.get("impacto")
        impact_pts = float(impact_raw) * 100.0 if impact_raw is not None else 0.0
        sign = "+" if impact_pts > 0 else ""
        valor = item.get("valor")

        if valor is None:
            formatted.append(f"{label} ({sign}{impact_pts:.1f} pts)")
        else:
            formatted.append(f"{label}: {valor} ({sign}{impact_pts:.1f} pts)")

        if len(formatted) == 5:
            break

    return " | ".join(formatted)


def _format_plan_text(plan: dict[str, Any]) -> str:
    """Convierte el JSON del plan de retención en un resumen legible para CSV."""
    if not isinstance(plan, dict):
        return ""

    parts: list[str] = []
    resumen = str(plan.get("resumen") or "").strip()
    if resumen:
        parts.append(resumen)

    acciones = plan.get("acciones") or []
    action_texts: list[str] = []
    for idx, action in enumerate(acciones, start=1):
        if not isinstance(action, dict):
            continue
        accion_txt = str(action.get("accion") or "").strip()
        if not accion_txt:
            continue
        prioridad = str(action.get("prioridad") or "").strip()
        plazo = str(action.get("plazo") or "").strip()
        meta = ", ".join(item for item in (prioridad, plazo) if item)
        if meta:
            action_texts.append(f"{idx}. [{meta}] {accion_txt}")
        else:
            action_texts.append(f"{idx}. {accion_txt}")

    if action_texts:
        parts.append("Acciones: " + " | ".join(action_texts))

    return " — ".join(parts)


def _format_utc_iso(dt) -> str:
    """Serializa una fecha/hora en formato ISO-8601 UTC terminado en 'Z'."""
    if dt is None:
        return ""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt.isoformat().replace("+00:00", "Z")


@router.get(
    "/{dataset_id}/export/risk.csv",
    response_class=StreamingResponse,
)
def export_risk_csv(
    dataset_id: int,
    current_user: User = _auth_dep,
    db: Session = Depends(get_db),
    predictor: Predictor = Depends(get_predictor),
) -> StreamingResponse:
    """
    Exporta el reporte de riesgo de un dataset en formato CSV (HU24).
    - Ordenado por probabilidad descendente.
    - 404 si el dataset no existe.
    - 409 si el dataset aún no tiene predicciones.
    - Nunca incluye Age, Gender ni MaritalStatus.
    """
    dataset = db.get(Dataset, dataset_id)
    if dataset is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Dataset no encontrado.",
        )

    rows = (
        db.query(Employee, Prediction)
        .join(Prediction, Prediction.employee_pk == Employee.id)
        .filter(Employee.dataset_id == dataset_id)
        .order_by(Prediction.probability.desc(), Employee.employee_id.asc())
        .all()
    )

    if not rows:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="El dataset aún no tiene predicciones para exportar.",
        )

    # Preparar datos sin columnas sensibles antes de cerrar la transacción de lectura
    employee_records: list[tuple[int, str, str, float, bool, dict[str, Any]]] = []
    for emp, pred in rows:
        clean_data = {
            k: v for k, v in (emp.data or {}).items() if k not in SENSITIVE_VARS
        }
        if "EmployeeNumber" not in clean_data:
            clean_data["EmployeeNumber"] = emp.employee_id
        employee_records.append(
            (
                emp.employee_id,
                emp.department,
                emp.job_role,
                float(pred.probability),
                bool(pred.at_risk),
                clean_data,
            )
        )

    user_id = current_user.id
    user_role = current_user.role

    # Cerrar transacción de lectura antes de calcular SHAP
    db.rollback()

    df = pd.DataFrame([rec[5] for rec in employee_records])
    try:
        factors_list = predictor.explain(df, k=5)
    except SchemaError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc) or "Error de esquema en los datos del dataset.",
        ) from None

    if len(factors_list) != len(employee_records):
        logger.error(
            "Inconsistencia en explicaciones SHAP al exportar dataset_id=%d: rows=%d, factors=%d",
            dataset_id,
            len(employee_records),
            len(factors_list),
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Inconsistencia al calcular los factores explicativos.",
        )

    csv_rows: list[list[Any]] = []
    for (emp_id, dept, role, prob, at_risk, _), factors in zip(
        employee_records, factors_list
    ):
        csv_rows.append(
            [
                emp_id,
                dept,
                role,
                f"{prob * 100.0:.1f}",
                "Riesgo elevado" if at_risk else "Riesgo bajo",
                _format_shap_factors(factors),
            ]
        )

    record_audit(
        db,
        action="exports.risk_csv",
        user_id=user_id,
        user_role=user_role,
        resource=f"dataset:{dataset_id}",
        detail=f"Filas exportadas: {len(csv_rows)}",
        commit=True,
    )

    logger.info(
        "Reporte de riesgo exportado: dataset_id=%d, rows=%d, user_id=%d",
        dataset_id,
        len(csv_rows),
        user_id,
    )

    filename = f"riesgo_dataset_{dataset_id}.csv"
    return StreamingResponse(
        _iter_csv_bytes(RISK_CSV_HEADERS, csv_rows),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get(
    "/{dataset_id}/export/plans.csv",
    response_class=StreamingResponse,
)
def export_plans_csv(
    dataset_id: int,
    current_user: User = _auth_dep,
    db: Session = Depends(get_db),
) -> StreamingResponse:
    """
    Exporta los planes de retención de un dataset en formato CSV (HU25).
    - Solo incluye empleados con al menos una recomendación.
    - 404 si el dataset no existe.
    - 409 si no existe ninguna recomendación en el dataset.
    - Nunca incluye Age, Gender ni MaritalStatus.
    """
    dataset = db.get(Dataset, dataset_id)
    if dataset is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Dataset no encontrado.",
        )

    rows = (
        db.query(Recommendation, Employee.employee_id)
        .join(Employee, Recommendation.employee_pk == Employee.id)
        .filter(Recommendation.dataset_id == dataset_id)
        .order_by(Recommendation.created_at.desc(), Recommendation.id.desc())
        .all()
    )

    if not rows:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="El dataset aún no tiene planes de retención para exportar.",
        )

    csv_rows: list[list[Any]] = [
        [
            employee_id,
            rec.status,
            _format_utc_iso(rec.created_at),
            _format_plan_text(rec.plan),
            rec.comment or "",
        ]
        for rec, employee_id in rows
    ]

    user_id = current_user.id
    user_role = current_user.role
    record_audit(
        db,
        action="exports.plans_csv",
        user_id=user_id,
        user_role=user_role,
        resource=f"dataset:{dataset_id}",
        detail=f"Planes exportados: {len(csv_rows)}",
        commit=True,
    )

    logger.info(
        "Planes de retención exportados: dataset_id=%d, rows=%d, user_id=%d",
        dataset_id,
        len(csv_rows),
        user_id,
    )

    filename = f"planes_dataset_{dataset_id}.csv"
    return StreamingResponse(
        _iter_csv_bytes(PLANS_CSV_HEADERS, csv_rows),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
