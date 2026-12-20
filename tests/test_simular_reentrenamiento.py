"""Pruebas unitarias y de integración para scripts/simular_reentrenamiento.py."""
from __future__ import annotations

import csv
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from retencion.data import prepare as P
from retencion.models import train
from scripts.simular_reentrenamiento import (
    DEFAULT_DERIVA,
    DEFAULT_FILAS,
    DERIVA_SPECS,
    compare_predictions,
    compute_numerical_drift,
    compute_overtime_drift,
    compute_psi,
    evaluate_promotion_rule,
    format_console_summary,
    generate_simulated_batch,
    parse_args,
    parse_model_params,
    render_markdown_report,
    run_retraining_simulation,
)


@pytest.fixture(scope="module")
def sin_sensibles_split(raw_df):
    cat_cols, num_cols = P.feature_columns(exclude=P.SENSITIVE_COLS)
    feature_cols = cat_cols + num_cols
    X_tr, X_te, y_tr, y_te, ids_tr, ids_te = P.split_data(
        raw_df, seed=P.SEED, test_size=P.TEST_SIZE, feature_cols=feature_cols
    )
    return {
        "cat_cols": cat_cols,
        "num_cols": num_cols,
        "X_tr": X_tr,
        "X_te": X_te,
        "y_tr": y_tr,
        "y_te": y_te,
        "ids_tr": ids_tr,
        "ids_te": ids_te,
    }


# --------------------------------------------------------------------------- #
# 1. Generación del lote simulado (sin tocar la prueba)
# --------------------------------------------------------------------------- #
def test_generate_batch_tamanio_columnas_y_reproducibilidad(sin_sensibles_split):
    X_tr, y_tr = sin_sensibles_split["X_tr"], sin_sensibles_split["y_tr"]

    b1 = generate_simulated_batch(X_tr, y_tr, filas=300, semilla=77, deriva="leve")
    b2 = generate_simulated_batch(X_tr, y_tr, filas=300, semilla=77, deriva="leve")
    b3 = generate_simulated_batch(X_tr, y_tr, filas=300, semilla=78, deriva="leve")

    assert len(b1.X_lote) == 300
    assert len(b1.y_lote) == 300
    assert list(b1.X_lote.columns) == list(X_tr.columns)
    assert set(P.SENSITIVE_COLS).isdisjoint(b1.X_lote.columns)
    pd.testing.assert_frame_equal(b1.X_lote, b2.X_lote)
    pd.testing.assert_series_equal(b1.y_lote, b2.y_lote)
    assert not b1.X_lote.equals(b3.X_lote)


def test_generate_batch_ninguna_no_perturba_valores(sin_sensibles_split):
    X_tr, y_tr = sin_sensibles_split["X_tr"], sin_sensibles_split["y_tr"]

    batch = generate_simulated_batch(X_tr, y_tr, filas=250, semilla=12, deriva="ninguna")
    expected_X = X_tr.iloc[batch.source_positions].reset_index(drop=True)
    expected_y = pd.Series(y_tr.iloc[batch.source_positions].to_numpy(), name=y_tr.name)

    pd.testing.assert_frame_equal(batch.X_lote, expected_X)
    pd.testing.assert_series_equal(batch.y_lote, expected_y)


def test_generate_batch_deriva_progresiva_y_en_rango(sin_sensibles_split):
    X_tr, y_tr = sin_sensibles_split["X_tr"], sin_sensibles_split["y_tr"]
    num_cols = sin_sensibles_split["num_cols"]

    b_none = generate_simulated_batch(X_tr, y_tr, filas=600, semilla=42, deriva="ninguna")
    b_leve = generate_simulated_batch(X_tr, y_tr, filas=600, semilla=42, deriva="leve")
    b_mod = generate_simulated_batch(X_tr, y_tr, filas=600, semilla=42, deriva="moderada")

    # Rangos válidos y tipos enteros preservados para todas las numéricas.
    for batch in (b_none, b_leve, b_mod):
        for col in num_cols:
            assert batch.X_lote[col].min() >= X_tr[col].min()
            assert batch.X_lote[col].max() <= X_tr[col].max()
            assert pd.api.types.is_integer_dtype(batch.X_lote[col].dtype)
        assert set(batch.X_lote["OverTime"].unique()).issubset({"Yes", "No"})

    # MonthlyIncome baja más en moderada que en leve; OverTime='Yes' sube progresivamente.
    assert b_mod.X_lote["MonthlyIncome"].mean() < b_leve.X_lote["MonthlyIncome"].mean() < b_none.X_lote["MonthlyIncome"].mean()
    ot_none = (b_none.X_lote["OverTime"] == "Yes").mean()
    ot_leve = (b_leve.X_lote["OverTime"] == "Yes").mean()
    ot_mod = (b_mod.X_lote["OverTime"] == "Yes").mean()
    assert ot_mod > ot_leve > ot_none


