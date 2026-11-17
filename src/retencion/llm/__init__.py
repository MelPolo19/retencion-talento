"""Módulo LLM (HU16–HU18): plan de retención con Gemini, validado por código."""
from retencion.llm.generate import (  # noqa: F401
    NoEnRiesgo,
    PlanGenerationError,
    PlanResult,
    SinFactoresAccionables,
    generate_plan,
)
from retencion.llm.schema import is_actionable  # noqa: F401
