"""Pruebas de HU10: preparación del dataset sin fuga de datos."""
import joblib
import numpy as np
import pandas as pd
import pytest

from retencion.data import prepare as P


@pytest.fixture(scope="module")
def prepared(tmp_path_factory, raw_csv, raw_df):
    base = tmp_path_factory.mktemp("out")
    data_dir, model_dir = base / "processed", base / "model"
    meta = P.run(raw_csv, data_dir, model_dir)
    return {
        "meta": meta,
        "data_dir": data_dir,
        "model_dir": model_dir,
        "df": raw_df,
        "train_res": pd.read_csv(data_dir / "train_resampled.csv"),
        "train_orig": pd.read_csv(data_dir / "train_original.csv"),
        "test": pd.read_csv(data_dir / "test.csv"),
        "ids": pd.read_csv(data_dir / "split_ids.csv"),
        "pre": joblib.load(model_dir / "preprocessor.joblib"),
    }


def test_split_estratificado_y_disjunto(prepared):
    ids, df = prepared["ids"], prepared["df"]
    train_ids = set(ids.loc[ids.split == "train", P.ID_COL])
    test_ids = set(ids.loc[ids.split == "test", P.ID_COL])
    assert not train_ids & test_ids
    assert train_ids | test_ids == set(df[P.ID_COL])
    assert len(test_ids) == pytest.approx(0.2 * len(df), abs=1)

    clases = prepared["meta"]["clases"]
    tasa = clases["dataset_completo"]["tasa_renuncia"]
    assert clases["train_original"]["tasa_renuncia"] == pytest.approx(tasa, abs=0.005)
    assert clases["test"]["tasa_renuncia"] == pytest.approx(tasa, abs=0.005)


def test_smote_solo_en_entrenamiento(prepared):
    clases = prepared["meta"]["clases"]
    # entrenamiento balanceado 50/50
    assert clases["train_balanceado"]["renuncia"] == clases["train_balanceado"]["se_queda"]
    # los sintéticos son exactamente la diferencia respecto del entrenamiento original
    sinteticos = prepared["meta"]["balanceo"]["sinteticos_generados"]
    assert sinteticos == clases["train_balanceado"]["n"] - clases["train_original"]["n"] > 0
    # la prueba conserva su desbalance y su tamaño reales
    assert clases["test"]["n"] == len(prepared["test"])
    assert clases["test"]["tasa_renuncia"] < 0.25


def test_preprocesador_ajustado_solo_con_entrenamiento(prepared):
    """La media del escalador debe ser la del entrenamiento, no la de todo el dataset."""
    df = prepared["df"]
    X_train, *_ = P.split_data(df)
    scaler = prepared["pre"].named_transformers_["num"]
    i = P.NUM_COLS.index("MonthlyIncome")
    assert scaler.mean_[i] == pytest.approx(X_train["MonthlyIncome"].mean())
    assert scaler.mean_[i] != pytest.approx(df["MonthlyIncome"].mean())


def test_prueba_intacta(prepared):
    """test.csv es solo la transformación de los datos reales de prueba."""
    _, X_test, _, y_test, *_ = P.split_data(prepared["df"])
    esperado = prepared["pre"].transform(X_test).reset_index(drop=True)
    obtenido = prepared["test"].drop(columns=P.TARGET)
    np.testing.assert_allclose(obtenido.to_numpy(), esperado.to_numpy(), atol=1e-9)
    assert prepared["test"][P.TARGET].tolist() == y_test.tolist()


