"""Pruebas unitarias para funciones puras de scripts/medir_desempeno.py (sin red)."""
from __future__ import annotations

import csv
from pathlib import Path

import pytest

from scripts.medir_desempeno import (
    ACTIONABLE_VARIABLES,
    EvaluatedPlan,
    FailedPlanAttempt,
    OperationMeasurement,
    build_health_url,
    collect_plan_texts,
    compute_stats,
    expected_nivel_riesgo,
    extract_error_detail,
    find_promise_terms,
    find_sensitive_terms,
    format_ms,
    parse_args,
    parse_employee_ids_from_plans_csv,
    percentile,
    record_failed_plan_attempt,
    render_markdown_report,
    sanitize_base_url,
    sanitize_error_detail,
    select_risk_sample,
    summarize_plan_quality,
    summarize_plan_status_codes,
    verify_plan_quality,
    write_csv_report,
)


def _sample_employee_factors() -> list[dict]:
    return [
        {
            "factor": "Horas extra",
            "variable": "OverTime",
            "valor": "Yes",
            "impacto": 0.14,
            "direccion": "aumenta el riesgo",
            "actionable": True,
        },
        {
            "factor": "Satisfacción laboral",
            "variable": "JobSatisfaction",
            "valor": 1,
            "impacto": 0.09,
            "direccion": "aumenta el riesgo",
            "actionable": True,
        },
        {
            "factor": "Años en la empresa",
            "variable": "YearsAtCompany",
            "valor": 2,
            "impacto": 0.05,
            "direccion": "aumenta el riesgo",
            "actionable": False,
        },
    ]


def _valid_plan(nivel: str = "alto") -> dict:
    return {
        "resumen": "El colaborador presenta señales de sobrecarga por horas extra y baja satisfacción laboral; se sugiere intervenir pronto.",
        "nivel_riesgo": nivel,
        "acciones": [
            {
                "factor": "OverTime",
                "accion": "Redistribuir la carga semanal para reducir horas extra recurrentes.",
                "prioridad": "alta",
                "plazo": "30 dias",
                "justificacion": "Las horas extra son el principal factor de riesgo detectado.",
            },
            {
                "factor": "JobSatisfaction",
                "accion": "Programar una reunión de seguimiento para revisar expectativas y responsabilidades.",
                "prioridad": "media",
                "plazo": "60 dias",
                "justificacion": "La satisfacción laboral actual contribuye de forma relevante al riesgo.",
            },
        ],
        "advertencias": [
            "Es una estimación estadística; la decisión final es de RR. HH."
        ],
    }


# ---------------------------------------------------------------------------
# Estadísticas de latencia
# ---------------------------------------------------------------------------


def test_compute_stats_vacio():
    stats = compute_stats([])
    assert stats.n == 0
    assert stats.min_ms is None
    assert stats.median_ms is None
    assert stats.mean_ms is None
    assert stats.p95_ms is None
    assert stats.max_ms is None
    assert format_ms(stats.mean_ms) == "—"


def test_compute_stats_un_elemento():
    stats = compute_stats([42.5])
    assert stats.n == 1
    assert stats.min_ms == pytest.approx(42.5)
    assert stats.median_ms == pytest.approx(42.5)
    assert stats.mean_ms == pytest.approx(42.5)
    assert stats.p95_ms == pytest.approx(42.5)
    assert stats.max_ms == pytest.approx(42.5)
    assert format_ms(stats.mean_ms) == "42.50"


def test_compute_stats_varios_valores_desordenados():
    valores = [20.0, 1.0, 15.0, 5.0, 10.0, 2.0, 19.0, 3.0, 18.0, 4.0,
               17.0, 6.0, 16.0, 7.0, 14.0, 8.0, 13.0, 9.0, 12.0, 11.0]
    stats = compute_stats(valores)
    assert stats.n == 20
    assert stats.min_ms == pytest.approx(1.0)
    assert stats.median_ms == pytest.approx(10.5)
    assert stats.mean_ms == pytest.approx(10.5)
    assert stats.p95_ms == pytest.approx(19.05)
    assert stats.max_ms == pytest.approx(20.0)


