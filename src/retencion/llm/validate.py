"""Validación del plan (HU17): las reglas las aplica el código, no el LLM."""
from __future__ import annotations

import json
import re
import unicodedata

from pydantic import ValidationError

from retencion.llm.schema import PlanLLM

_SENSITIVE = [
    r"\bedad\b", r"\bgenero\b", r"\bsexo\b", r"estado civil", r"\b(casad|solter|divorciad|viud)[oa]s?\b",
    r"\b(hombre|mujer|masculin|femenin)\w*", r"\bjoven(es)?\b", r"embaraz", r"maternidad|paternidad",
]
# Solo promesas sobre el resultado (que la persona se quede); "garantizar el seguimiento" es legítimo.
_RESULTADO = r"(se quede|se quedara|no renunci|permanezca|continue en la empresa|su permanencia|la retencion)"
_PROMISES = [
    rf"(garantiz|asegur)\w*\s+(que\s+)?(el colaborador\s+|la persona\s+|el empleado\s+)?{_RESULTADO}",
    r"con certeza", r"seguro que (se|no)", r"se quedara\b", r"no renunciara", r"evitara (la )?renuncia",
]
_NUM = re.compile(r"\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?")


def strip_accents(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")


def _fold(s: str) -> str:
    return strip_accents(s).lower()


def parse_json(text: str) -> dict:
    """JSON de la respuesta; tolera cercas ```json ... ```."""
    t = text.strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t, flags=re.IGNORECASE).strip()
    data = json.loads(t)
    if not isinstance(data, dict):
        raise ValueError("la respuesta no es un objeto JSON")
    return data


def normalize_raw(d: dict) -> dict:
    """Normaliza mayúsculas y acentos de los campos con valores fijos (prioridad, plazo)."""
    out = dict(d)
    acciones = []
    for a in out.get("acciones", []) if isinstance(out.get("acciones"), list) else []:
        if isinstance(a, dict):
            a = dict(a)
            for k in ("prioridad", "plazo"):
                if isinstance(a.get(k), str):
                    a[k] = " ".join(_fold(a[k]).split())
            if isinstance(a.get("factor"), str):
                a["factor"] = a["factor"].strip()
        acciones.append(a)
    if "acciones" in out:
        out["acciones"] = acciones
    return out


def _to_float(tok: str) -> float:
    if re.fullmatch(r"\d{1,3}(?:[.,]\d{3})+", tok):
        return float(re.sub(r"[.,]", "", tok))
    return float(tok.replace(",", "."))


def allowed_numbers(entrada: dict) -> list[float]:
    nums = {30.0, 60.0, 90.0}
    for key in ("probabilidad_renuncia_pct", "umbral_pct"):
        if isinstance(entrada.get(key), (int, float)):
            nums.add(float(entrada[key]))
    for f in entrada.get("factores", []):
        if isinstance(f.get("impacto_puntos"), (int, float)):
            nums.add(abs(float(f["impacto_puntos"])))
        for tok in _NUM.findall(str(f.get("valor_actual", ""))):
            nums.add(_to_float(tok))
    return sorted(nums)


def _texts(plan: PlanLLM) -> list[str]:
    out = [plan.resumen, *plan.advertencias]
    for a in plan.acciones:
        out += [a.accion, a.justificacion]
    return out


def _find(patterns: list[str], low: str) -> str | None:
    for pat in patterns:
        m = re.search(pat, low)
        if m:
            a, b = max(0, m.start() - 25), min(len(low), m.end() + 25)
            return low[a:b].strip()
    return None


def check_semantics(plan: PlanLLM, entrada: dict) -> list[str]:
    """Reglas de negocio del plan. Devuelve la lista de problemas (vacía = válido)."""
    errors: list[str] = []
    permitidos = {f["variable"] for f in entrada.get("factores", []) if f.get("accionable")}
    for a in plan.acciones:
        if a.factor not in permitidos:
            errors.append(
                f"La acción sobre '{a.factor}' no es válida: el campo factor debe ser exactamente una de estas "
                f"variables accionables: {sorted(permitidos)}."
            )
    texts = _texts(plan)
    for t in texts:
        low = _fold(t)
        hit = _find(_SENSITIVE, low)
        if hit:
            errors.append(f'El texto menciona un atributo personal sensible (edad, género, estado civil u otro): "...{hit}...". Quítalo.')
        hit = _find(_PROMISES, low)
        if hit:
            errors.append(f'El texto promete un resultado: "...{hit}...". Usa un tono de sugerencia, sin garantías.')
    allowed = allowed_numbers(entrada)
    bad = set()
    for t in texts:
        for tok in _NUM.findall(t):
            v = _to_float(tok)
            if not any(abs(v - a) <= 0.51 for a in allowed):
                bad.add(tok)
    if bad:
        errors.append(
            f"Contiene cifras que no están en la entrada: {sorted(bad)}. Usa solo números de la entrada "
            "(o los plazos de 30, 60 o 90 días)."
        )
    return list(dict.fromkeys(errors))


def validate_response(text: str, entrada: dict) -> tuple[PlanLLM | None, list[str]]:
    """Texto crudo del LLM -> (plan validado, errores). Si hay errores el plan es None."""
    try:
        raw = parse_json(text)
    except (ValueError, json.JSONDecodeError) as e:
        return None, [f"La respuesta no es JSON válido ({e}). Responde solo con el objeto JSON."]
    try:
        plan = PlanLLM.model_validate(normalize_raw(raw))
    except ValidationError as e:
        msgs = [f"{'.'.join(str(x) for x in err['loc'])}: {err['msg']}" for err in e.errors()[:6]]
        return None, ["El JSON no cumple el formato pedido: " + "; ".join(msgs)]
    errors = check_semantics(plan, entrada)
    return (None, errors) if errors else (plan, [])
