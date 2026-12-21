"""Genera y valida el plan de retención (HU16, HU17, HU18)."""
from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path

from retencion.data.prepare import ROOT
from retencion.llm.client import LLMClient
from retencion.llm.schema import DISCLAIMER, NIVEL_ALTO, SENSITIVE_VARS, is_actionable
from retencion.llm.validate import validate_response

DEFAULT_PROMPT = "plan_retencion_v1"


class NoEnRiesgo(ValueError):
    """La probabilidad no supera el umbral: no se genera plan."""


class SinFactoresAccionables(ValueError):
    """Ninguno de los factores principales es accionable; no hay qué proponer."""


class PlanGenerationError(RuntimeError):
    def __init__(self, errors: list[str], raw_responses: list[str]):
        super().__init__("No se pudo generar un plan válido")
        self.errors = errors
        self.raw_responses = raw_responses


@dataclass
class PlanResult:
    plan: dict                      # plan final, con el formato de docs/api.md §5
    prompt_version: str
    llm_model: str
    attempts: int
    raw_responses: list[str] = field(default_factory=list)
    prompt: str = ""                # último prompt enviado (trazabilidad)


def prompts_dir() -> Path:
    return Path(os.environ.get("PROMPTS_DIR", ROOT / "prompts"))


def load_prompt(version: str = DEFAULT_PROMPT) -> str:
    return (prompts_dir() / f"{version}.txt").read_text(encoding="utf-8")


def nivel_riesgo(probability: float, high_threshold: float = NIVEL_ALTO) -> str:
    return "alto" if probability >= high_threshold else "medio"


def _plain(v):
    return v.item() if hasattr(v, "item") else v


def build_entrada(
    probability: float,
    threshold: float,
    factors: list[dict],
    high_threshold: float = NIVEL_ALTO,
) -> dict:
    """Entrada del prompt. Descarta atributos sensibles y calcula 'accionable' desde el código."""
    items = []
    for f in factors:
        var = f["variable"]
        if var in SENSITIVE_VARS:
            continue
        items.append({
            "variable": var,
            "nombre": f.get("factor", var),
            "valor_actual": _plain(f.get("valor")),
            "efecto": f.get("direccion", ""),
            "impacto_puntos": round(float(f.get("impacto", 0.0)) * 100, 1),
            "accionable": is_actionable(var),
        })
    return {
        "probabilidad_renuncia_pct": round(probability * 100),
        "umbral_pct": round(threshold * 100),
        "nivel_riesgo": nivel_riesgo(probability, high_threshold),
        "factores": items,
    }


def render_prompt(template: str, entrada: dict, errores: list[str] | None = None) -> str:
    corr = ""
    if errores:
        corr = ("\nTu respuesta anterior fue rechazada por estos motivos; corrígelos:\n- "
                + "\n- ".join(errores) + "\n")
    return (template.replace("{{ENTRADA}}", json.dumps(entrada, ensure_ascii=False, indent=2))
                    .replace("{{CORRECCIONES}}", corr))


def generate_plan(
    client: LLMClient,
    probability: float,
    threshold: float,
    factors: list[dict],
    prompt_version: str = DEFAULT_PROMPT,
    max_attempts: int = 2,
    high_threshold: float = NIVEL_ALTO,
) -> PlanResult:
    if probability < threshold:
        raise NoEnRiesgo(f"probabilidad {probability:.2f} < umbral {threshold:.2f}")
    entrada = build_entrada(probability, threshold, factors, high_threshold=high_threshold)
    if not any(f["accionable"] for f in entrada["factores"]):
        raise SinFactoresAccionables("ningún factor principal es accionable")

    template = load_prompt(prompt_version)
    raws: list[str] = []
    errors: list[str] = []
    correcciones: list[str] = []   # solo fallos de validación; los errores de red no se le dicen al modelo
    prompt = ""
    for attempt in range(1, max_attempts + 1):
        prompt = render_prompt(template, entrada, correcciones or None)
        try:
            text = client.complete(prompt)
        except Exception as e:  # red, cuota, modelo inexistente, tiempo de espera...
            raws.append("")
            errors = [f"Error al llamar al LLM: {type(e).__name__}: {str(e)[:300]}"]
            continue
        raws.append(text)
        plan, errors = validate_response(text, entrada)
        correcciones = errors
        if plan is not None:
            advertencias = list(plan.advertencias)
            if DISCLAIMER not in advertencias:
                advertencias.append(DISCLAIMER)
            final = {
                "resumen": plan.resumen,
                "nivel_riesgo": entrada["nivel_riesgo"],
                "acciones": [a.model_dump() for a in plan.acciones],
                "advertencias": advertencias,
            }
            return PlanResult(final, prompt_version, client.model, attempt, raws, prompt)
    raise PlanGenerationError(errors, raws)
