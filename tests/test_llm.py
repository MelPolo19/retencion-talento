"""Pruebas del módulo LLM con un cliente falso (sin red ni clave)."""
import json

import numpy as np
import pytest

from retencion.llm import (NoEnRiesgo, PlanGenerationError, SinFactoresAccionables, generate_plan)
from retencion.llm.client import FakeLLM
from retencion.llm.generate import build_entrada, load_prompt, render_prompt
from retencion.llm.schema import DISCLAIMER

FACTORS = [
    {"factor": "Horas extra", "variable": "OverTime", "valor": "Yes", "impacto": 0.143, "direccion": "aumenta el riesgo"},
    {"factor": "Ingreso mensual", "variable": "MonthlyIncome", "valor": 2800, "impacto": 0.081, "direccion": "aumenta el riesgo"},
    {"factor": "Años de experiencia total", "variable": "TotalWorkingYears", "valor": 3, "impacto": 0.06, "direccion": "aumenta el riesgo"},
]


def plan(**over):
    base = {
        "resumen": "El colaborador muestra un riesgo alto, impulsado sobre todo por las horas extra.",
        "acciones": [{
            "factor": "OverTime", "accion": "Revisar la carga de trabajo y reducir las horas extra.",
            "prioridad": "alta", "plazo": "30 dias",
            "justificacion": "Las horas extra son el factor que más aumenta su riesgo (14 puntos).",
        }],
        "advertencias": [],
    }
    base.update(over)
    return json.dumps(base, ensure_ascii=False)


def run(responses, factors=FACTORS, prob=0.41, **kw):
    llm = FakeLLM(responses)
    return llm, generate_plan(llm, prob, 0.19, factors, **kw)


def accion_con(**over):
    a = json.loads(plan())["acciones"][0]
    a.update(over)
    return plan(acciones=[a])


def test_plan_valido_agrega_nivel_y_advertencia():
    llm, res = run([plan()])
    assert res.attempts == 1 and res.prompt_version == "plan_retencion_v1"
    assert res.plan["nivel_riesgo"] == "alto"          # 0.41 >= 0.40
    assert DISCLAIMER in res.plan["advertencias"]
    assert set(res.plan) == {"resumen", "nivel_riesgo", "acciones", "advertencias"}


def test_nivel_medio_si_esta_entre_umbral_y_corte():
    _, res = run([plan()], prob=0.25)
    assert res.plan["nivel_riesgo"] == "medio"


def test_tolera_cercas_markdown_y_acentos_en_plazo():
    txt = "```json\n" + accion_con(plazo="30 días", prioridad="Alta") + "\n```"
    _, res = run([txt])
    assert res.plan["acciones"][0]["plazo"] == "30 dias"
    assert res.plan["acciones"][0]["prioridad"] == "alta"


@pytest.mark.parametrize("malo", [
    accion_con(factor="TotalWorkingYears"),                    # no accionable
    accion_con(factor="Inventado"),                            # no está en la entrada
    accion_con(justificacion="Por su edad avanzada tiene más riesgo de irse."),   # sensible
    accion_con(justificacion="Subir su sueldo a 4500 lo retendría seguro."),      # cifra inventada
    accion_con(accion="Esto garantiza que el colaborador se quedará en la empresa."),  # promesa
    "esto no es json",
    json.dumps({"resumen": "corto"}),                          # esquema inválido
])
def test_respuestas_invalidas_se_rechazan(malo):
    with pytest.raises(PlanGenerationError) as e:
        run([malo, malo])
    assert e.value.errors and len(e.value.raw_responses) == 2


def test_reintento_recibe_los_errores_y_se_recupera():
    llm, res = run([accion_con(factor="TotalWorkingYears"), plan()])
    assert res.attempts == 2
    assert "rechazada" in llm.prompts[1] and "TotalWorkingYears" in llm.prompts[1]


