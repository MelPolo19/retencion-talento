"""Pruebas de HU11 (evaluación sin fuga), HU12 (versionado con MLflow) y HU15 (SHAP)."""
import numpy as np
import pandas as pd
import pytest

from retencion.data import prepare as P
from retencion.models import evaluate, train


class Espia:
    """Modelo falso que registra con qué datos se entrena y se evalúa."""

    entrenamientos: list = []
    evaluaciones: list = []

    def fit(self, X, y):
        Espia.entrenamientos.append((len(y), float(np.mean(y))))
        return self

    def predict_proba(self, X):
        Espia.evaluaciones.append(len(X))
        p = np.linspace(0.05, 0.95, len(X))
        return np.column_stack([1 - p, p])


@pytest.fixture(scope="module")
def root(tmp_path_factory, raw_csv):
    """Un 'repositorio' temporal con las dos variantes ya preparadas."""
    base = tmp_path_factory.mktemp("repo")
    P.run(raw_csv, base / "data" / "processed", base / "models" / "preprocessor")
    P.run(
        raw_csv,
        base / "data" / "processed" / "sin_sensibles",
        base / "models" / "preprocessor" / "sin_sensibles",
        exclude=P.SENSITIVE_COLS,
    )
    return base


def test_cv_balancea_solo_el_entrenamiento_de_cada_pliegue(root):
    d = train.load_variant("completo", root)
    Espia.entrenamientos, Espia.evaluaciones = [], []
    res = evaluate.cross_validate({"espia": Espia}, d["X_tr"], d["y_tr"], d["dummy_idx"], n_splits=5)

    assert len(res["espia"]["folds"]) == 5
    n = len(d["y_tr"])
    # entrenamiento de cada pliegue: balanceado 50/50 y con más filas que el pliegue original
    for filas, tasa in Espia.entrenamientos:
        assert tasa == pytest.approx(0.5)
        assert filas > 0.8 * n
    # validación de cada pliegue: tamaño natural (~1/5), sin sintéticos
    assert all(abs(v - n / 5) <= 1 for v in Espia.evaluaciones)


def test_metricas_y_seleccion():
    y = np.array([0, 0, 0, 0, 1, 1])
    p = np.array([0.1, 0.2, 0.6, 0.3, 0.8, 0.4])
    m = evaluate.compute_metrics(y, p)
    assert m["recall"] == pytest.approx(0.5)
    assert m["precision"] == pytest.approx(0.5)
    assert set(m) == set(evaluate.METRICS)
    res = {
        "a": {"mean": {"f2": 0.50, "auc": 0.9}},
        "b": {"mean": {"f2": 0.60, "auc": 0.7}},
        "c": {"mean": {"f2": 0.60, "auc": 0.8}},
    }
    assert evaluate.select_best(res) == "c"  # empate en F2 -> mayor AUC


def test_cargar_variante_sin_datos(tmp_path):
    with pytest.raises(FileNotFoundError, match="prepare"):
        train.load_variant("sin_sensibles", tmp_path)


def test_la_variante_sin_sensibles_tiene_menos_columnas(root):
    a = train.load_variant("completo", root)
    b = train.load_variant("sin_sensibles", root)
    assert a["X_tr"].shape[1] == 49 and b["X_tr"].shape[1] == 44
    assert len(a["y_te"]) == len(b["y_te"])


SOLO_SKLEARN = ["logreg", "random_forest"]


def test_final_registra_versiones_en_mlflow(root, tmp_path, monkeypatch):
    pytest.importorskip("mlflow")
    from retencion.models import tracking

    monkeypatch.chdir(tmp_path)  # que mlruns/ no se cree dentro del repositorio
    tracking.setup(f"sqlite:///{(tmp_path / 'mlflow.db').as_posix()}")

    r1 = train.run_final("completo", 3, 42, 2, True, root=root, models=SOLO_SKLEARN)
    r2 = train.run_final("sin_sensibles", 3, 42, 2, True, root=root, models=SOLO_SKLEARN)

    assert (r1["mlflow"]["version"], r2["mlflow"]["version"]) == (1, 2)
    assert set(r1["test_metrics"]) == set(evaluate.METRICS)
    c = r1["confusion"]
    assert c["tn"] + c["fp"] + c["fn"] + c["tp"] == len(r1["data"]["y_te"])

    # el umbral elegido en validación viaja con la versión registrada
    assert tracking.get_threshold(1) == pytest.approx(r1["threshold"], abs=0.005)
    assert 0.05 <= r1["threshold"] <= 0.95

    # se puede cargar una versión específica y da las mismas predicciones que el modelo entrenado
    X = r1["data"]["X_te"]
    v1 = tracking.load_model(1)
    np.testing.assert_allclose(v1.predict_proba(X), r1["model"].predict_proba(X))

    # promover una versión como 'champion' y cargarla por alias
    tracking.promote(2)
    champ = tracking.load_model("champion")
    X2 = r2["data"]["X_te"]
    np.testing.assert_allclose(champ.predict_proba(X2), r2["model"].predict_proba(X2))

    versiones = tracking.list_versions()
    assert [v["version"] for v in versiones] == [1, 2]
    assert versiones[1]["aliases"] == ["champion"]
    assert versiones[0]["variante"] == "completo" and versiones[1]["variante"] == "sin_sensibles"


