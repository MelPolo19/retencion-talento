"""
Esquemas Pydantic v2 para validación de entrada y serialización de salida.
Las contraseñas nunca se devuelven en las respuestas.
"""
from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal, Optional

from pydantic import BaseModel, EmailStr, Field, StringConstraints, model_validator

PASSWORD_MIN_LENGTH = 10
PASSWORD_MAX_LENGTH = 128

NameStr = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=200),
]

PasswordStr = Annotated[
    str,
    StringConstraints(min_length=PASSWORD_MIN_LENGTH, max_length=PASSWORD_MAX_LENGTH),
]


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------

class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=PASSWORD_MAX_LENGTH)


class TokenResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    role: str
    name: str


class MeResponse(BaseModel):
    id: int
    email: str
    name: str
    role: str

    model_config = {"from_attributes": True}


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=PASSWORD_MAX_LENGTH)
    new_password: PasswordStr


# ---------------------------------------------------------------------------
# Users
# ---------------------------------------------------------------------------

class UserCreate(BaseModel):
    email: EmailStr
    name: NameStr
    password: PasswordStr = Field(
        description=f"Mínimo {PASSWORD_MIN_LENGTH}, máximo {PASSWORD_MAX_LENGTH} caracteres",
    )
    role: Literal["admin", "rrhh"] = "rrhh"


class UserPatch(BaseModel):
    name: Optional[NameStr] = None
    role: Optional[Literal["admin", "rrhh"]] = None
    active: Optional[bool] = None
    password: Optional[PasswordStr] = None

    @model_validator(mode="before")
    @classmethod
    def reject_nulls(cls, data: Any) -> Any:
        if isinstance(data, dict):
            for field in ("name", "role", "active", "password"):
                if field in data and data[field] is None:
                    raise ValueError(f"El campo '{field}' no puede ser null.")
        return data


class UserResponse(BaseModel):
    id: int
    email: str
    name: str
    role: str
    active: bool
    created_at: datetime

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Datasets y Employees (HU06–HU07)
# ---------------------------------------------------------------------------

class DatasetUploadResponse(BaseModel):
    id: int
    filename: str
    rows: int
    created_at: datetime
    warnings: list[str]

    model_config = {"from_attributes": True}


class DatasetSyncResponse(BaseModel):
    dataset_id: int
    filename: str
    total_rows: int
    created: int
    updated: int
    unchanged_existing: int
    warnings: list[str]


class DatasetListItem(BaseModel):
    id: int
    filename: str
    rows: int
    created_at: datetime
    predicted: bool = False
    at_risk_count: Optional[int] = None

    model_config = {"from_attributes": True}


class EmployeeListItem(BaseModel):
    employee_id: int
    job_role: str
    department: str
    probability: Optional[float] = None
    at_risk: Optional[bool] = None
    risk_level: Optional[Literal["bajo", "medio", "alto"]] = None
    confidence: Optional[Literal["alta", "media", "baja"]] = None

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Predicciones y Riesgo (HU13, HU15)
# ---------------------------------------------------------------------------

class PredictionResponse(BaseModel):
    dataset_id: int
    employees: int
    at_risk: int
    model_version: str
    threshold: float


class FactorItem(BaseModel):
    factor: str
    variable: str
    valor: Any
    impacto: float
    direccion: str
    actionable: bool


class EmployeeRiskDetailResponse(BaseModel):
    employee_id: int
    dataset_id: int
    department: Optional[str] = None
    job_role: Optional[str] = None
    probability: float
    threshold: float
    high_risk_threshold: float = 0.40
    at_risk: bool
    risk_level: Literal["bajo", "medio", "alto"] = "bajo"
    confidence: Literal["alta", "media", "baja"] = "media"
    model_version: str
    factors: list[FactorItem]


class ModelInfoResponse(BaseModel):
    version: str
    threshold: float
    high_risk_threshold: float = 0.40
    variant: Optional[str] = None
    trained_at: Optional[str] = None


# ---------------------------------------------------------------------------
# Auditoría y trazabilidad (HU27)
# ---------------------------------------------------------------------------

class AuditLogItem(BaseModel):
    id: int
    user_id: Optional[int] = None
    user_name: Optional[str] = None
    user_email: Optional[str] = None
    user_role: Optional[str] = None
    action: str
    resource: Optional[str] = None
    outcome: Literal["ok", "denied", "error"]
    detail: Optional[str] = None
    created_at: datetime


class AuditLogListResponse(BaseModel):
    total: int
    items: list[AuditLogItem]


# ---------------------------------------------------------------------------
# Historial por empleado entre cargas (HU23)
# ---------------------------------------------------------------------------

class EmployeeEvaluationHistoryItem(BaseModel):
    prediction_id: int
    dataset_id: int
    dataset_filename: str
    department: str
    job_role: str
    probability: float
    threshold: float
    at_risk: bool
    model_version: str
    evaluated_at: datetime


class EmployeePlanHistoryItem(BaseModel):
    id: int
    dataset_id: int
    dataset_filename: str
    status: Literal["pendiente", "aplicado", "descartado"]
    comment: Optional[str] = None
    prompt_version: str
    llm_model: str
    created_at: datetime
    resumen: str
    nivel_riesgo: Literal["alto", "medio"]
    acciones: list[dict[str, Any]]
    advertencias: list[str]


class EmployeeHistoryResponse(BaseModel):
    employee_id: int
    latest_department: Optional[str] = None
    latest_job_role: Optional[str] = None
    evaluations: list[EmployeeEvaluationHistoryItem]
    plans: list[EmployeePlanHistoryItem]


# ---------------------------------------------------------------------------
# Parámetros generales del sistema (HU26)
# ---------------------------------------------------------------------------

class SystemSettingsResponse(BaseModel):
    risk_threshold: float
    risk_threshold_default: float
    risk_threshold_is_custom: bool
    high_risk_threshold: float
    high_risk_threshold_default: float
    high_risk_threshold_is_custom: bool
    max_csv_rows: int
    max_csv_rows_default: int
    max_csv_rows_is_custom: bool
    updated_at: Optional[datetime] = None
    updated_by_name: Optional[str] = None


class SystemSettingsUpdate(BaseModel):
    risk_threshold: Optional[float] = Field(default=None, ge=0.05, le=0.95)
    high_risk_threshold: Optional[float] = Field(default=None, ge=0.10, le=0.98)
    max_csv_rows: Optional[int] = Field(default=None, ge=100, le=5000)
