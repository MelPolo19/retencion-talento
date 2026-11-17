"""Esquema del plan y listas de factores (fuente: docs/api.md, sección 5)."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

# Factores sobre los que RR. HH. puede intervenir.
ACTIONABLE = frozenset({
    "OverTime", "StockOptionLevel", "MonthlyIncome", "PercentSalaryHike", "JobInvolvement",
    "JobSatisfaction", "EnvironmentSatisfaction", "WorkLifeBalance", "RelationshipSatisfaction",
    "TrainingTimesLastYear", "YearsSinceLastPromotion", "BusinessTravel", "DistanceFromHome",
})
# Atributos sensibles: nunca entran al prompt ni al plan.
SENSITIVE_VARS = frozenset({"Age", "Gender", "MaritalStatus"})

# A partir de esta probabilidad el nivel es "alto"; entre el umbral y este valor, "medio".
NIVEL_ALTO = 0.40

DISCLAIMER = "Es una estimación estadística; la decisión final es de RR. HH."

Prioridad = Literal["alta", "media", "baja"]
Plazo = Literal["30 dias", "60 dias", "90 dias"]


def is_actionable(variable: str) -> bool:
    return variable in ACTIONABLE


class Accion(BaseModel):
    model_config = ConfigDict(extra="ignore")
    factor: str
    accion: str = Field(min_length=10, max_length=400)
    prioridad: Prioridad
    plazo: Plazo
    justificacion: str = Field(min_length=10, max_length=400)


class PlanLLM(BaseModel):
    """Lo que devuelve el LLM. `nivel_riesgo` lo agrega el código, no el modelo."""
    model_config = ConfigDict(extra="ignore")
    resumen: str = Field(min_length=20, max_length=700)
    acciones: list[Accion] = Field(min_length=1, max_length=5)
    advertencias: list[str] = Field(default_factory=list, max_length=5)