def test_shap_suma_el_riesgo_y_agrupa_por_variable(root):
    pytest.importorskip("shap")
    from retencion.models import explain

    d = train.load_variant("completo", root)
    model = train.build_models(42, 2, ["logreg"])[0]["logreg"]().fit(d["X_bal"], d["y_bal"])
    cols = list(d["X_te"].columns)
    fuentes = explain.source_columns(cols, d["meta"]["columnas"]["nominales"])

    # las columnas one-hot se agrupan en su variable original; las numéricas quedan solas
    assert fuentes[cols.index("OverTime_Yes")] == "OverTime"
    assert fuentes[cols.index("JobRole_Manager")] == "JobRole"
    assert fuentes[cols.index("Department_Sales")] == "Department"
    assert fuentes[cols.index("Education")] == "Education"  # no se confunde con EducationField_*
    assert fuentes[cols.index("MonthlyIncome")] == "MonthlyIncome"

    expl = explain.make_explainer(model, d["X_tr"], n_background=10)
    X = d["X_te"].iloc[:3]
    vals = explain.shap_values(expl, X, nsamples=400)
    proba = model.predict_proba(X)[:, 1]
    # propiedad de aditividad: valor base + suma de SHAP = probabilidad predicha
    np.testing.assert_allclose(vals.sum(axis=1) + expl.expected_value, proba, atol=0.02)

    raw = pd.Series({"OverTime": "Yes", "MonthlyIncome": 3000})
    top = explain.top_factors(vals[0], fuentes, raw, k=5)
    assert len(top) == 5
    impactos = [abs(f["impacto"]) for f in top]
    assert impactos == sorted(impactos, reverse=True)
    assert all(f["direccion"] in ("aumenta el riesgo", "reduce el riesgo") for f in top)
    assert len({f["variable"] for f in top}) == 5  # sin variables repetidas


def test_umbral_se_elige_sin_ver_el_pliegue_evaluado():
    rng = np.random.default_rng(0)
    n = 200
    y = (rng.random(n) < 0.2).astype(int)
    oof = np.clip(0.3 * y + rng.random(n) * 0.7, 0, 1)
    idx = np.arange(n)
    folds = [{"va": idx[k::4]} for k in range(4)]
    res = evaluate.score_oof(y, oof, folds, tune_threshold=True)
    for k, f in enumerate(res["folds"]):
        otros = np.concatenate([folds[j]["va"] for j in range(4) if j != k])
        assert f["umbral"] == evaluate.best_threshold(y[otros], oof[otros])
    fijo = evaluate.score_oof(y, oof, folds, tune_threshold=False)
    assert all(f["umbral"] == evaluate.THRESHOLD for f in fijo["folds"])


def test_best_threshold_prioriza_recall():
    """F2 (recall pesa más) nunca elige un umbral más alto que F1 sobre los mismos datos."""
    rng = np.random.default_rng(1)
    y = (rng.random(500) < 0.2).astype(int)
    p = np.clip(0.25 * y + rng.normal(0.3, 0.2, 500), 0, 1)  # clases solapadas
    t2 = evaluate.best_threshold(y, p, beta=2)
    t1 = evaluate.best_threshold(y, p, beta=1)
    assert t2 <= t1
    assert evaluate.THRESHOLD_GRID.min() <= t2 <= evaluate.THRESHOLD_GRID.max()


def test_grillas_cortas_y_parejas():
    tam = {n: len(train.candidates(n, train.BASE_PARAMS[n])) for n in train.ALL_MODELS}
    assert tam == {"logreg": 4, "random_forest": 4, "gradient_boosting": 4, "mlp": 8}
    for n in train.ALL_MODELS:
        for c in train.candidates(n, train.BASE_PARAMS[n]):
            assert set(c) == set(train.BASE_PARAMS[n])  # misma estructura que la base


def test_busqueda_elige_la_mejor_configuracion(root):
    out = train.run_cv("completo", 3, 42, 2, False, root=root, models=["logreg"], search=True)
    tried = out["tried"]["logreg"]
    assert len(tried) == 4
    mejor = max(tried, key=lambda t: (t["mean"]["f2"], t["mean"]["auc"]))
    assert out["params"]["logreg"] == mejor["params"]
    assert out["results"]["logreg"]["mean"]["f2"] == pytest.approx(mejor["mean"]["f2"])
    assert 0.05 <= out["thresholds"]["logreg"] <= 0.95
    sin_busqueda = train.run_cv("completo", 3, 42, 2, False, root=root, models=["logreg"])
    assert len(sin_busqueda["tried"]["logreg"]) == 1


def test_seleccion_manual_del_modelo(root):
    r = train.run_final("completo", 3, 42, 2, False, root=root,
                        models=["logreg", "random_forest"], force_model="random_forest")
    assert r["best"] == "random_forest"
    assert r["auto_best"] in ("logreg", "random_forest")
    with pytest.raises(ValueError, match="no está entre"):
        train.run_final("completo", 3, 42, 2, False, root=root, models=["logreg"], force_model="mlp")