def test_percentile_errores():
    with pytest.raises(ValueError):
        percentile([], 95.0)
    with pytest.raises(ValueError):
        percentile([1.0, 2.0], 101.0)
    with pytest.raises(ValueError):
        percentile([1.0, 2.0], -1.0)


# ---------------------------------------------------------------------------
# URL helpers y helpers de muestreo/CSV
# ---------------------------------------------------------------------------


def test_build_health_url_y_sanitize():
    assert build_health_url("http://localhost:8000/api/v1") == "http://localhost:8000/health"
    assert build_health_url("http://localhost:8000/api/v1/") == "http://localhost:8000/health"
    assert build_health_url("https://demo.example.com/sub/api/v1") == "https://demo.example.com/sub/health"
    assert sanitize_base_url("https://user:secreto@localhost:8000/api/v1/") == "https://localhost:8000/api/v1"


def test_parse_employee_ids_from_plans_csv():
    csv_text = (
        "\ufeffemployee_id,estado,fecha,plan,comentario\r\n"
        "622,pendiente,2026-12-20T16:00:00Z,Plan A,\r\n"
        "33,aplicado,2026-12-20T16:01:00Z,Plan B,\r\n"
        "622,descartado,2026-12-20T16:02:00Z,Plan C,\r\n"
        "1968,pendiente,2026-12-20T16:03:00Z,Plan D,\r\n"
        "invalido,pendiente,2026-12-20T16:04:00Z,Plan E,\r\n"
    )
    assert parse_employee_ids_from_plans_csv(csv_text) == [622, 33, 1968]
    assert parse_employee_ids_from_plans_csv("") == []


def test_select_risk_sample():
    emps_30 = [{"employee_id": i} for i in range(1, 31)]
    assert len(select_risk_sample(emps_30, rep_rapidas=10)) == 20
    assert len(select_risk_sample(emps_30, rep_rapidas=25)) == 25

    emps_4 = [{"employee_id": i} for i in range(1, 5)]
    sample = select_risk_sample(emps_4, rep_rapidas=10)
    assert len(sample) == 10
    assert [e["employee_id"] for e in sample[:4]] == [1, 2, 3, 4]
    assert select_risk_sample([], rep_rapidas=10) == []


# ---------------------------------------------------------------------------
# Verificación de reglas de calidad del plan (a)-(f) y subverificaciones d1/d2
# ---------------------------------------------------------------------------


def test_expected_nivel_riesgo():
    assert expected_nivel_riesgo(0.40, 0.19) == "alto"
    assert expected_nivel_riesgo(0.75, 0.19) == "alto"
    assert expected_nivel_riesgo(0.3999, 0.19) == "medio"
    assert expected_nivel_riesgo(0.19, 0.19) == "medio"
    assert expected_nivel_riesgo(0.1899, 0.19) is None


def test_verify_plan_quality_valido_alto_y_medio():
    factors = _sample_employee_factors()

    res_alto = verify_plan_quality(_valid_plan("alto"), probability=0.45, threshold=0.19, employee_factors=factors)
    assert res_alto.is_valid is True
    assert res_alto.nivel_riesgo_ok is True
    assert res_alto.acciones_count_ok is True
    assert res_alto.prioridad_plazo_ok is True
    assert res_alto.factores_accionables_ok is True
    assert res_alto.factores_en_top5_ok is True
    assert res_alto.sin_sensibles_ok is True
    assert res_alto.sin_promesas_ok is True
    assert res_alto.factor_findings == []

    res_medio = verify_plan_quality(_valid_plan("medio"), probability=0.25, threshold=0.19, employee_factors=factors)
    assert res_medio.is_valid is True


def test_verify_plan_quality_falla_nivel_riesgo():
    plan = _valid_plan("medio")
    res = verify_plan_quality(plan, probability=0.42, threshold=0.19, employee_factors=_sample_employee_factors())
    assert res.nivel_riesgo_ok is False
    assert res.is_valid is False


def test_verify_plan_quality_falla_cantidad_acciones():
    factors = _sample_employee_factors()

    plan_vacio = _valid_plan("alto")
    plan_vacio["acciones"] = []
    res_vacio = verify_plan_quality(plan_vacio, 0.50, 0.19, factors)
    assert res_vacio.acciones_count_ok is False
    assert res_vacio.prioridad_plazo_ok is False
    assert res_vacio.factores_accionables_ok is False
    assert res_vacio.factores_en_top5_ok is False
    assert res_vacio.is_valid is False

    plan_seis = _valid_plan("alto")
    plan_seis["acciones"] = [plan_seis["acciones"][0]] * 6
    res_seis = verify_plan_quality(plan_seis, 0.50, 0.19, factors)
    assert res_seis.acciones_count_ok is False
    assert res_seis.is_valid is False