def test_generate_batch_rechaza_entradas_invalidas_y_sensibles(sin_sensibles_split):
    X_tr, y_tr = sin_sensibles_split["X_tr"], sin_sensibles_split["y_tr"]

    with pytest.raises(ValueError, match="filas"):
        generate_simulated_batch(X_tr, y_tr, filas=0)
    with pytest.raises(ValueError, match="deriva"):
        generate_simulated_batch(X_tr, y_tr, deriva="extrema")

    X_con_sensible = X_tr.copy()
    X_con_sensible["Age"] = 30
    with pytest.raises(ValueError, match="sensibles"):
        generate_simulated_batch(X_con_sensible, y_tr)


def test_conjunto_de_prueba_nunca_participa_en_el_lote(sin_sensibles_split):
    """Demuestra con valores centinela exclusivos del test que jamás se filtran al lote."""
    X_tr = sin_sensibles_split["X_tr"].copy()
    X_te = sin_sensibles_split["X_te"].copy()
    y_tr = sin_sensibles_split["y_tr"].copy()
    ids_tr = sin_sensibles_split["ids_tr"]
    ids_te = sin_sensibles_split["ids_te"]

    # Los IDs de entrenamiento y prueba son estrictamente disjuntos.
    assert set(ids_tr).isdisjoint(set(ids_te))

    # Asignamos valores centinela exclusivos en DailyRate y MonthlyRate al conjunto de prueba.
    X_tr["DailyRate"] = np.arange(100, 100 + len(X_tr))
    X_te["DailyRate"] = np.arange(90000, 90000 + len(X_te))
    X_tr["MonthlyRate"] = np.arange(2000, 2000 + len(X_tr))
    X_te["MonthlyRate"] = np.arange(800000, 800000 + len(X_te))

    test_daily_sentinels = set(X_te["DailyRate"])
    test_monthly_sentinels = set(X_te["MonthlyRate"])

    for deriva in DERIVA_SPECS:
        batch = generate_simulated_batch(X_tr, y_tr, filas=400, semilla=99, deriva=deriva)
        # Todas las posiciones muestreadas pertenecen estrictamente a train.
        assert batch.source_positions.min() >= 0
        assert batch.source_positions.max() < len(X_tr)
        sampled_ids = set(ids_tr.iloc[batch.source_positions])
        assert sampled_ids.isdisjoint(set(ids_te))
        # Ningún valor centinela del test aparece en el lote.
        assert test_daily_sentinels.isdisjoint(set(batch.X_lote["DailyRate"]))
        assert test_monthly_sentinels.isdisjoint(set(batch.X_lote["MonthlyRate"]))

    # Mutar X_te no altera en absoluto el lote generado.
    batch_antes = generate_simulated_batch(X_tr, y_tr, filas=200, semilla=55, deriva="leve")
    X_te["MonthlyIncome"] = 999999
    batch_despues = generate_simulated_batch(X_tr, y_tr, filas=200, semilla=55, deriva="leve")
    pd.testing.assert_frame_equal(batch_antes.X_lote, batch_despues.X_lote)


# --------------------------------------------------------------------------- #
# 2. Cálculo de deriva (PSI, KS, top 5 y OverTime)
# --------------------------------------------------------------------------- #
def test_compute_psi_identico_vs_desplazado():
    rng = np.random.default_rng(7)
    ref = rng.normal(100, 15, size=1000)
    assert compute_psi(ref, ref) == pytest.approx(0.0, abs=1e-9)

    shifted = ref + 25.0
    psi_shifted = compute_psi(ref, shifted)
    assert psi_shifted > 0.25

    # Variable discreta con pocos valores (como PerformanceRating {3, 4}).
    disc_ref = np.array([3] * 85 + [4] * 15)
    disc_act = np.array([3] * 50 + [4] * 50)
    psi_disc = compute_psi(disc_ref, disc_act)
    assert np.isfinite(psi_disc) and psi_disc > 0.10