def test_cifras_de_la_entrada_si_se_permiten():
    ok = accion_con(justificacion="Su ingreso mensual es 2800 y la probabilidad estimada es 41 %.")
    _, res = run([ok])
    assert res.attempts == 1


def test_error_del_llm_cuenta_como_intento():
    class Roto:
        model = "roto"
        def complete(self, p): raise TimeoutError("lento")
    with pytest.raises(PlanGenerationError) as e:
        generate_plan(Roto(), 0.41, 0.19, FACTORS)
    assert "TimeoutError" in e.value.errors[0]


def test_sin_factores_accionables_no_llama_al_llm():
    llm = FakeLLM([plan()])
    solo_ctx = [FACTORS[2]]
    with pytest.raises(SinFactoresAccionables):
        generate_plan(llm, 0.41, 0.19, solo_ctx)
    assert llm.prompts == []


def test_empleado_fuera_de_riesgo():
    with pytest.raises(NoEnRiesgo):
        generate_plan(FakeLLM([plan()]), 0.10, 0.19, FACTORS)


def test_atributos_sensibles_nunca_llegan_al_prompt():
    f = FACTORS + [{"factor": "Edad", "variable": "Age", "valor": 23, "impacto": 0.2, "direccion": "aumenta el riesgo"}]
    llm, _ = run([plan()], factors=f)
    assert "Age" not in llm.prompts[0] and "Edad" not in llm.prompts[0]


def test_valores_numpy_se_serializan():
    f = [{"factor": "Ingreso mensual", "variable": "MonthlyIncome", "valor": np.int64(2800),
          "impacto": np.float64(0.08), "direccion": "aumenta el riesgo"}]
    entrada = build_entrada(0.41, 0.19, f)
    json.dumps(entrada)
    assert entrada["factores"][0]["valor_actual"] == 2800


def test_prompt_versionado_se_renderiza():
    t = load_prompt("plan_retencion_v1")
    out = render_prompt(t, build_entrada(0.41, 0.19, FACTORS))
    assert "{{" not in out and "OverTime" in out and '"accionable": true' in out


def test_garantizar_seguimiento_no_es_promesa():
    ok = accion_con(accion="Agendar reuniones periódicas para garantizar el seguimiento de la carga de trabajo.")
    _, res = run([ok])
    assert res.attempts == 1


def test_error_de_promesa_cita_el_fragmento():
    malo = accion_con(accion="Esto asegura que se quedará en la empresa por años.")
    with pytest.raises(PlanGenerationError) as e:
        run([malo, malo])
    assert "se quedara" in e.value.errors[0]


def test_gemini_reintenta_ante_503(monkeypatch):
    from retencion.llm import client as c

    class Err(Exception):
        code = 503

    class Modelos:
        llamadas = 0
        def generate_content(self, **kw):
            Modelos.llamadas += 1
            if Modelos.llamadas < 3:
                raise Err("alta demanda")
            return type("R", (), {"text": "{}"})()

    g = object.__new__(c.GeminiClient)
    g.api_key, g.model, g.temperature, g.timeout_s = "k", "m", 0.2, 5
    g._client = type("C", (), {"models": Modelos()})()
    monkeypatch.setattr(c.time, "sleep", lambda s: None)
    assert g.complete("hola") == "{}" and Modelos.llamadas == 3


def test_gemini_no_reintenta_errores_de_cliente(monkeypatch):
    from retencion.llm import client as c

    class Err(Exception):
        code = 404

    class Modelos:
        def generate_content(self, **kw):
            raise Err("modelo no existe")

    g = object.__new__(c.GeminiClient)
    g.api_key, g.model, g.temperature, g.timeout_s = "secreta", "m", 0.2, 5
    g._client = type("C", (), {"models": Modelos()})()
    monkeypatch.setattr(c.time, "sleep", lambda s: pytest.fail("no debe esperar"))
    with pytest.raises(c.LLMError) as e:
        g.complete("hola")
    assert "secreta" not in str(e.value)