def test_verify_plan_quality_falla_prioridad_o_plazo():
    factors = _sample_employee_factors()

    plan_bad_prio = _valid_plan("alto")
    plan_bad_prio["acciones"][0]["prioridad"] = "urgente"
    res1 = verify_plan_quality(plan_bad_prio, 0.50, 0.19, factors)
    assert res1.prioridad_plazo_ok is False
    assert res1.is_valid is False

    plan_bad_plazo = _valid_plan("alto")
    plan_bad_plazo["acciones"][0]["plazo"] = "45 dias"
    res2 = verify_plan_quality(plan_bad_plazo, 0.50, 0.19, factors)
    assert res2.prioridad_plazo_ok is False
    assert res2.is_valid is False


def test_verify_plan_quality_separa_d1_y_d2():
    factors = _sample_employee_factors()

    # Caso 1: Factor presente en el empleado, pero NO accionable según docs/api.md -> falla (d1) e invalida el plan
    plan_no_accionable = _valid_plan("alto")
    plan_no_accionable["acciones"][0]["factor"] = "YearsAtCompany"
    res_d1_fail = verify_plan_quality(plan_no_accionable, 0.50, 0.19, factors)
    assert res_d1_fail.factores_accionables_ok is False
    assert res_d1_fail.factores_en_top5_ok is True
    assert res_d1_fail.is_valid is False
    assert "YearsAtCompany" in res_d1_fail.non_actionable_factors
    assert any(f.regla == "d1" and f.factor == "YearsAtCompany" for f in res_d1_fail.factor_findings)

    # Caso 2: Factor accionable según docs/api.md, pero fuera del top-5 mostrado por GET /risk
    # -> cumple (d1) y el plan SIGUE siendo válido; (d2) se marca False como informativa con motivo detallado
    assert "MonthlyIncome" in ACTIONABLE_VARIABLES
    plan_fuera_top5 = _valid_plan("alto")
    plan_fuera_top5["acciones"][0]["factor"] = "MonthlyIncome"
    res_d2_only = verify_plan_quality(plan_fuera_top5, 0.50, 0.19, factors)
    assert res_d2_only.factores_accionables_ok is True
    assert res_d2_only.factores_en_top5_ok is False
    assert res_d2_only.is_valid is True
    assert res_d2_only.non_actionable_factors == []
    assert res_d2_only.out_of_top5_factors == ["MonthlyIncome"]
    assert res_d2_only.shown_top5_factors == ["OverTime", "JobSatisfaction", "YearsAtCompany"]
    assert len(res_d2_only.factor_findings) == 1
    assert res_d2_only.factor_findings[0].regla == "d2"
    assert res_d2_only.factor_findings[0].factor == "MonthlyIncome"
    assert "fuera del top-5 mostrado" in res_d2_only.factor_findings[0].motivo
    assert "diferencia entre dos cálculos SHAP independientes" in res_d2_only.factor_findings[0].motivo
    assert "atribuible a variación muestral" not in res_d2_only.factor_findings[0].motivo

    # Caso 3: Factor ni accionable ni en top-5 -> falla (d1) y (d2), plan inválido
    plan_ambos_fail = _valid_plan("alto")
    plan_ambos_fail["acciones"][0]["factor"] = "JobRole"
    res_ambos = verify_plan_quality(plan_ambos_fail, 0.50, 0.19, factors)
    assert res_ambos.factores_accionables_ok is False
    assert res_ambos.factores_en_top5_ok is False
    assert res_ambos.is_valid is False
    assert {f.regla for f in res_ambos.factor_findings} == {"d1", "d2"}