def test_compute_numerical_drift_y_overtime(sin_sensibles_split):
    X_tr, y_tr = sin_sensibles_split["X_tr"], sin_sensibles_split["y_tr"]
    num_cols = sin_sensibles_split["num_cols"]

    b_none = generate_simulated_batch(X_tr, y_tr, filas=500, semilla=42, deriva="ninguna")
    b_mod = generate_simulated_batch(X_tr, y_tr, filas=500, semilla=42, deriva="moderada")

    all_none, top5_none = compute_numerical_drift(X_tr, b_none.X_lote, num_cols, top_k=5)
    all_mod, top5_mod = compute_numerical_drift(X_tr, b_mod.X_lote, num_cols, top_k=5)

    assert len(all_mod) == len(num_cols)
    assert len(top5_mod) == 5
    # Orden descendente por PSI.
    psis = [r.psi for r in all_mod]
    assert psis == sorted(psis, reverse=True)
    # La deriva moderada genera mayor PSI máximo que la ausencia de deriva.
    assert top5_mod[0].psi > top5_none[0].psi
    assert top5_mod[0].ks_stat > top5_none[0].ks_stat
    # Todas las métricas son finitas y válidas.
    for row in all_mod:
        assert np.isfinite(row.psi) and row.psi >= 0.0
        assert 0.0 <= row.ks_stat <= 1.0
        assert 0.0 <= row.ks_pvalue <= 1.0

    ot_mod = compute_overtime_drift(X_tr, b_mod.X_lote)
    assert ot_mod.delta_pp > 10.0
    assert ot_mod.psi > 0.05


# --------------------------------------------------------------------------- #
# 3. Comparación de predicciones y regla de promoción
# --------------------------------------------------------------------------- #
def test_compare_predictions_cambios_y_probabilidades():
    y = np.array([0, 0, 0, 1, 1, 1])
    p1 = np.array([0.10, 0.20, 0.60, 0.40, 0.70, 0.80])
    p2 = np.array([0.15, 0.55, 0.45, 0.65, 0.60, 0.90])
    # Con umbral 0.50:
    # pred1 = [0, 0, 1, 0, 1, 1]
    # pred2 = [0, 1, 0, 1, 1, 1] -> cambian índices 1 (0->1), 2 (1->0), 3 (0->1)
    comp = compare_predictions(y, p1, 0.50, p2, 0.50)
    assert comp.n_test == 6
    assert comp.changed_count == 3
    assert comp.changed_pct == pytest.approx(0.5)
    assert comp.changed_to_risk == 2
    assert comp.changed_to_no_risk == 1
    assert comp.mean_abs_proba_diff == pytest.approx(np.mean(np.abs(p2 - p1)))
    assert comp.confusion_v2["tp"] == 3
    assert comp.confusion_v1["tp"] == 2


@pytest.mark.parametrize(
    ("m1", "m2", "promote_req", "exp_cumple", "exp_promovido", "exp_champ"),
    [
        # Cumple ambos, sin --promover -> no promueve, conserva v1
        ({"recall": 0.65, "f1": 0.36}, {"recall": 0.70, "f1": 0.40}, False, True, False, 1),
        # Cumple ambos, con --promover -> promueve a v2
        ({"recall": 0.65, "f1": 0.36}, {"recall": 0.70, "f1": 0.40}, True, True, True, 2),
        # Igualdad exacta (>=) con --promover -> cumple y promueve
        ({"recall": 0.65, "f1": 0.36}, {"recall": 0.65, "f1": 0.36}, True, True, True, 2),
        # Recall empeora aunque F1 mejore -> no cumple ni con --promover
        ({"recall": 0.65, "f1": 0.36}, {"recall": 0.64, "f1": 0.50}, True, False, False, 1),
        # F1 empeora aunque recall mejore -> no cumple ni con --promover
        ({"recall": 0.65, "f1": 0.36}, {"recall": 0.80, "f1": 0.35}, True, False, False, 1),
        # Ambos empeoran -> no cumple
        ({"recall": 0.65, "f1": 0.36}, {"recall": 0.50, "f1": 0.25}, False, False, False, 1),
    ],
)
def test_regla_de_promocion_casos(m1, m2, promote_req, exp_cumple, exp_promovido, exp_champ):
    dec = evaluate_promotion_rule(
        m1, m2, version_v1=1, version_v2=2, promote_requested=promote_req
    )
    assert dec.cumple_regla is exp_cumple
    assert dec.promovido is exp_promovido
    assert dec.champion_final == exp_champ
    assert len(dec.razon) > 10


