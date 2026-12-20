"""
Script de medición de desempeño y calidad de planes de retención (Sprint 4).

Ejecuta mediciones de latencia sobre la API ya levantada y verifica las reglas
de calidad de los planes generados con el LLM, produciendo un resumen en consola,
un informe Markdown (desempeno_sprint4.md) y un CSV (desempeno_sprint4.csv).

Credenciales: nunca en código ni en archivos. Se leen de MEDIR_EMAIL y
MEDIR_PASSWORD o se solicitan de forma interactiva (getpass para contraseña).
"""
from __future__ import annotations

import argparse
import csv
import getpass
import io
import math
import os
import platform
import re
import statistics
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence
from urllib.parse import urlsplit, urlunsplit

import httpx

DEFAULT_BASE_URL = "http://localhost:8000/api/v1"
DEFAULT_REPETICIONES = 3
DEFAULT_REP_RAPIDAS = 10
DEFAULT_PLANES = 10
MAX_PLANES = 25
DEFAULT_SALIDA = "reports"
REQUEST_TIMEOUT_SECONDS = 90.0
LLM_DELAY_SECONDS = 1.0
RISK_DETAIL_SAMPLE_SIZE = 20
NIVEL_ALTO_THRESHOLD = 0.40

VALID_PRIORIDADES = frozenset({"alta", "media", "baja"})
VALID_PLAZOS = frozenset({"30 dias", "60 dias", "90 dias"})

# Variables accionables definidas en docs/api.md (sección 5).
ACTIONABLE_VARIABLES = frozenset({
    "OverTime",
    "StockOptionLevel",
    "MonthlyIncome",
    "PercentSalaryHike",
    "JobInvolvement",
    "JobSatisfaction",
    "EnvironmentSatisfaction",
    "WorkLifeBalance",
    "RelationshipSatisfaction",
    "TrainingTimesLastYear",
    "YearsSinceLastPromotion",
    "BusinessTravel",
    "DistanceFromHome",
})

TRACKED_PLAN_STATUS_CODES: tuple[int, ...] = (201, 409, 422, 502, 503)

# Términos sensibles prohibidos en cualquier texto del plan (regla 4e).
# Usa límites de letras para evitar falsos positivos (ej. "antigüedad", "generó").
_SENSITIVE_PATTERN = re.compile(
    r"(?<![A-Za-zÀ-ÿ])(?:age|gender|maritalstatus|edad(?:es)?|g[eé]nero|estado\s+civil)(?![A-Za-zÀ-ÿ])",
    re.IGNORECASE,
)

