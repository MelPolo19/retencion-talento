"""Pruebas del servicio de predicción con un modelo ligero (regresión logística, sin torch)."""
import json

import numpy as np
import pandas as pd
import pytest

from retencion.data import prepare as P
from retencion.llm import generate_plan
from retencion.llm.client import FakeLLM
from retencion.models import train
from retencion.service import Predictor, SchemaError
from retencion.service.bundle import build_bundle

UMBRAL = 0.30


@pytest.fixture(scope="module")
def ctx(tmp_path_factory, raw_csv, raw_df):
    base = tmp_path_factory.mktemp("svc")
    pre_dir = base / "models" / "preprocessor" / "sin_sensibles"
    P.run(raw_csv, base / "data" / "processed" / "sin_sensibles", pre_dir, exclude=P.SENSITIVE_COLS)
    d = train.load_variant("sin_sensibles", base)
    model = train.build_models(42, 2, ["logreg"])[0]["logreg"]().fit(d["X_bal"], d["y_bal"])
    manifest = {"modelo": "logreg", "variante": "sin_sensibles", "version": "7", "umbral": UMBRAL,
                "columnas": d["meta"]["columnas"], "variables_salida": d["meta"]["variables_salida"]}
    out = build_bundle(base / "bundle", model, pre_dir / "preprocessor.joblib", d["X_tr"].sample(60, random_state=1), manifest)
    ids = pd.read_csv(base / "data" / "processed" / "sin_sensibles" / "split_ids.csv")
    test_ids = ids.loc[ids.split == "test", P.ID_COL].to_numpy()
    raw_test = raw_df[raw_df[P.ID_COL].isin(test_ids)].set_index(P.ID_COL).loc[test_ids].reset_index()
    return dict(pred=Predictor.load(out), model=model, d=d, raw=raw_test, out=out)


def test_bundle_tiene_sus_archivos_y_manifest(ctx):
    for f in ("model.pkl", "preprocessor.joblib", "background.csv", "manifest.json"):
        assert (ctx["out"] / f).exists()
    m = json.loads((ctx["out"] / "manifest.json").read_text(encoding="utf-8"))
    assert m["schema_version"] == 1 and m["umbral"] == UMBRAL and m["version"] == "7"


def test_sin_bundle_el_error_es_claro(tmp_path):
    with pytest.raises(FileNotFoundError, match="bundle"):
        Predictor.load(tmp_path)


def test_la_prediccion_coincide_con_el_modelo_sobre_los_datos_procesados(ctx):
    res = ctx["pred"].predict(ctx["raw"])
    esperado = ctx["model"].predict_proba(ctx["d"]["X_te"].to_numpy(dtype=float))[:, 1]
    np.testing.assert_allclose(res["probability"], esperado, atol=1e-9)
    assert list(res["employee_id"]) == list(ctx["raw"][P.ID_COL])
    assert (res["at_risk"] == (res["probability"] >= UMBRAL)).all()


def test_las_columnas_sensibles_no_influyen(ctx):
    df = ctx["raw"].head(20).copy()
    otra = df.copy()
    otra["Age"], otra["Gender"], otra["MaritalStatus"] = 99, "Female", "Divorced"
    pd.testing.assert_frame_equal(ctx["pred"].predict(df), ctx["pred"].predict(otra))


def test_esquema_columna_faltante(ctx):
    with pytest.raises(SchemaError) as e:
        ctx["pred"].predict(ctx["raw"].drop(columns=["OverTime"]))
    assert e.value.problems[0]["column"] == "OverTime"


def test_esquema_valores_vacios_y_categorias_nuevas(ctx):
    df = ctx["raw"].head(5).copy()
    df["MonthlyIncome"] = df["MonthlyIncome"].astype(float)
    df.loc[df.index[0], "MonthlyIncome"] = np.nan
    df.loc[df.index[1], "OverTime"] = "Maybe"
    with pytest.raises(SchemaError) as e:
        ctx["pred"].predict(df)
    cols = {p["column"] for p in e.value.problems}
    assert cols == {"MonthlyIncome", "OverTime"}


def test_explicacion_cinco_factores_sin_sensibles_y_con_accionable(ctx):
    pytest.importorskip("shap")
    fila = ctx["raw"].head(1)
    f = ctx["pred"].explain(fila)[0]
    assert len(f) == 5 and len({x["variable"] for x in f}) == 5
    assert not {x["variable"] for x in f} & {"Age", "Gender", "MaritalStatus"}
    assert [abs(x["impacto"]) for x in f] == sorted((abs(x["impacto"]) for x in f), reverse=True)
    assert all(x["actionable"] == (x["variable"] in {"OverTime", "MonthlyIncome", "StockOptionLevel", "JobSatisfaction",
              "PercentSalaryHike", "JobInvolvement", "EnvironmentSatisfaction", "WorkLifeBalance",
              "RelationshipSatisfaction", "TrainingTimesLastYear", "YearsSinceLastPromotion", "BusinessTravel",
              "DistanceFromHome"}) for x in f)


def test_detalle_de_riesgo_es_json_y_tiene_el_formato_de_la_api(ctx):
    pytest.importorskip("shap")
    d = ctx["pred"].risk_detail(ctx["raw"].head(1))
    assert set(d) == {"employee_id", "probability", "threshold", "at_risk", "model_version", "factors"}
    json.dumps(d)  # sin tipos de numpy
    assert d["model_version"] == "7" and d["threshold"] == UMBRAL
    with pytest.raises(ValueError):
        ctx["pred"].risk_detail(ctx["raw"].head(2))


def test_los_factores_reales_alimentan_al_modulo_llm(ctx):
    pytest.importorskip("shap")
    d = ctx["pred"].risk_detail(ctx["raw"].head(1))
    accionable = next((f for f in d["factors"] if f["actionable"]), None)
    if accionable is None:
        pytest.skip("este caso sintético no tiene factores accionables")
    resp = json.dumps({"resumen": "Resumen de la situación del colaborador según los factores principales.",
                       "acciones": [{"factor": accionable["variable"], "accion": "Conversar con la persona y revisar este aspecto.",
                                     "prioridad": "alta", "plazo": "30 dias",
                                     "justificacion": "Es uno de los factores que más influyen en su riesgo."}]})
    res = generate_plan(FakeLLM([resp]), max(d["probability"], 0.5), 0.1, d["factors"])
    assert res.plan["acciones"][0]["factor"] == accionable["variable"]


def test_shap_es_determinista_y_no_altera_estado_global_de_numpy(ctx):
    pytest.importorskip("shap")
    muestra = ctx["raw"].head(3).reset_index(drop=True)

    # Capturar secuencia esperada del generador global de NumPy
    np.random.seed(12345)
    esperado_rng = np.random.rand(5)

    # Ejecutar SHAP en medio y verificar que el estado global de NumPy no cambia
    np.random.seed(12345)
    d1 = ctx["pred"].risk_detail(muestra.iloc[[0]])
    d2 = ctx["pred"].risk_detail(muestra.iloc[[0]])
    actual_rng = np.random.rand(5)

    assert d1 == d2
    np.testing.assert_array_equal(actual_rng, esperado_rng)

    # La explicación por lote (export/risk.csv) debe coincidir exactamente con risk_detail fila por fila
    lote = ctx["pred"].explain(muestra, k=5)
    for idx in range(len(muestra)):
        individual = ctx["pred"].risk_detail(muestra.iloc[[idx]])["factors"]
        assert lote[idx] == individual