def test_parse_model_params_mlp_y_parse_args():
    raw_params = {
        "hidden": "(64, 32)",
        "dropout": "0.5",
        "lr": "0.001",
        "weight_decay": "0.01",
        "epochs": "60",
        "batch_size": "64",
    }
    parsed = parse_model_params("mlp", raw_params)
    assert parsed == {
        "hidden": (64, 32),
        "dropout": 0.5,
        "lr": 0.001,
        "weight_decay": 0.01,
        "epochs": 60,
        "batch_size": 64,
    }
    args = parse_args([])
    assert args.filas == DEFAULT_FILAS
    assert args.deriva == DEFAULT_DERIVA
    assert args.promover is False


# --------------------------------------------------------------------------- #
# 4. Integración aislada con MLflow, reportes y conservación del test
# --------------------------------------------------------------------------- #
def test_flujo_completo_aislado_mlflow_y_reportes(raw_csv, tmp_path, monkeypatch):
    pytest.importorskip("mlflow")
    from mlflow import MlflowClient
    from retencion.models import tracking

    monkeypatch.chdir(tmp_path)
    repo_root = tmp_path / "repo"
    data_dir = repo_root / "data" / "processed" / "sin_sensibles"
    model_dir = repo_root / "models" / "preprocessor" / "sin_sensibles"
    P.run(raw_csv, data_dir, model_dir, exclude=P.SENSITIVE_COLS)

    test_csv_bytes_antes = (data_dir / "test.csv").read_bytes()

    tracking_uri = f"sqlite:///{(tmp_path / 'mlflow.db').as_posix()}"
    tracking.setup(tracking_uri)

    # Registrar v1 (MLP con pocas épocas para que la prueba sea rápida) y promoverlo a champion.
    r1 = train.run_final(
        "sin_sensibles",
        folds=3,
        seed=42,
        mlp_epochs=3,
        use_mlflow=True,
        root=repo_root,
        models=["mlp"],
        force_model="mlp",
    )
    assert r1["mlflow"]["version"] == 1
    tracking.promote(1)

    out_dir = tmp_path / "reports"
    summary = run_retraining_simulation(
        filas=200,
        semilla=123,
        deriva="leve",
        promover=False,
        raw_csv_path=Path(raw_csv),
        root=repo_root,
        output_dir=out_dir,
        tracking_uri=tracking_uri,
        folds=3,
    )

    # El conjunto de prueba en disco quedó bit a bit intacto.
    assert (data_dir / "test.csv").read_bytes() == test_csv_bytes_antes
    assert summary.filas_test == 294
    assert summary.version_v1 == 1
    assert summary.version_v2 == 2
    assert summary.promotion.promovido is False
    assert summary.promotion.champion_final == 1

    # Verificar registro en MLflow existente y etiquetas obligatorias en v2.
    client = MlflowClient()
    v2_mv = client.get_model_version(tracking.MODEL_NAME, "2")
    assert v2_mv.tags["origen"] == "simulado"
    assert v2_mv.tags["filas_lote"] == "200"
    assert v2_mv.tags["deriva"] == "leve"
    assert v2_mv.tags["variante"] == "sin_sensibles"
    assert v2_mv.tags["modelo"] == "mlp"

    # Champion sigue siendo v1 porque no se pasó --promover.
    versions = tracking.list_versions()
    assert [v["version"] for v in versions] == [1, 2]
    assert versions[0]["aliases"] == ["champion"]
    assert versions[1]["aliases"] == []

    # Verificar reportes Markdown y CSV (sin rutas absolutas sensibles ni PII).
    md_path = out_dir / "reentrenamiento_simulado.md"
    csv_path = out_dir / "reentrenamiento_simulado.csv"
    assert md_path.exists()
    assert csv_path.exists()

    md_text = md_path.read_text(encoding="utf-8")
    assert "LOTE SIMULADO" in md_text
    assert "Top 5 variables numéricas con mayor deriva" in md_text
    assert "Decisión de promoción" in md_text
    assert str(tmp_path) not in md_text

    with csv_path.open("r", encoding="utf-8-sig", newline="") as fh:
        csv_rows = list(csv.DictReader(fh))
    secciones = {r["seccion"] for r in csv_rows}
    assert {"parametros", "metricas_test", "matriz_confusion", "cambios_prediccion", "deriva_numerica", "deriva_categorica", "promocion"} <= secciones
    assert str(tmp_path) not in csv_path.read_text(encoding="utf-8-sig")

    console = format_console_summary(summary)
    assert "Reentrenamiento simulado" in console
    assert f"v{summary.version_v2}" in console