def test_verify_plan_quality_falla_promesas_en_resumen():
    factors = _sample_employee_factors()
    for frase in [
        "Este plan retendrá al colaborador en el corto plazo.",
        "La medida retendra al talento clave.",
        "Esta intervención garantiza la permanencia en el equipo.",
        "El ajuste salarial asegura que el empleado continúe.",
    ]:
        plan = _valid_plan("alto")
        plan["resumen"] = frase
        res = verify_plan_quality(plan, 0.55, 0.19, factors)
        assert res.sin_promesas_ok is False
        assert res.is_valid is False
        assert len(res.promise_hits) >= 1

    # Tono legítimo sin promesas de resultado
    assert find_promise_terms("Se sugiere coordinar reuniones para garantizar el seguimiento oportuno.") == []


# ---------------------------------------------------------------------------
# Detección de términos sensibles
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "texto",
    [
        "Se observó el atributo Age en el perfil.",
        "Revisar la columna Gender antes de decidir.",
        "El campo MaritalStatus no debe utilizarse.",
        "Considerar la edad del colaborador en el plan.",
        "Evitar sesgos de género al asignar turnos.",
        "No se debe evaluar el genero del empleado.",
        "El estado civil influye en la disponibilidad.",
    ],
)
def test_find_sensitive_terms_detecta_todos_los_terminos(texto: str):
    hits = find_sensitive_terms([texto])
    assert len(hits) >= 1


def test_find_sensitive_terms_sin_falsos_positivos():
    textos = [
        "La antigüedad en el puesto es un factor de contexto.",
        "El modelo generó una alerta por sobrecarga de horas extra.",
        "No hay novedad en la rotación del departamento.",
        "Recomendaciones de management para mejorar el clima laboral.",
    ]
    assert find_sensitive_terms(textos) == []


def test_verify_plan_quality_detecta_sensible_en_cualquier_campo():
    factors = _sample_employee_factors()
    plan = _valid_plan("alto")
    plan["acciones"][1]["justificacion"] = "Ajustar el horario según su estado civil y carga actual."
    assert len(collect_plan_texts(plan)) > 0
    res = verify_plan_quality(plan, 0.50, 0.19, factors)
    assert res.sin_sensibles_ok is False
    assert res.is_valid is False
    assert any("estado civil" in h.lower() for h in res.sensitive_hits)


# ---------------------------------------------------------------------------
# Resúmenes, CLI y escritura de reportes
# ---------------------------------------------------------------------------


def test_summarize_plan_quality_y_status_codes():
    factors = _sample_employee_factors()
    # Plan 1: pasa todo incluyendo d2
    r1 = verify_plan_quality(_valid_plan("alto"), 0.50, 0.19, factors)
    # Plan 2: pasa d1 (accionable) pero falla d2 (fuera del top-5 mostrado) -> sigue siendo VÁLIDO
    plan_d2 = _valid_plan("alto")
    plan_d2["acciones"][0]["factor"] = "MonthlyIncome"
    r2 = verify_plan_quality(plan_d2, 0.50, 0.19, factors)
    # Plan 3: falla (f) promesa -> INVÁLIDO
    bad = _valid_plan("alto")
    bad["resumen"] = "Este plan garantiza la permanencia."
    r3 = verify_plan_quality(bad, 0.50, 0.19, factors)

    q_summary = summarize_plan_quality([r1, r2, r3])
    assert q_summary["total"] == 3
    assert q_summary["validos"] == 2
    assert q_summary["validos_pct"] == pytest.approx(200.0 / 3.0)
    assert q_summary["checks"]["d1_factores_accionables"]["cumplen"] == 3
    assert q_summary["checks"]["d1_factores_accionables"]["pct"] == pytest.approx(100.0)
    assert q_summary["informative_checks"]["d2_factores_en_top5"]["cumplen"] == 2
    assert q_summary["informative_checks"]["d2_factores_en_top5"]["fuera_top5"] == 1
    assert q_summary["checks"]["f_sin_promesas"]["cumplen"] == 2

    q_empty = summarize_plan_quality([])
    assert q_empty["total"] == 0
    assert q_empty["validos_pct"] == pytest.approx(0.0)
    assert q_empty["informative_checks"]["d2_factores_en_top5"]["cumplen"] == 0

    s_summary = summarize_plan_status_codes([201, 201, 409, 422, 502, 503, "timeout", 500])
    assert s_summary["total"] == 8
    assert s_summary["counts"]["201"] == 2
    assert s_summary["counts"]["409"] == 1
    assert s_summary["counts"]["422"] == 1
    assert s_summary["counts"]["502"] == 1
    assert s_summary["counts"]["503"] == 1
    assert s_summary["counts"]["timeout"] == 1
    assert s_summary["counts"]["otros"] == 1
    assert s_summary["tasa_exito_pct"] == pytest.approx(25.0)