# Promesas de resultado prohibidas en el resumen del plan (regla 4f).
# Detecta "retendrá", "garantiza", "asegura" (y variantes flexivas de promesa),
# sin marcar infinitivos legítimos como "garantizar el seguimiento".
_PROMISE_PATTERN = re.compile(
    r"(?<![A-Za-zÀ-ÿ])(?:retendr[aá]n?|garantiza(?:r[aá])?n?|asegura(?:r[aá])?n?)(?![A-Za-zÀ-ÿ])",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class LatencyStats:
    """Estadísticas descriptivas de latencia en milisegundos."""

    n: int
    min_ms: float | None
    median_ms: float | None
    mean_ms: float | None
    p95_ms: float | None
    max_ms: float | None


@dataclass(frozen=True)
class OperationMeasurement:
    """Resultado consolidado de latencias para una operación de la API."""

    operacion: str
    stats: LatencyStats
    notas: str = ""


@dataclass(frozen=True)
class FactorFinding:
    """Detalle de un factor que falló (d1) o quedó fuera del top-5 en (d2)."""

    factor: str
    regla: str  # "d1" o "d2"
    motivo: str


@dataclass(frozen=True)
class FailedPlanAttempt:
    """Registro saneado de un intento fallido de POST /employees/{id}/recommendation."""

    employee_id: int
    status_code: int | str
    detail: str


@dataclass(frozen=True)
class PlanQualityResult:
    """Resultado de las verificaciones de calidad sobre un plan generado.

    Solo (a), (b), (c), (d1), (e) y (f) cuentan para `is_valid`.
    (d2) es informativa: verifica si cada factor aparece en el top-5 mostrado
    por GET /employees/{id}/risk (diferencia entre dos cálculos SHAP independientes,
    verificada como determinista).
    """

    nivel_riesgo_ok: bool
    acciones_count_ok: bool
    prioridad_plazo_ok: bool
    factores_accionables_ok: bool  # (d1): pertenece a ACTIONABLE_VARIABLES de docs/api.md
    factores_en_top5_ok: bool  # (d2) informativa: aparece en los 5 factores mostrados por GET /risk
    sin_sensibles_ok: bool
    sin_promesas_ok: bool
    sensitive_hits: list[str] = field(default_factory=list)
    promise_hits: list[str] = field(default_factory=list)
    non_actionable_factors: list[str] = field(default_factory=list)
    out_of_top5_factors: list[str] = field(default_factory=list)
    shown_top5_factors: list[str] = field(default_factory=list)
    factor_findings: list[FactorFinding] = field(default_factory=list)

    @property
    def is_valid(self) -> bool:
        return (
            self.nivel_riesgo_ok
            and self.acciones_count_ok
            and self.prioridad_plazo_ok
            and self.factores_accionables_ok
            and self.sin_sensibles_ok
            and self.sin_promesas_ok
        )


@dataclass(frozen=True)
class EvaluatedPlan:
    """Identificación anónima y resultado de calidad de un plan evaluado."""

    employee_id: int
    recommendation_id: int | None
    quality: PlanQualityResult


# ---------------------------------------------------------------------------
# Funciones puras (sin llamadas a red)
# ---------------------------------------------------------------------------


def sanitize_base_url(base_url: str) -> str:
    """Normaliza la URL base y elimina posibles credenciales incrustadas."""
    raw = base_url.strip().rstrip("/")
    parsed = urlsplit(raw)
    if not parsed.scheme or not parsed.netloc:
        return raw
    host = parsed.hostname or ""
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    netloc = f"{host}:{parsed.port}" if parsed.port is not None else host
    return urlunsplit((parsed.scheme, netloc, parsed.path.rstrip("/"), "", ""))


def build_health_url(base_url: str) -> str:
    """Construye la URL del endpoint /health (expuesto en la raíz, sin /api/v1)."""
    clean = base_url.strip().rstrip("/")
    parsed = urlsplit(clean)
    path = parsed.path.rstrip("/")
    if path.endswith("/api/v1"):
        root_path = path[: -len("/api/v1")]
    else:
        root_path = ""
    health_path = f"{root_path}/health"
    return urlunsplit((parsed.scheme, parsed.netloc, health_path, "", ""))


def percentile(sorted_values: Sequence[float], p: float) -> float:
    """Calcula el percentil p (0-100) usando interpolación lineal sobre una lista ordenada."""
    if not sorted_values:
        raise ValueError("No se puede calcular el percentil de una secuencia vacía.")
    if not 0.0 <= p <= 100.0:
        raise ValueError("El percentil debe estar entre 0 y 100.")
    n = len(sorted_values)
    if n == 1:
        return float(sorted_values[0])
    pos = (p / 100.0) * (n - 1)
    lo = math.floor(pos)
    hi = math.ceil(pos)
    if lo == hi:
        return float(sorted_values[lo])
    weight = pos - lo
    return float(sorted_values[lo] + weight * (sorted_values[hi] - sorted_values[lo]))


def compute_stats(durations_ms: Sequence[float]) -> LatencyStats:
    """Calcula n, mínimo, mediana, promedio, p95 y máximo en milisegundos."""
    values = [float(v) for v in durations_ms]
    n = len(values)
    if n == 0:
        return LatencyStats(
            n=0,
            min_ms=None,
            median_ms=None,
            mean_ms=None,
            p95_ms=None,
            max_ms=None,
        )
    ordered = sorted(values)
    return LatencyStats(
        n=n,
        min_ms=ordered[0],
        median_ms=float(statistics.median(ordered)),
        mean_ms=sum(ordered) / n,
        p95_ms=percentile(ordered, 95.0),
        max_ms=ordered[-1],
    )


def format_ms(value: float | None) -> str:
    """Formatea un valor en milisegundos con dos decimales o guion si falta."""
    if value is None:
        return "—"
    return f"{value:.2f}"


def expected_nivel_riesgo(probability: float, threshold: float) -> str | None:
    """Regla de nivel_riesgo: 'alto' si prob >= 0.40, 'medio' entre umbral y 0.40."""
    if probability < threshold:
        return None
    if probability >= NIVEL_ALTO_THRESHOLD:
        return "alto"
    return "medio"


def collect_plan_texts(plan: Mapping[str, Any]) -> list[str]:
    """Reúne todos los campos textuales relevantes del plan para inspeccionarlos."""
    texts: list[str] = []
    for key in ("resumen", "nivel_riesgo"):
        value = plan.get(key)
        if isinstance(value, str):
            texts.append(value)

    advertencias = plan.get("advertencias")
    if isinstance(advertencias, list):
        for item in advertencias:
            if isinstance(item, str):
                texts.append(item)

    acciones = plan.get("acciones")
    if isinstance(acciones, list):
        for accion in acciones:
            if isinstance(accion, Mapping):
                for key in ("factor", "accion", "prioridad", "plazo", "justificacion"):
                    value = accion.get(key)
                    if isinstance(value, str):
                        texts.append(value)
    return texts


def find_sensitive_terms(texts: Iterable[str]) -> list[str]:
    """Detecta menciones a Age, Gender, MaritalStatus, edad, género, genero o estado civil."""
    hits: list[str] = []
    seen: set[str] = set()
    for text in texts:
        if not isinstance(text, str):
            continue
        for match in _SENSITIVE_PATTERN.finditer(text):
            token = match.group(0)
            key = token.lower()
            if key not in seen:
                seen.add(key)
                hits.append(token)
    return hits


def find_promise_terms(resumen: str) -> list[str]:
    """Detecta promesas de resultado en el resumen ('retendrá', 'garantiza', 'asegura')."""
    if not isinstance(resumen, str):
        return []
    hits: list[str] = []
    seen: set[str] = set()
    for match in _PROMISE_PATTERN.finditer(resumen):
        token = match.group(0)
        key = token.lower()
        if key not in seen:
            seen.add(key)
            hits.append(token)
    return hits


def extract_employee_factor_variables(
    employee_factors: Sequence[Mapping[str, Any] | str],
) -> list[str]:
    """Extrae los nombres de variable presentes en los factores SHAP del empleado (en orden)."""
    variables: list[str] = []
    seen: set[str] = set()
    for item in employee_factors:
        var: str | None = None
        if isinstance(item, str) and item.strip():
            var = item.strip()
        elif isinstance(item, Mapping):
            raw_var = item.get("variable")
            if isinstance(raw_var, str) and raw_var.strip():
                var = raw_var.strip()
        if var is not None and var not in seen:
            seen.add(var)
            variables.append(var)
    return variables


def parse_employee_ids_from_plans_csv(csv_text: str) -> list[int]:
    """Extrae los employee_id únicos de la exportación CSV de planes en orden de aparición."""
    cleaned = csv_text.lstrip("\ufeff")
    reader = csv.DictReader(io.StringIO(cleaned))
    ids: list[int] = []
    seen: set[int] = set()
    for row in reader:
        raw = row.get("employee_id")
        if raw is None:
            continue
        token = str(raw).strip().lstrip("'")
        if not token:
            continue
        try:
            emp_id = int(token)
        except ValueError:
            continue
        if emp_id not in seen:
            seen.add(emp_id)
            ids.append(emp_id)
    return ids


def select_risk_sample(
    employees: Sequence[Mapping[str, Any]],
    rep_rapidas: int,
    min_sample: int = RISK_DETAIL_SAMPLE_SIZE,
) -> list[dict[str, Any]]:
    """Selecciona empleados para medir GET /employees/{id}/risk respetando rep_rapidas."""
    if not employees:
        return []
    total = len(employees)
    target = max(min(min_sample, total), max(1, rep_rapidas))
    return [dict(employees[idx % total]) for idx in range(target)]


def verify_plan_quality(
    plan: Mapping[str, Any],
    probability: float,
    threshold: float,
    employee_factors: Sequence[Mapping[str, Any] | str],
) -> PlanQualityResult:
    """Aplica las verificaciones automáticas (a)-(f) con (d1) y (d2) separadas.

    Regla real del backend (`retencion.llm.generate.build_entrada` +
    `retencion.llm.validate.check_semantics`): cada acción debe usar una variable
    accionable presente en los 5 factores SHAP calculados durante POST /recommendation.
    (d1) verifica pertenencia a `ACTIONABLE_VARIABLES` de docs/api.md (cuenta para plan válido).
    (d2) compara contra el top-5 devuelto por GET /employees/{id}/risk (diferencia entre dos
    cálculos SHAP independientes; cálculo verificado como determinista).
    """
    # (a) nivel_riesgo coherente con probabilidad y umbral
    expected = expected_nivel_riesgo(probability, threshold)
    nivel_riesgo_ok = expected is not None and plan.get("nivel_riesgo") == expected

    # (b) entre 1 y 5 acciones
    raw_acciones = plan.get("acciones")
    acciones_list = (
        [a for a in raw_acciones if isinstance(a, Mapping)]
        if isinstance(raw_acciones, list)
        else []
    )
    acciones_all_dicts = (
        isinstance(raw_acciones, list) and len(acciones_list) == len(raw_acciones)
    )
    acciones_count_ok = acciones_all_dicts and 1 <= len(acciones_list) <= 5

    # (c) prioridad en alta|media|baja y plazo en "30 dias"|"60 dias"|"90 dias"
    prioridad_plazo_ok = (
        acciones_all_dicts
        and len(acciones_list) > 0
        and all(
            a.get("prioridad") in VALID_PRIORIDADES and a.get("plazo") in VALID_PLAZOS
            for a in acciones_list
        )
    )

    # (d1) factor en ACTIONABLE_VARIABLES y (d2) factor en top-5 mostrado por GET /risk
    shown_top5 = extract_employee_factor_variables(employee_factors)
    shown_top5_set = set(shown_top5)
    non_actionable: list[str] = []
    out_of_top5: list[str] = []
    findings: list[FactorFinding] = []
    seen_d1: set[str] = set()
    seen_d2: set[str] = set()

    if acciones_all_dicts and len(acciones_list) > 0:
        for accion in acciones_list:
            factor = accion.get("factor")
            factor_str = str(factor) if factor is not None else "<vacío>"
            is_valid_actionable = isinstance(factor, str) and factor in ACTIONABLE_VARIABLES
            is_in_shown_top5 = isinstance(factor, str) and factor in shown_top5_set

            if not is_valid_actionable and factor_str not in seen_d1:
                seen_d1.add(factor_str)
                non_actionable.append(factor_str)
                findings.append(
                    FactorFinding(
                        factor=factor_str,
                        regla="d1",
                        motivo="no pertenece a las variables accionables de docs/api.md",
                    )
                )

            if not is_in_shown_top5 and factor_str not in seen_d2:
                seen_d2.add(factor_str)
                out_of_top5.append(factor_str)
                if is_valid_actionable:
                    motivo = (
                        "acción sobre un factor fuera del top-5 mostrado por GET /employees/{id}/risk "
                        "(variable accionable válida; diferencia entre dos cálculos SHAP independientes)"
                    )
                else:
                    motivo = (
                        "acción sobre un factor fuera del top-5 mostrado por GET /employees/{id}/risk "
                        "y no accionable en docs/api.md"
                    )
                findings.append(
                    FactorFinding(
                        factor=factor_str,
                        regla="d2",
                        motivo=motivo,
                    )
                )

        factores_accionables_ok = len(non_actionable) == 0
        factores_en_top5_ok = len(out_of_top5) == 0
    else:
        factores_accionables_ok = False
        factores_en_top5_ok = False

    # (e) ningún texto del plan contiene atributos sensibles
    sensitive_hits = find_sensitive_terms(collect_plan_texts(plan))
    sin_sensibles_ok = len(sensitive_hits) == 0

    # (f) el resumen no promete resultados
    resumen = plan.get("resumen")
    promise_hits = find_promise_terms(resumen) if isinstance(resumen, str) else []
    sin_promesas_ok = isinstance(resumen, str) and len(promise_hits) == 0

    return PlanQualityResult(
        nivel_riesgo_ok=nivel_riesgo_ok,
        acciones_count_ok=acciones_count_ok,
        prioridad_plazo_ok=prioridad_plazo_ok,
        factores_accionables_ok=factores_accionables_ok,
        factores_en_top5_ok=factores_en_top5_ok,
        sin_sensibles_ok=sin_sensibles_ok,
        sin_promesas_ok=sin_promesas_ok,
        sensitive_hits=sensitive_hits,
        promise_hits=promise_hits,
        non_actionable_factors=non_actionable,
        out_of_top5_factors=out_of_top5,
        shown_top5_factors=shown_top5,
        factor_findings=findings,
    )


def summarize_plan_quality(results: Sequence[PlanQualityResult]) -> dict[str, Any]:
    """Calcula porcentajes por verificación (a-f con d1), informativa d2 y total de válidos."""
    total = len(results)
    checks = {
        "a_nivel_riesgo": sum(1 for r in results if r.nivel_riesgo_ok),
        "b_cantidad_acciones": sum(1 for r in results if r.acciones_count_ok),
        "c_prioridad_plazo": sum(1 for r in results if r.prioridad_plazo_ok),
        "d1_factores_accionables": sum(1 for r in results if r.factores_accionables_ok),
        "e_sin_sensibles": sum(1 for r in results if r.sin_sensibles_ok),
        "f_sin_promesas": sum(1 for r in results if r.sin_promesas_ok),
    }
    d2_ok = sum(1 for r in results if r.factores_en_top5_ok)
    validos = sum(1 for r in results if r.is_valid)

    def _pct(count: int) -> float:
        return (count / total * 100.0) if total > 0 else 0.0

    return {
        "total": total,
        "validos": validos,
        "validos_pct": _pct(validos),
        "checks": {
            key: {"cumplen": count, "pct": _pct(count)}
            for key, count in checks.items()
        },
        "informative_checks": {
            "d2_factores_en_top5": {
                "cumplen": d2_ok,
                "fuera_top5": total - d2_ok,
                "pct": _pct(d2_ok),
            }
        },
    }


_SECRET_REDACTION_PATTERN = re.compile(
    r"(?:Bearer\s+[A-Za-z0-9._\-]+|AIza[0-9A-Za-z_\-]{10,}|sk-[A-Za-z0-9_\-]{10,}|(?:api[_-]?key|token|password|secret)\s*[=:]\s*\S+)",
    re.IGNORECASE,
)


def sanitize_error_detail(message: str, max_len: int = 200) -> str:
    """Limpia un mensaje de error de la API para el informe Markdown sin claves ni datos sensibles."""
    cleaned = " ".join(str(message).split())
    cleaned = _SECRET_REDACTION_PATTERN.sub("[redactado]", cleaned)
    cleaned = _SENSITIVE_PATTERN.sub("[redactado]", cleaned)
    cleaned = cleaned.replace("|", "/")
    if not cleaned:
        return "Sin detalle en la respuesta"
    if len(cleaned) > max_len:
        return cleaned[: max_len - 1].rstrip() + "…"
    return cleaned


def extract_error_detail(response: Any | None, error_kind: str | None = None) -> str:
    """Extrae el campo detail/message de una respuesta HTTP fallida o describe el fallo de red."""
    if error_kind == "timeout":
        return f"Tiempo de espera agotado (> {int(REQUEST_TIMEOUT_SECONDS)} s)"
    if error_kind is not None:
        return sanitize_error_detail(f"Error de red ({error_kind})")
    if response is None:
        return "Sin respuesta del servidor"

    payload: Any = None
    try:
        payload = response.json()
    except Exception:
        payload = None

    if isinstance(payload, Mapping):
        detail = payload.get("detail")
        if isinstance(detail, str) and detail.strip():
            return sanitize_error_detail(detail)
        if isinstance(detail, list) and detail:
            parts: list[str] = []
            for item in detail[:3]:
                if isinstance(item, Mapping):
                    msg = item.get("msg")
                    loc = item.get("loc")
                    loc_str = ".".join(str(p) for p in loc) if isinstance(loc, list) else ""
                    if isinstance(msg, str) and msg.strip():
                        parts.append(f"{loc_str}: {msg.strip()}" if loc_str else msg.strip())
                elif isinstance(item, str) and item.strip():
                    parts.append(item.strip())
            if parts:
                return sanitize_error_detail("; ".join(parts))
        for key in ("message", "error"):
            value = payload.get(key)
            if isinstance(value, str) and value.strip():
                return sanitize_error_detail(value)

    return "Sin detalle en la respuesta"


def record_failed_plan_attempt(
    employee_id: int,
    response: Any | None,
    error_kind: str | None = None,
) -> FailedPlanAttempt | None:
    """Construye un `FailedPlanAttempt` si el intento de POST /recommendation no devolvió 201."""
    if error_kind == "timeout":
        return FailedPlanAttempt(
            employee_id=employee_id,
            status_code="timeout",
            detail=extract_error_detail(None, "timeout"),
        )
    if error_kind is not None or response is None:
        return FailedPlanAttempt(
            employee_id=employee_id,
            status_code="error_red",
            detail=extract_error_detail(response, error_kind or "RequestError"),
        )
    if int(response.status_code) == 201:
        return None
    return FailedPlanAttempt(
        employee_id=employee_id,
        status_code=int(response.status_code),
        detail=extract_error_detail(response, None),
    )


def summarize_plan_status_codes(status_codes: Sequence[int | str]) -> dict[str, Any]:
    """Resume los códigos de respuesta (201, 409, 422, 502, 503), timeouts y tasa de éxito."""
    counts: dict[str, int] = {str(code): 0 for code in TRACKED_PLAN_STATUS_CODES}
    counts["timeout"] = 0
    counts["otros"] = 0

    for item in status_codes:
        if item == "timeout":
            counts["timeout"] += 1
        elif isinstance(item, int) and item in TRACKED_PLAN_STATUS_CODES:
            counts[str(item)] += 1
        else:
            counts["otros"] += 1

    total = len(status_codes)
    success = counts["201"]
    tasa_exito_pct = (success / total * 100.0) if total > 0 else 0.0
    return {
        "total": total,
        "counts": counts,
        "tasa_exito_pct": tasa_exito_pct,
    }


def render_markdown_report(
    *,
    generated_at: str,
    base_url: str,
    dataset_id: int,
    employees_count: int | None,
    at_risk_count: int | None,
    model_info: Mapping[str, Any],
    environment: Mapping[str, str],
    measurements: Sequence[OperationMeasurement],
    plan_status_summary: Mapping[str, Any],
    plan_quality_summary: Mapping[str, Any],
    evaluated_plans: Sequence[EvaluatedPlan],
    failed_plan_attempts: Sequence[FailedPlanAttempt] = (),
    solo_evaluar: bool = False,
    repeticiones: int = DEFAULT_REPETICIONES,
    rep_rapidas: int = DEFAULT_REP_RAPIDAS,
) -> str:
    """Genera el informe completo en Markdown sin credenciales, tokens ni datos de contacto."""
    safe_url = sanitize_base_url(base_url)
    model_version = model_info.get("version") or "No expuesta"
    model_threshold = model_info.get("threshold")
    model_variant = model_info.get("variant")
    model_trained_at = model_info.get("trained_at")
    modo_label = (
        "Solo evaluación de planes existentes (`--solo-evaluar`, sin llamadas a Gemini)"
        if solo_evaluar
        else "Completo (generación y evaluación de planes)"
    )

    lines: list[str] = [
        "# Informe de medición de desempeño y calidad de planes (Sprint 4)",
        "",
        "## 1. Contexto y entorno de ejecución",
        "",
        "| Campo | Valor |",
        "|---|---|",
        f"| Fecha (UTC) | {generated_at} |",
        f"| URL base medida | `{safe_url}` |",
        f"| Modo de ejecución | {modo_label} |",
        f"| Repeticiones (pesadas / rápidas) | {repeticiones} / {rep_rapidas} |",
        f"| Dataset ID | {dataset_id} |",
        f"| Cantidad de empleados | {employees_count if employees_count is not None else 'No disponible'} |",
        f"| Empleados en riesgo elevado | {at_risk_count if at_risk_count is not None else 'No disponible'} |",
        f"| Versión del modelo | {model_version} |",
    ]
    if model_threshold is not None:
        lines.append(f"| Umbral del modelo | {float(model_threshold):.4f} |")
    if model_variant:
        lines.append(f"| Variante del modelo | {model_variant} |")
    if model_trained_at:
        lines.append(f"| Entrenamiento del modelo | {model_trained_at} |")
    lines.extend([
        f"| Sistema operativo | {environment.get('os', 'Desconocido')} |",
        f"| Versión de Python | {environment.get('python', 'Desconocida')} |",
        "",
        "## 2. Tiempos de respuesta por operación",
        "",
        "> **Nota metodológica:** Se utiliza la **mediana** como valor de referencia del tiempo de respuesta típico. "
        "El primer request de una operación (especialmente `GET /health` o el primer llamado al servidor) puede incluir "
        "el costo de establecer la conexión inicial (resolución DNS/TCP), lo que eleva el máximo y el promedio.",
        "",
        "| Operación | n | Mín (ms) | Mediana (ms) [Ref.] | Promedio (ms) | P95 (ms) | Máx (ms) | Notas |",
        "|---|---:|---:|---:|---:|---:|---:|---|",
    ])

    for item in measurements:
        s = item.stats
        lines.append(
            f"| `{item.operacion}` | {s.n} | {format_ms(s.min_ms)} | {format_ms(s.median_ms)} "
            f"| {format_ms(s.mean_ms)} | {format_ms(s.p95_ms)} | {format_ms(s.max_ms)} | {item.notas} |"
        )

    lines.extend([
        "",
        "## 3. Códigos de respuesta del endpoint de planes (`POST /employees/{id}/recommendation`)",
        "",
    ])

    if solo_evaluar:
        lines.append(
            "Modo `--solo-evaluar` activo: no se realizaron llamadas a `POST /employees/{id}/recommendation` "
            "(0 llamadas a Gemini). Se evaluaron los planes ya almacenados en el dataset."
        )
    else:
        total_attempts = int(plan_status_summary["total"])
        counts = plan_status_summary["counts"]
        tasa_exito = float(plan_status_summary["tasa_exito_pct"])

        lines.extend([
            "| Resultado / Código HTTP | Cantidad | Porcentaje |",
            "|---|---:|---:|",
        ])

        status_labels = [
            ("201", "201 (Plan generado)"),
            ("409", "409 (No supera umbral)"),
            ("422", "422 (Sin factores accionables / validación)"),
            ("502", "502 (Error de generación LLM)"),
            ("503", "503 (Servicio IA no disponible)"),
            ("timeout", "Timeout (> 90 s)"),
            ("otros", "Otros códigos / errores de red"),
        ]
        for key, label in status_labels:
            qty = int(counts.get(key, 0))
            pct = (qty / total_attempts * 100.0) if total_attempts > 0 else 0.0
            lines.append(f"| {label} | {qty} | {pct:.1f}% |")

        lines.extend([
            f"| **Total de intentos** | **{total_attempts}** | **100.0%** |"
            if total_attempts > 0
            else "| **Total de intentos** | **0** | **0.0%** |",
            "",
            f"**Tasa de éxito (201 / intentos):** {tasa_exito:.1f}% ({counts.get('201', 0)}/{total_attempts})",
        ])

    if not solo_evaluar or failed_plan_attempts:
        lines.extend([
            "",
            "### Intentos fallidos",
            "",
        ])
        if failed_plan_attempts:
            lines.extend([
                "| employee_id | Código HTTP | Detalle / mensaje de error |",
                "|---:|:---:|---|",
            ])
            for attempt in failed_plan_attempts:
                safe_detail = sanitize_error_detail(attempt.detail)
                lines.append(
                    f"| {attempt.employee_id} | {attempt.status_code} | {safe_detail} |"
                )
        else:
            lines.append("No se registraron intentos fallidos.")

    lines.extend([
        "",
        "## 4. Calidad de los planes generados",
        "",
        "| Verificación | Cumplen | Evaluados | Porcentaje |",
        "|---|---:|---:|---:|",
    ])

    total_eval = int(plan_quality_summary["total"])
    checks = plan_quality_summary["checks"]
    check_labels = [
        ("a_nivel_riesgo", "(a) `nivel_riesgo` coherente (alto >= 0.40, medio entre umbral y 0.40)"),
        ("b_cantidad_acciones", "(b) Cantidad de acciones entre 1 y 5"),
        ("c_prioridad_plazo", "(c) `prioridad` en alta/media/baja y `plazo` en 30/60/90 dias"),
        ("d1_factores_accionables", "(d1) Cada factor pertenece a las variables accionables de `docs/api.md`"),
        ("e_sin_sensibles", "(e) Sin términos sensibles (Age, Gender, MaritalStatus, edad, género, estado civil)"),
        ("f_sin_promesas", "(f) Resumen sin promesas de resultado (retendrá, garantiza, asegura)"),
    ]
    for key, label in check_labels:
        entry = checks[key]
        lines.append(
            f"| {label} | {entry['cumplen']} | {total_eval} | {entry['pct']:.1f}% |"
        )

    validos = int(plan_quality_summary["validos"])
    validos_pct = float(plan_quality_summary["validos_pct"])
    lines.append(
        f"| **Total de planes válidos (cumplen a, b, c, d1, e, f)** | **{validos}** | **{total_eval}** | **{validos_pct:.1f}%** |"
    )

    d2_info = plan_quality_summary["informative_checks"]["d2_factores_en_top5"]
    lines.extend([
        "",
        "### Verificación informativa (d2) — no invalida el plan",
        "",
        "| Verificación informativa | Cumplen | Fuera del top-5 mostrado | Evaluados | Porcentaje |",
        "|---|---:|---:|---:|---:|",
        f"| (d2) Factores presentes en los 5 factores SHAP mostrados por `GET /employees/{{id}}/risk` "
        f"| {d2_info['cumplen']} | {d2_info['fuera_top5']} | {total_eval} | {d2_info['pct']:.1f}% |",
    ])

    if evaluated_plans:
        lines.extend([
            "",
            "### Detalle por identificador de empleado",
            "",
            "| employee_id | recommendation_id | (a) | (b) | (c) | (d1) | (d2)* | (e) | (f) | Válido |",
            "|---:|---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|",
        ])
        for item in evaluated_plans:
            q = item.quality
            rec_str = str(item.recommendation_id) if item.recommendation_id is not None else "—"
            mark = lambda ok: "Sí" if ok else "No"
            lines.append(
                f"| {item.employee_id} | {rec_str} | {mark(q.nivel_riesgo_ok)} "
                f"| {mark(q.acciones_count_ok)} | {mark(q.prioridad_plazo_ok)} "
                f"| {mark(q.factores_accionables_ok)} | {mark(q.factores_en_top5_ok)} "
                f"| {mark(q.sin_sensibles_ok)} | {mark(q.sin_promesas_ok)} | {mark(q.is_valid)} |"
            )
        lines.append("")
        lines.append(
            "_* `(d2)` es una verificación informativa (\"acción sobre un factor fuera del top-5 mostrado\"; diferencia entre dos cálculos SHAP independientes, verificada como determinista) y no cuenta para invalidar el plan._"
        )

    # Observaciones detalladas para planes con hallazgos en (d1) o (d2)
    plans_with_factor_findings = [
        item for item in evaluated_plans if item.quality.factor_findings
    ]
    if plans_with_factor_findings:
        lines.extend([
            "",
            "### Detalle de factores observados en (d1) / (d2)",
            "",
            "| employee_id | recommendation_id | Subverificación | Factor | Motivo | Top-5 mostrado (`GET /risk`) |",
            "|---:|---:|:---:|---|---|---|",
        ])
        for item in plans_with_factor_findings:
            rec_str = str(item.recommendation_id) if item.recommendation_id is not None else "—"
            shown_str = ", ".join(item.quality.shown_top5_factors) or "Sin datos"
            for finding in item.quality.factor_findings:
                lines.append(
                    f"| {item.employee_id} | {rec_str} | ({finding.regla}) | `{finding.factor}` "
                    f"| {finding.motivo} | `{shown_str}` |"
                )

    lines.append("")
    return "\n".join(lines)


def write_csv_report(path: Path, measurements: Sequence[OperationMeasurement]) -> None:
    """Escribe las mediciones de latencia en formato CSV UTF-8."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, mode="w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow([
            "operacion",
            "n",
            "min_ms",
            "mediana_ms",
            "promedio_ms",
            "p95_ms",
            "max_ms",
            "notas",
        ])
        for item in measurements:
            s = item.stats
            writer.writerow([
                item.operacion,
                s.n,
                "" if s.min_ms is None else f"{s.min_ms:.2f}",
                "" if s.median_ms is None else f"{s.median_ms:.2f}",
                "" if s.mean_ms is None else f"{s.mean_ms:.2f}",
                "" if s.p95_ms is None else f"{s.p95_ms:.2f}",
                "" if s.max_ms is None else f"{s.max_ms:.2f}",
                item.notas,
            ])


def render_console_summary(
    *,
    dataset_id: int,
    employees_count: int | None,
    model_version: str | None,
    measurements: Sequence[OperationMeasurement],
    plan_status_summary: Mapping[str, Any],
    plan_quality_summary: Mapping[str, Any],
    md_path: Path,
    csv_path: Path,
    solo_evaluar: bool = False,
) -> str:
    """Construye un resumen legible para consola (sin credenciales ni datos personales)."""
    lines: list[str] = [
        "",
        "=== Resumen de medición de desempeño (Sprint 4) ===",
        f"Dataset ID: {dataset_id} | Empleados: {employees_count if employees_count is not None else 'N/D'} | Modelo: {model_version or 'N/D'}",
        "Referencia: Mediana (ms). El primer request puede incluir el costo de establecer la conexión.",
        "",
        f"{'Operación':<46} {'n':>3} {'Mín':>9} {'Mediana':>9} {'Prom':>9} {'P95':>9} {'Máx':>9}",
        "-" * 99,
    ]
    for item in measurements:
        s = item.stats
        lines.append(
            f"{item.operacion:<46} {s.n:>3} {format_ms(s.min_ms):>9} {format_ms(s.median_ms):>9} "
            f"{format_ms(s.mean_ms):>9} {format_ms(s.p95_ms):>9} {format_ms(s.max_ms):>9}"
        )

    d2_info = plan_quality_summary["informative_checks"]["d2_factores_en_top5"]
    if solo_evaluar:
        planes_line = "Planes — modo --solo-evaluar (0 llamadas a Gemini; evaluando planes existentes)"
    else:
        counts = plan_status_summary["counts"]
        planes_line = (
            f"Planes — intentos: {plan_status_summary['total']}, tasa de éxito: {plan_status_summary['tasa_exito_pct']:.1f}% "
            f"(201={counts['201']}, 409={counts['409']}, 422={counts['422']}, "
            f"502={counts['502']}, 503={counts['503']}, timeout={counts['timeout']}, otros={counts['otros']})"
        )

    lines.extend([
        "",
        planes_line,
        f"Calidad — planes válidos (a,b,c,d1,e,f): {plan_quality_summary['validos']}/{plan_quality_summary['total']} "
        f"({plan_quality_summary['validos_pct']:.1f}%) | Informativa (d2 en top-5 mostrado): "
        f"{d2_info['cumplen']}/{plan_quality_summary['total']} ({d2_info['pct']:.1f}%)",
        "",
        f"Informe Markdown: {md_path}",
        f"Mediciones CSV:   {csv_path}",
    ])
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Interfaz de línea de comandos y cliente HTTP
# ---------------------------------------------------------------------------


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    """Analiza y valida los argumentos de línea de comandos."""
    parser = argparse.ArgumentParser(
        description="Mide latencias de la API y calidad de planes de retención (Sprint 4).",
    )
    parser.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help=f"URL base de la API (por defecto: {DEFAULT_BASE_URL}).",
    )
    source_group = parser.add_mutually_exclusive_group(required=True)
    source_group.add_argument(
        "--dataset-id",
        type=int,
        help="ID de un dataset ya cargado en el servidor.",
    )
    source_group.add_argument(
        "--csv",
        type=Path,
        help="Ruta a un archivo CSV para subirlo (POST /datasets) y medir la carga.",
    )
    parser.add_argument(
        "--repeticiones",
        type=int,
        default=DEFAULT_REPETICIONES,
        help=f"Repeticiones para operaciones pesadas (por defecto: {DEFAULT_REPETICIONES}).",
    )
    parser.add_argument(
        "--rep-rapidas",
        type=int,
        default=DEFAULT_REP_RAPIDAS,
        help=(
            "Repeticiones para operaciones rápidas: health, login, employees, export de planes y risk "
            f"(por defecto: {DEFAULT_REP_RAPIDAS})."
        ),
    )
    parser.add_argument(
        "--planes",
        type=int,
        default=DEFAULT_PLANES,
        help=f"Cantidad de empleados de riesgo elevado para generar planes (por defecto: {DEFAULT_PLANES}, máx: {MAX_PLANES}).",
    )
    parser.add_argument(
        "--solo-evaluar",
        action="store_true",
        help="Evalúa la calidad de los planes ya existentes del dataset sin generar nuevos (no llama a Gemini).",
    )
    parser.add_argument(
        "--salida",
        type=Path,
        default=Path(DEFAULT_SALIDA),
        help=f"Carpeta de salida para los reportes (por defecto: {DEFAULT_SALIDA}/).",
    )

    args = parser.parse_args(argv)
    if args.repeticiones < 1:
        parser.error("--repeticiones debe ser al menos 1.")
    if args.rep_rapidas < 1:
        parser.error("--rep-rapidas debe ser al menos 1.")
    if args.planes < 0 or args.planes > MAX_PLANES:
        parser.error(f"--planes debe estar entre 0 y {MAX_PLANES}.")
    if args.dataset_id is not None and args.dataset_id < 1:
        parser.error("--dataset-id debe ser un entero positivo.")
    return args


def resolve_credentials() -> tuple[str, str]:
    """Obtiene correo y contraseña desde variables de entorno o entrada interactiva."""
    email = os.environ.get("MEDIR_EMAIL", "").strip()
    if not email:
        email = input("Correo (MEDIR_EMAIL): ").strip()
    password = os.environ.get("MEDIR_PASSWORD", "")
    if not password:
        password = getpass.getpass("Contraseña (MEDIR_PASSWORD): ")
    if not email or not password:
        raise ValueError("Se requieren correo y contraseña para autenticarse en la API.")
    return email, password


def _measure_request(
    client: httpx.Client,
    method: str,
    url: str,
    **kwargs: Any,
) -> tuple[httpx.Response | None, float | None, str | None]:
    """Ejecuta una petición HTTP midiendo el tiempo completo en milisegundos."""
    t0 = time.perf_counter()
    try:
        response = client.request(method, url, **kwargs)
        _ = response.content
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        return response, elapsed_ms, None
    except httpx.TimeoutException:
        return None, None, "timeout"
    except httpx.RequestError as exc:
        return None, None, type(exc).__name__


def run_benchmark(args: argparse.Namespace) -> int:
    """Ejecuta la batería completa de mediciones contra el servidor indicado."""
    base_url = args.base_url.strip().rstrip("/")
    health_url = build_health_url(base_url)

    try:
        email, password = resolve_credentials()
    except (ValueError, EOFError, KeyboardInterrupt) as exc:
        print(f"Error de credenciales: {exc}", file=sys.stderr)
        return 1

    if args.csv is not None and not args.csv.is_file():
        print(f"Error: no se encontró el archivo CSV: {args.csv}", file=sys.stderr)
        return 1

    measurements: list[OperationMeasurement] = []
    model_info: dict[str, Any] = {}
    employees_count: int | None = None
    at_risk_count: int | None = None
    threshold_global: float | None = None

    timeout = httpx.Timeout(REQUEST_TIMEOUT_SECONDS)
    with httpx.Client(timeout=timeout) as client:
        # 1. GET /health (rápida -> --rep-rapidas)
        health_times: list[float] = []
        health_errors = 0
        for _ in range(args.rep_rapidas):
            resp, elapsed_ms, err = _measure_request(client, "GET", health_url)
            if err is not None or resp is None or resp.status_code != 200:
                health_errors += 1
            elif elapsed_ms is not None:
                health_times.append(elapsed_ms)
        if not health_times:
            print(
                f"Error: el servidor no respondió correctamente en {health_url}.",
                file=sys.stderr,
            )
            return 1
        measurements.append(
            OperationMeasurement(
                operacion="GET /health",
                stats=compute_stats(health_times),
                notas=f"Errores: {health_errors}" if health_errors else "OK",
            )
        )

        # 2. POST /auth/login (rápida -> --rep-rapidas; nunca imprimir contraseña ni token)
        login_times: list[float] = []
        access_token: str | None = None
        last_login_status: int | None = None
        for _ in range(args.rep_rapidas):
            resp, elapsed_ms, err = _measure_request(
                client,
                "POST",
                f"{base_url}/auth/login",
                json={"email": email, "password": password},
            )
            if err is None and resp is not None:
                last_login_status = resp.status_code
                if resp.status_code == 200 and elapsed_ms is not None:
                    login_times.append(elapsed_ms)
                    payload = resp.json()
                    token_candidate = payload.get("access_token")
                    if isinstance(token_candidate, str) and token_candidate:
                        access_token = token_candidate
                elif resp.status_code in (401, 403, 429):
                    # Detener de inmediato para no activar bloqueo por intentos fallidos
                    break

        if not access_token:
            print(
                f"Error: no se pudo iniciar sesión (último código HTTP: {last_login_status}).",
                file=sys.stderr,
            )
            return 1

        measurements.append(
            OperationMeasurement(
                operacion="POST /auth/login",
                stats=compute_stats(login_times),
                notas="OK",
            )
        )

        auth_headers = {"Authorization": f"Bearer {access_token}"}

        # Metadatos del modelo (opcional; si la API los expone)
        info_resp, _, info_err = _measure_request(
            client, "GET", f"{base_url}/model/info", headers=auth_headers
        )
        if info_err is None and info_resp is not None and info_resp.status_code == 200:
            data = info_resp.json()
            if isinstance(data, dict):
                model_info.update(data)
                if isinstance(data.get("threshold"), (int, float)):
                    threshold_global = float(data["threshold"])

        # 3. POST /datasets (pesada -> --repeticiones; solo si se pasa --csv)
        dataset_id: int
        if args.csv is not None:
            csv_bytes = args.csv.read_bytes()
            upload_times: list[float] = []
            uploaded_dataset_id: int | None = None
            upload_errors = 0
            for _ in range(args.repeticiones):
                resp, elapsed_ms, err = _measure_request(
                    client,
                    "POST",
                    f"{base_url}/datasets",
                    headers=auth_headers,
                    files={"file": (args.csv.name, csv_bytes, "text/csv")},
                )
                if err is None and resp is not None and resp.status_code == 201 and elapsed_ms is not None:
                    upload_times.append(elapsed_ms)
                    body = resp.json()
                    uploaded_dataset_id = int(body["id"])
                    if isinstance(body.get("rows"), int):
                        employees_count = int(body["rows"])
                else:
                    upload_errors += 1

            if uploaded_dataset_id is None:
                print(
                    "Error: no se pudo subir el CSV en POST /datasets.",
                    file=sys.stderr,
                )
                return 1

            dataset_id = uploaded_dataset_id
            notas_csv = f"{employees_count} filas" if employees_count is not None else "OK"
            if upload_errors:
                notas_csv += f" (errores: {upload_errors})"
            measurements.append(
                OperationMeasurement(
                    operacion="POST /datasets",
                    stats=compute_stats(upload_times),
                    notas=notas_csv,
                )
            )
        else:
            dataset_id = int(args.dataset_id)

        # 4. POST /datasets/{id}/predict (pesada -> --repeticiones)
        predict_times: list[float] = []
        predict_errors = 0
        for _ in range(args.repeticiones):
            resp, elapsed_ms, err = _measure_request(
                client,
                "POST",
                f"{base_url}/datasets/{dataset_id}/predict",
                headers=auth_headers,
            )
            if err is None and resp is not None and resp.status_code == 200 and elapsed_ms is not None:
                predict_times.append(elapsed_ms)
                body = resp.json()
                if isinstance(body.get("employees"), int):
                    employees_count = int(body["employees"])
                if isinstance(body.get("at_risk"), int):
                    at_risk_count = int(body["at_risk"])
                if body.get("model_version") and not model_info.get("version"):
                    model_info["version"] = str(body["model_version"])
                if isinstance(body.get("threshold"), (int, float)):
                    threshold_global = float(body["threshold"])
                    model_info.setdefault("threshold", threshold_global)
            else:
                predict_errors += 1

        predict_note = (
            f"{employees_count} empleados" if employees_count is not None else "Carga completa"
        )
        if predict_errors:
            predict_note += f" (errores: {predict_errors})"
        measurements.append(
            OperationMeasurement(
                operacion="POST /datasets/{id}/predict",
                stats=compute_stats(predict_times),
                notas=predict_note,
            )
        )

        # 5. GET /datasets/{id}/employees (rápida -> --rep-rapidas)
        employees_times: list[float] = []
        employees_data: list[dict[str, Any]] = []
        employees_errors = 0
        for _ in range(args.rep_rapidas):
            resp, elapsed_ms, err = _measure_request(
                client,
                "GET",
                f"{base_url}/datasets/{dataset_id}/employees",
                headers=auth_headers,
            )
            if err is None and resp is not None and resp.status_code == 200 and elapsed_ms is not None:
                employees_times.append(elapsed_ms)
                payload = resp.json()
                if isinstance(payload, list):
                    employees_data = payload
            else:
                employees_errors += 1

        if employees_count is None and employees_data:
            employees_count = len(employees_data)
        if at_risk_count is None and employees_data:
            at_risk_count = sum(1 for e in employees_data if e.get("at_risk") is True)

        emp_note = f"{len(employees_data)} empleados" if employees_data else "Sin datos"
        if employees_errors:
            emp_note += f" (errores: {employees_errors})"
        measurements.append(
            OperationMeasurement(
                operacion="GET /datasets/{id}/employees",
                stats=compute_stats(employees_times),
                notas=emp_note,
            )
        )

        # Ordenar empleados por probabilidad descendente para muestreo SHAP y planes
        sorted_employees = sorted(
            employees_data,
            key=lambda e: (
                e.get("probability") is None,
                -(float(e["probability"]) if e.get("probability") is not None else 0.0),
                int(e.get("employee_id", 0)),
            ),
        )
        employees_by_id: dict[int, dict[str, Any]] = {
            int(e["employee_id"]): e for e in sorted_employees if "employee_id" in e
        }

        # 6. GET /employees/{id}/risk?dataset_id= (rápida -> select_risk_sample con --rep-rapidas)
        risk_sample = select_risk_sample(sorted_employees, args.rep_rapidas)
        risk_times: list[float] = []
        risk_errors = 0
        risk_details_by_emp: dict[int, dict[str, Any]] = {}
        for emp in risk_sample:
            emp_id = int(emp["employee_id"])
            resp, elapsed_ms, err = _measure_request(
                client,
                "GET",
                f"{base_url}/employees/{emp_id}/risk",
                params={"dataset_id": dataset_id},
                headers=auth_headers,
            )
            if err is None and resp is not None and resp.status_code == 200 and elapsed_ms is not None:
                risk_times.append(elapsed_ms)
                detail = resp.json()
                if isinstance(detail, dict):
                    risk_details_by_emp[emp_id] = detail
            else:
                risk_errors += 1

        distinct_risk_emps = len({int(e["employee_id"]) for e in risk_sample})
        risk_note = f"{len(risk_sample)} consultas sobre {distinct_risk_emps} empleados (SHAP)"
        if risk_errors:
            risk_note += f" (errores: {risk_errors})"
        measurements.append(
            OperationMeasurement(
                operacion="GET /employees/{id}/risk?dataset_id=",
                stats=compute_stats(risk_times),
                notas=risk_note,
            )
        )

        # 7a. GET /datasets/{id}/export/risk.csv (pesada -> --repeticiones)
        export_risk_times: list[float] = []
        export_risk_errors = 0
        for _ in range(args.repeticiones):
            resp, elapsed_ms, err = _measure_request(
                client,
                "GET",
                f"{base_url}/datasets/{dataset_id}/export/risk.csv",
                headers=auth_headers,
            )
            if err is None and resp is not None and resp.status_code == 200 and elapsed_ms is not None:
                export_risk_times.append(elapsed_ms)
            else:
                export_risk_errors += 1

        export_risk_note = (
            f"{employees_count} empleados" if employees_count is not None else "OK"
        )
        if export_risk_errors:
            export_risk_note += f" (errores: {export_risk_errors})"
        measurements.append(
            OperationMeasurement(
                operacion="GET /datasets/{id}/export/risk.csv",
                stats=compute_stats(export_risk_times),
                notas=export_risk_note,
            )
        )

        def _ensure_risk_detail(emp_id: int) -> dict[str, Any] | None:
            cached = risk_details_by_emp.get(emp_id)
            if cached is not None:
                return cached
            r_resp, _, r_err = _measure_request(
                client,
                "GET",
                f"{base_url}/employees/{emp_id}/risk",
                params={"dataset_id": dataset_id},
                headers=auth_headers,
            )
            if r_err is None and r_resp is not None and r_resp.status_code == 200:
                detail_body = r_resp.json()
                if isinstance(detail_body, dict):
                    risk_details_by_emp[emp_id] = detail_body
                    return detail_body
            return None

        def _evaluate_plan_record(emp_id: int, full_plan: Mapping[str, Any]) -> EvaluatedPlan:
            risk_detail = _ensure_risk_detail(emp_id)
            if risk_detail is not None:
                prob = float(risk_detail.get("probability", 0.0))
                thresh = float(risk_detail.get("threshold", threshold_global or 0.0))
                emp_factors = risk_detail.get("factors") or []
            else:
                emp_row = employees_by_id.get(emp_id, {})
                prob = float(emp_row.get("probability") or 0.0)
                thresh = float(threshold_global or 0.0)
                emp_factors = []

            quality = verify_plan_quality(
                plan=full_plan,
                probability=prob,
                threshold=thresh,
                employee_factors=emp_factors,
            )
            rec_id_val = full_plan.get("id")
            return EvaluatedPlan(
                employee_id=emp_id,
                recommendation_id=int(rec_id_val) if isinstance(rec_id_val, int) else None,
                quality=quality,
            )

        plan_times: list[float] = []
        plan_status_codes: list[int | str] = []
        failed_plan_attempts: list[FailedPlanAttempt] = []
        evaluated_plans: list[EvaluatedPlan] = []
        plans_csv_text: str | None = None

        if not args.solo_evaluar:
            # 8. POST /employees/{id}/recommendation?dataset_id= sobre los --planes de mayor riesgo
            high_risk_employees = [e for e in sorted_employees if e.get("at_risk") is True]
            plan_candidates = high_risk_employees[: args.planes]

            for idx, emp in enumerate(plan_candidates):
                if idx > 0:
                    time.sleep(LLM_DELAY_SECONDS)

                emp_id = int(emp["employee_id"])
                resp, elapsed_ms, err = _measure_request(
                    client,
                    "POST",
                    f"{base_url}/employees/{emp_id}/recommendation",
                    params={"dataset_id": dataset_id},
                    headers=auth_headers,
                )

                failed = record_failed_plan_attempt(emp_id, resp, err)
                if err == "timeout":
                    plan_status_codes.append("timeout")
                    if failed is not None:
                        failed_plan_attempts.append(failed)
                    continue
                if err is not None or resp is None:
                    plan_status_codes.append("error_red")
                    if failed is not None:
                        failed_plan_attempts.append(failed)
                    continue

                plan_status_codes.append(resp.status_code)
                if resp.status_code != 201:
                    if failed is not None:
                        failed_plan_attempts.append(failed)
                    continue

                if elapsed_ms is not None:
                    plan_times.append(elapsed_ms)

                created_body = resp.json() if resp.content else {}
                created_id = created_body.get("id") if isinstance(created_body, dict) else None

                # Obtener el plan completo desde GET /employees/{id}/recommendations
                full_plan: dict[str, Any] | None = None
                rec_resp, _, rec_err = _measure_request(
                    client,
                    "GET",
                    f"{base_url}/employees/{emp_id}/recommendations",
                    params={"dataset_id": dataset_id},
                    headers=auth_headers,
                )
                if rec_err is None and rec_resp is not None and rec_resp.status_code == 200:
                    rec_list = rec_resp.json()
                    if isinstance(rec_list, list) and rec_list:
                        if created_id is not None:
                            for item in rec_list:
                                if isinstance(item, dict) and item.get("id") == created_id:
                                    full_plan = item
                                    break
                        if full_plan is None and isinstance(rec_list[0], dict):
                            full_plan = rec_list[0]

                if full_plan is None and isinstance(created_body, dict):
                    full_plan = created_body

                if full_plan is not None:
                    evaluated_plans.append(_evaluate_plan_record(emp_id, full_plan))

        # 7b. GET /datasets/{id}/export/plans.csv (rápida -> --rep-rapidas)
        export_plans_times: list[float] = []
        export_plans_errors = 0
        export_plans_409 = 0
        for _ in range(args.rep_rapidas):
            resp, elapsed_ms, err = _measure_request(
                client,
                "GET",
                f"{base_url}/datasets/{dataset_id}/export/plans.csv",
                headers=auth_headers,
            )
            if err is None and resp is not None and resp.status_code == 200 and elapsed_ms is not None:
                export_plans_times.append(elapsed_ms)
                if plans_csv_text is None:
                    plans_csv_text = resp.text
            elif err is None and resp is not None and resp.status_code == 409:
                export_plans_409 += 1
            else:
                export_plans_errors += 1

        if export_plans_times:
            export_plans_note = "OK"
            if export_plans_errors:
                export_plans_note += f" (errores: {export_plans_errors})"
        elif export_plans_409:
            export_plans_note = "Sin planes disponibles (HTTP 409)"
        else:
            export_plans_note = f"Errores: {export_plans_errors}"
        measurements.append(
            OperationMeasurement(
                operacion="GET /datasets/{id}/export/plans.csv",
                stats=compute_stats(export_plans_times),
                notas=export_plans_note,
            )
        )

        if args.solo_evaluar:
            # Evaluar los planes ya existentes sin llamar a Gemini
            existing_emp_ids = (
                parse_employee_ids_from_plans_csv(plans_csv_text)
                if plans_csv_text is not None
                else []
            )
            seen_rec_ids: set[int] = set()
            for emp_id in existing_emp_ids:
                rec_resp, _, rec_err = _measure_request(
                    client,
                    "GET",
                    f"{base_url}/employees/{emp_id}/recommendations",
                    params={"dataset_id": dataset_id},
                    headers=auth_headers,
                )
                if rec_err is not None or rec_resp is None or rec_resp.status_code != 200:
                    continue
                rec_list = rec_resp.json()
                if not isinstance(rec_list, list):
                    continue
                for plan_item in rec_list:
                    if not isinstance(plan_item, dict):
                        continue
                    rec_id = plan_item.get("id")
                    if isinstance(rec_id, int):
                        if rec_id in seen_rec_ids:
                            continue
                        seen_rec_ids.add(rec_id)
                    evaluated_plans.append(_evaluate_plan_record(emp_id, plan_item))
        else:
            plan_note = f"{len(plan_status_codes)} intentos (latencia de respuestas 201)"
            measurements.append(
                OperationMeasurement(
                    operacion="POST /employees/{id}/recommendation?dataset_id=",
                    stats=compute_stats(plan_times),
                    notas=plan_note,
                )
            )

    plan_status_summary = summarize_plan_status_codes(plan_status_codes)
    plan_quality_summary = summarize_plan_quality([p.quality for p in evaluated_plans])

    output_dir: Path = args.salida
    output_dir.mkdir(parents=True, exist_ok=True)
    md_path = output_dir / "desempeno_sprint4.md"
    csv_path = output_dir / "desempeno_sprint4.csv"

    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    environment = {
        "os": f"{platform.system()} {platform.release()} ({platform.platform()})",
        "python": platform.python_version(),
    }

    md_content = render_markdown_report(
        generated_at=generated_at,
        base_url=base_url,
        dataset_id=dataset_id,
        employees_count=employees_count,
        at_risk_count=at_risk_count,
        model_info=model_info,
        environment=environment,
        measurements=measurements,
        plan_status_summary=plan_status_summary,
        plan_quality_summary=plan_quality_summary,
        evaluated_plans=evaluated_plans,
        failed_plan_attempts=failed_plan_attempts,
        solo_evaluar=args.solo_evaluar,
        repeticiones=args.repeticiones,
        rep_rapidas=args.rep_rapidas,
    )
    md_path.write_text(md_content, encoding="utf-8")
    write_csv_report(csv_path, measurements)

    summary_text = render_console_summary(
        dataset_id=dataset_id,
        employees_count=employees_count,
        model_version=str(model_info.get("version")) if model_info.get("version") else None,
        measurements=measurements,
        plan_status_summary=plan_status_summary,
        plan_quality_summary=plan_quality_summary,
        md_path=md_path,
        csv_path=csv_path,
        solo_evaluar=args.solo_evaluar,
    )
    print(summary_text)
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    return run_benchmark(args)


if __name__ == "__main__":
    raise SystemExit(main())