def test_promover_en_mlflow_solo_si_cumple_regla(raw_csv, tmp_path, monkeypatch):
    pytest.importorskip("mlflow")
    import scripts.simular_reentrenamiento as mod
    from retencion.models import tracking

    monkeypatch.chdir(tmp_path)
    repo_root = tmp_path / "repo"
    data_dir = repo_root / "data" / "processed" / "sin_sensibles"
    model_dir = repo_root / "models" / "preprocessor" / "sin_sensibles"
    P.run(raw_csv, data_dir, model_dir, exclude=P.SENSITIVE_COLS)

    tracking_uri = f"sqlite:///{(tmp_path / 'mlflow.db').as_posix()}"
    tracking.setup(tracking_uri)

    train.run_final(
        "sin_sensibles",
        folds=3,
        seed=42,
        mlp_epochs=2,
        use_mlflow=True,
        root=repo_root,
        models=["logreg"],
        force_model="logreg",
    )
    tracking.promote(1)

    orig_compare = mod.compare_predictions

    # Caso 1: v2 empeora recall -> aunque se pase promover=True, conserva v1.
    def fake_compare_peor(y_te, p1, t1, p2, t2):
        res = orig_compare(y_te, p1, t1, p2, t2)
        m1 = {**res.metrics_v1, "recall": 0.70, "f1": 0.40}
        m2 = {**res.metrics_v2, "recall": 0.60, "f1": 0.45}
        return mod.ComparisonResult(**{**res.__dict__, "metrics_v1": m1, "metrics_v2": m2})

    monkeypatch.setattr(mod, "compare_predictions", fake_compare_peor)
    s_no = run_retraining_simulation(
        filas=150,
        semilla=10,
        deriva="ninguna",
        promover=True,
        raw_csv_path=Path(raw_csv),
        root=repo_root,
        output_dir=tmp_path / "out1",
        tracking_uri=tracking_uri,
        folds=3,
    )
    assert s_no.promotion.cumple_regla is False
    assert s_no.promotion.promovido is False
    assert s_no.promotion.champion_final == 1
    assert [v["version"] for v in tracking.list_versions() if "champion" in v["aliases"]] == [1]

    # Caso 2: v2 cumple recall y F1 >= v1 con promover=True -> promueve v3 a champion.
    def fake_compare_mejor(y_te, p1, t1, p2, t2):
        res = orig_compare(y_te, p1, t1, p2, t2)
        m1 = {**res.metrics_v1, "recall": 0.60, "f1": 0.35}
        m2 = {**res.metrics_v2, "recall": 0.65, "f1": 0.38}
        return mod.ComparisonResult(**{**res.__dict__, "metrics_v1": m1, "metrics_v2": m2})

    monkeypatch.setattr(mod, "compare_predictions", fake_compare_mejor)
    s_si = run_retraining_simulation(
        filas=150,
        semilla=11,
        deriva="leve",
        promover=True,
        raw_csv_path=Path(raw_csv),
        root=repo_root,
        output_dir=tmp_path / "out2",
        tracking_uri=tracking_uri,
        folds=3,
    )
    assert s_si.promotion.cumple_regla is True
    assert s_si.promotion.promovido is True
    assert s_si.promotion.champion_final == s_si.version_v2
    assert [v["version"] for v in tracking.list_versions() if "champion" in v["aliases"]] == [
        s_si.version_v2
    ]