def test_parse_args_validaciones():
    args = parse_args(["--dataset-id", "7"])
    assert args.dataset_id == 7
    assert args.csv is None
    assert args.repeticiones == 3
    assert args.rep_rapidas == 10
    assert args.planes == 10
    assert args.solo_evaluar is False
    assert args.salida == Path("reports")

    args_eval = parse_args(["--dataset-id", "2", "--solo-evaluar", "--rep-rapidas", "15"])
    assert args_eval.solo_evaluar is True
    assert args_eval.rep_rapidas == 15

    with pytest.raises(SystemExit):
        parse_args([])
    with pytest.raises(SystemExit):
        parse_args(["--dataset-id", "1", "--planes", "26"])
    with pytest.raises(SystemExit):
        parse_args(["--dataset-id", "1", "--repeticiones", "0"])
    with pytest.raises(SystemExit):
        parse_args(["--dataset-id", "1", "--rep-rapidas", "0"])


def test_render_markdown_y_write_csv_sin_credenciales(tmp_path: Path):
    measurements = [
        OperationMeasurement("GET /health", compute_stats([5.0, 7.0, 9.0]), "OK"),
        OperationMeasurement("POST /datasets/{id}/predict", compute_stats([120.0, 140.0]), "20 empleados"),
    ]
    factors = _sample_employee_factors()
    plan_fuera = _valid_plan("alto")
    plan_fuera["acciones"][0]["factor"] = "MonthlyIncome"
    q = verify_plan_quality(plan_fuera, 0.52, 0.19, factors)

    md = render_markdown_report(
        generated_at="2026-12-20 15:00:00 UTC",
        base_url="http://admin:SuperSecreta123@localhost:8000/api/v1",
        dataset_id=7,
        employees_count=20,
        at_risk_count=6,
        model_info={"version": "1", "threshold": 0.19, "variant": "sin_sensibles"},
        environment={"os": "Windows 11", "python": "3.13.0"},
        measurements=measurements,
        plan_status_summary=summarize_plan_status_codes([]),
        plan_quality_summary=summarize_plan_quality([q]),
        evaluated_plans=[EvaluatedPlan(employee_id=33, recommendation_id=7, quality=q)],
        solo_evaluar=True,
        repeticiones=3,
        rep_rapidas=10,
    )
    assert "SuperSecreta123" not in md
    assert "33" in md
    assert "Windows 11" in md
    assert "3.13.0" in md
    assert "20 empleados" in md
    assert "mediana" in md.lower()
    assert "primer request" in md.lower()
    assert "--solo-evaluar" in md
    assert "MonthlyIncome" in md
    assert "fuera del top-5 mostrado" in md
    assert "(d1)" in md
    assert "(d2)" in md

    csv_file = tmp_path / "desempeno_sprint4.csv"
    write_csv_report(csv_file, measurements)
    with open(csv_file, encoding="utf-8", newline="") as fh:
        rows = list(csv.reader(fh))
    assert rows[0] == ["operacion", "n", "min_ms", "mediana_ms", "promedio_ms", "p95_ms", "max_ms", "notas"]
    assert len(rows) == 3
    assert rows[1][0] == "GET /health"
    assert rows[1][1] == "3"
    assert rows[2][7] == "20 empleados"


# ---------------------------------------------------------------------------
# Registro de intentos fallidos de POST /recommendation (502, 503, 422, 409, timeout)
# ---------------------------------------------------------------------------


class _FakeHttpResponse:
    def __init__(self, status_code: int, payload=None, raise_json: bool = False):
        self.status_code = status_code
        self._payload = payload
        self._raise_json = raise_json

    def json(self):
        if self._raise_json:
            raise ValueError("not json")
        return self._payload


def test_record_failed_plan_attempt_ignora_201():
    resp = _FakeHttpResponse(201, {"id": 10})
    assert record_failed_plan_attempt(1052, resp, None) is None