def test_sinteticos_son_validos(prepared):
    tr = prepared["train_res"].drop(columns=P.TARGET)
    pre = prepared["pre"]

    # dummies: solo 0/1
    dummies = [c for c in tr.columns if c not in P.NUM_COLS]
    assert set(np.unique(tr[dummies].to_numpy())) <= {0.0, 1.0}

    # numéricas enteras siguen siendo enteras y dentro del rango real
    X_train, *_ = P.split_data(prepared["df"])
    orig = pre.named_transformers_["num"].inverse_transform(tr[P.NUM_COLS].to_numpy())
    orig = pd.DataFrame(orig, columns=P.NUM_COLS)
    for col in ["JobLevel", "Education", "WorkLifeBalance", "StockOptionLevel"]:
        redondeado = np.rint(orig[col])  # el ruido de punto flotante (~1e-16) no cuenta
        assert np.allclose(orig[col], redondeado)
        assert redondeado.between(X_train[col].min(), X_train[col].max()).all()


def test_columnas_de_salida(prepared):
    meta = prepared["meta"]
    nombres = meta["variables_salida"]
    assert meta["n_variables_entrada"] == 30
    assert meta["n_variables_salida"] == 49  # 23 numéricas + 26 de one-hot
    for descartada in [P.ID_COL, *P.CONSTANT_COLS]:
        assert descartada not in nombres
    for nombre in ["OverTime_Yes", "Gender_Male", "Department_Sales", "MonthlyIncome"]:
        assert nombre in nombres
    assert list(prepared["train_res"].columns) == nombres + [P.TARGET]


def test_reproducible(raw_csv, tmp_path, prepared):
    P.run(raw_csv, tmp_path / "d", tmp_path / "m")
    otra = pd.read_csv(tmp_path / "d" / "train_resampled.csv")
    pd.testing.assert_frame_equal(otra, prepared["train_res"])


def test_validaciones_de_entrada(raw_df, tmp_path):
    sin_columna = tmp_path / "a.csv"
    raw_df.drop(columns=["OverTime"]).to_csv(sin_columna, index=False)
    with pytest.raises(ValueError, match="Faltan columnas"):
        P.load_raw(sin_columna)

    con_nulos = tmp_path / "b.csv"
    df = raw_df.copy()
    df.loc[0, "Age"] = np.nan
    df.to_csv(con_nulos, index=False)
    with pytest.raises(ValueError, match="nulos"):
        P.load_raw(con_nulos)

    objetivo_raro = tmp_path / "c.csv"
    df = raw_df.copy()
    df["Attrition"] = df["Attrition"].replace({"Yes": "Sí"})
    df.to_csv(objetivo_raro, index=False)
    with pytest.raises(ValueError, match="Yes/No"):
        P.load_raw(objetivo_raro)


def test_variante_sin_sensibles(tmp_path, raw_csv, prepared):
    """Excluir variables sensibles no debe cambiar la división: la comparación es justa."""
    meta = P.run(raw_csv, tmp_path / "d", tmp_path / "m", exclude=P.SENSITIVE_COLS)

    nombres = meta["variables_salida"]
    assert meta["n_variables_entrada"] == 27
    assert meta["n_variables_salida"] == 44
    assert not any(n.startswith(("Age", "Gender", "MaritalStatus")) for n in nombres)
    assert meta["columnas"]["excluidas"] == sorted(P.SENSITIVE_COLS)

    # mismas personas en train y test que en la variante completa
    ids_a = prepared["ids"].sort_values(P.ID_COL).reset_index(drop=True)
    ids_b = pd.read_csv(tmp_path / "d" / "split_ids.csv").sort_values(P.ID_COL).reset_index(drop=True)
    pd.testing.assert_frame_equal(ids_a, ids_b)

    # y mismo objetivo en la prueba
    test_b = pd.read_csv(tmp_path / "d" / "test.csv")
    assert test_b[P.TARGET].tolist() == prepared["test"][P.TARGET].tolist()

    # el balanceo sigue siendo 50/50 solo en entrenamiento
    c = meta["clases"]
    assert c["train_balanceado"]["renuncia"] == c["train_balanceado"]["se_queda"]


def test_excluir_columna_inexistente(raw_csv, tmp_path):
    with pytest.raises(ValueError, match="no son variables de entrada"):
        P.run(raw_csv, tmp_path / "d", tmp_path / "m", exclude=["NoExiste"])