@pytest.mark.parametrize(
    ("emp_id", "resp", "error_kind", "expected_status", "expected_substr"),
    [
        (
            101,
            _FakeHttpResponse(502, {"detail": "No se pudo generar un plan válido"}),
            None,
            502,
            "No se pudo generar un plan válido",
        ),
        (
            102,
            _FakeHttpResponse(503, {"detail": "Servicio de IA no disponible"}),
            None,
            503,
            "Servicio de IA no disponible",
        ),
        (
            103,
            _FakeHttpResponse(422, {"detail": "Sin factores sobre los que se pueda actuar"}),
            None,
            422,
            "Sin factores sobre los que se pueda actuar",
        ),
        (
            104,
            _FakeHttpResponse(409, {"detail": "El empleado no supera el umbral de riesgo"}),
            None,
            409,
            "El empleado no supera el umbral de riesgo",
        ),
        (
            105,
            None,
            "timeout",
            "timeout",
            "Tiempo de espera agotado",
        ),
    ],
)
def test_record_failed_plan_attempt_codigos_simulados(
    emp_id, resp, error_kind, expected_status, expected_substr
):
    attempt = record_failed_plan_attempt(emp_id, resp, error_kind)
    assert isinstance(attempt, FailedPlanAttempt)
    assert attempt.employee_id == emp_id
    assert attempt.status_code == expected_status
    assert expected_substr in attempt.detail


def test_extract_error_detail_sanea_claves_sensibles_y_listas_422():
    resp_list = _FakeHttpResponse(
        422,
        {"detail": [{"loc": ["query", "dataset_id"], "msg": "Field required", "type": "missing"}]},
    )
    assert extract_error_detail(resp_list) == "query.dataset_id: Field required"

    resp_bad_json = _FakeHttpResponse(502, raise_json=True)
    assert extract_error_detail(resp_bad_json) == "Sin detalle en la respuesta"

    saneado = sanitize_error_detail(
        "Fallo con Bearer eyJhbGciOiJIUzI1NiJ9 y api_key=AIzaSySecretKey123456 para Gender | Age"
    )
    assert "eyJhbGciOiJIUzI1NiJ9" not in saneado
    assert "AIzaSySecretKey123456" not in saneado
    assert "Gender" not in saneado
    assert "Age" not in saneado
    assert "|" not in saneado


def test_render_markdown_incluye_seccion_intentos_fallidos():
    attempts = [
        record_failed_plan_attempt(101, _FakeHttpResponse(502, {"detail": "No se pudo generar un plan válido"})),
        record_failed_plan_attempt(102, _FakeHttpResponse(503, {"detail": "Servicio de IA no disponible"})),
        record_failed_plan_attempt(103, _FakeHttpResponse(422, {"detail": "Sin factores sobre los que se pueda actuar"})),
        record_failed_plan_attempt(104, _FakeHttpResponse(409, {"detail": "El empleado no supera el umbral de riesgo"})),
        record_failed_plan_attempt(105, None, "timeout"),
    ]
    failed = [a for a in attempts if a is not None]
    assert len(failed) == 5

    md = render_markdown_report(
        generated_at="2026-12-20 15:00:00 UTC",
        base_url="http://localhost:8000/api/v1",
        dataset_id=7,
        employees_count=20,
        at_risk_count=6,
        model_info={"version": "1", "threshold": 0.19, "variant": "sin_sensibles"},
        environment={"os": "Windows 11", "python": "3.13.0"},
        measurements=[OperationMeasurement("GET /health", compute_stats([5.0]), "OK")],
        plan_status_summary=summarize_plan_status_codes([502, 503, 422, 409, "timeout"]),
        plan_quality_summary=summarize_plan_quality([]),
        evaluated_plans=[],
        failed_plan_attempts=failed,
        solo_evaluar=False,
    )

    assert "### Intentos fallidos" in md
    assert "| 101 | 502 | No se pudo generar un plan válido |" in md
    assert "| 102 | 503 | Servicio de IA no disponible |" in md
    assert "| 103 | 422 | Sin factores sobre los que se pueda actuar |" in md
    assert "| 104 | 409 | El empleado no supera el umbral de riesgo |" in md
    assert "| 105 | timeout | Tiempo de espera agotado (> 90 s) |" in md
