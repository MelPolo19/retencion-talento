"""HU10 — Preparar y balancear el dataset (IBM HR Analytics Attrition).

Orden de las operaciones (diseñado para evitar fuga de datos):

1. Validar el CSV, codificar el objetivo (Yes/No -> 1/0) y quedarse con las
   columnas útiles. Son operaciones sin ajuste: no aprenden nada de los datos.
2. División entrenamiento/prueba ESTRATIFICADA, antes de cualquier
   transformación que se ajuste con los datos.
3. Ajustar el preprocesador (escalado + one-hot) SOLO con entrenamiento.
4. Aplicar SMOTENC SOLO sobre entrenamiento. El conjunto de prueba no se toca.
5. Transformar, guardar los artefactos y escribir la metadata.

Uso:
    python -m retencion.data.prepare --input data/raw/WA_Fn-UseC_-HR-Employee-Attrition.csv
"""
from __future__ import annotations

import argparse
import hashlib
import json
import warnings
from datetime import datetime, timezone
from pathlib import Path

import imblearn
import joblib
import numpy as np
import pandas as pd
import sklearn
from imblearn.over_sampling import SMOTENC
from sklearn.compose import ColumnTransformer
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import OneHotEncoder, OrdinalEncoder, StandardScaler

ROOT = Path(__file__).resolve().parents[3]

SEED = 42
TEST_SIZE = 0.2

TARGET = "Attrition"
ID_COL = "EmployeeNumber"  # identificador: no es predictivo, se conserva solo para trazabilidad
CONSTANT_COLS = ["EmployeeCount", "Over18", "StandardHours"]  # un único valor en todo el dataset

# Variables nominales (se codifican con one-hot).
CAT_COLS = [
    "BusinessTravel",
    "Department",
    "EducationField",
    "Gender",
    "JobRole",
    "MaritalStatus",
    "OverTime",
]

# Variables numéricas. Incluye las ordinales (Education, JobLevel, las escalas de
# satisfacción 1-4, StockOptionLevel...), que se tratan como numéricas.
NUM_COLS = [
    "Age",
    "DailyRate",
    "DistanceFromHome",
    "Education",
    "EnvironmentSatisfaction",
    "HourlyRate",
    "JobInvolvement",
    "JobLevel",
    "JobSatisfaction",
    "MonthlyIncome",
    "MonthlyRate",
    "NumCompaniesWorked",
    "PercentSalaryHike",
    "PerformanceRating",
    "RelationshipSatisfaction",
    "StockOptionLevel",
    "TotalWorkingYears",
    "TrainingTimesLastYear",
    "WorkLifeBalance",
    "YearsAtCompany",
    "YearsInCurrentRole",
    "YearsSinceLastPromotion",
    "YearsWithCurrManager",
]

FEATURE_COLS = CAT_COLS + NUM_COLS

# Variables personales que el equipo decidió evaluar con y sin (ver docs/dataset.md, sección 7).
SENSITIVE_COLS = ["Age", "Gender", "MaritalStatus"]


def feature_columns(exclude=()):
    """Devuelve (nominales, numéricas) quitando las columnas indicadas."""
    exclude = set(exclude)
    unknown = exclude - set(FEATURE_COLS)
    if unknown:
        raise ValueError(f"Columnas a excluir que no son variables de entrada: {sorted(unknown)}")
    return (
        [c for c in CAT_COLS if c not in exclude],
        [c for c in NUM_COLS if c not in exclude],
    )


# --------------------------------------------------------------------------- #
# 1. Carga y validación
# --------------------------------------------------------------------------- #
def load_raw(path: str | Path) -> pd.DataFrame:
    """Lee el CSV y valida que tenga el esquema esperado."""
    df = pd.read_csv(path)

    required = set(FEATURE_COLS + CONSTANT_COLS + [ID_COL, TARGET])
    missing = required - set(df.columns)
    if missing:
        raise ValueError(f"Faltan columnas en el CSV: {sorted(missing)}")

    extra = set(df.columns) - required
    if extra:
        warnings.warn(f"Columnas no previstas (se ignoran): {sorted(extra)}")

    nulls = df[sorted(required)].isna().sum()
    nulls = nulls[nulls > 0]
    if not nulls.empty:
        raise ValueError(f"El dataset tiene valores nulos: {nulls.to_dict()}")

    for col in CONSTANT_COLS:
        if df[col].nunique() != 1:
            raise ValueError(f"'{col}' se esperaba constante y no lo es.")

    if set(df[TARGET].unique()) != {"Yes", "No"}:
        raise ValueError(f"'{TARGET}' debe contener solo Yes/No: {df[TARGET].unique()}")

    if df[ID_COL].duplicated().any():
        raise ValueError(f"'{ID_COL}' tiene valores repetidos.")

    return df


# --------------------------------------------------------------------------- #
# 2. División estratificada (previa a cualquier transformación ajustada)
# --------------------------------------------------------------------------- #
def split_data(
    df: pd.DataFrame, seed: int = SEED, test_size: float = TEST_SIZE, feature_cols=None
):
    """Codifica el objetivo, descarta columnas sin valor predictivo y divide."""
    y = (df[TARGET] == "Yes").astype(int)
    X = df[list(feature_cols) if feature_cols is not None else FEATURE_COLS]
    ids = df[ID_COL]
    return train_test_split(
        X, y, ids, test_size=test_size, stratify=y, random_state=seed
    )  # X_train, X_test, y_train, y_test, ids_train, ids_test


# --------------------------------------------------------------------------- #
# 3. Preprocesador (se ajusta solo con entrenamiento)
# --------------------------------------------------------------------------- #
def build_preprocessor(cat_cols=None, num_cols=None) -> ColumnTransformer:
    """Escalado de numéricas + one-hot de nominales, con nombres de columna legibles.

    Las binarias (Gender, OverTime) quedan en una sola columna (p. ej. OverTime_Yes);
    esto mantiene los nombres limpios para los gráficos SHAP del Sprint 2.
    """
    cat_cols = CAT_COLS if cat_cols is None else cat_cols
    num_cols = NUM_COLS if num_cols is None else num_cols
    pre = ColumnTransformer(
        transformers=[
            ("num", StandardScaler(), num_cols),
            (
                "cat",
                OneHotEncoder(
                    drop="if_binary", handle_unknown="ignore", sparse_output=False
                ),
                cat_cols,
            ),
        ],
        verbose_feature_names_out=False,
    )
    pre.set_output(transform="pandas")
    return pre


# --------------------------------------------------------------------------- #
# 4. SMOTENC sobre entrenamiento
# --------------------------------------------------------------------------- #
def resample_train(
    X_train: pd.DataFrame, y_train: pd.Series, seed: int = SEED, cat_cols=None, num_cols=None
):
    """Balancea la clase minoritaria con SMOTENC, en el espacio original.

    SMOTENC (variante de SMOTE para datos mixtos) mantiene las categorías como
    categorías válidas, en lugar de crear fracciones en columnas one-hot. Se aplica
    antes de transformar y el resultado se transforma con el preprocesador ya
    ajustado a los datos reales de entrenamiento.
    """
    cat_cols = CAT_COLS if cat_cols is None else cat_cols
    num_cols = NUM_COLS if num_cols is None else num_cols
    feature_cols = cat_cols + num_cols
    cat_encoder = OrdinalEncoder()
    n_num = len(num_cols)

    X_num = X_train[num_cols].to_numpy(dtype=float)
    X_cat = cat_encoder.fit_transform(X_train[cat_cols])
    X_mixed = np.hstack([X_num, X_cat])

    smote = SMOTENC(
        categorical_features=list(range(n_num, n_num + len(cat_cols))),
        random_state=seed,
    )
    X_res, y_res = smote.fit_resample(X_mixed, y_train.to_numpy())

    # Numéricas: las que eran enteras siguen siendo enteras y dentro del rango real.
    num_res = X_res[:, :n_num].copy()
    is_integer = (X_train[num_cols] % 1 == 0).all().to_numpy()
    lo = X_train[num_cols].min().to_numpy(dtype=float)
    hi = X_train[num_cols].max().to_numpy(dtype=float)
    num_res[:, is_integer] = np.rint(num_res[:, is_integer])
    num_res = np.clip(num_res, lo, hi)

    # Categóricas: volver de código ordinal a la etiqueta original.
    cat_res = cat_encoder.inverse_transform(np.rint(X_res[:, n_num:]).astype(int))

    X_resampled = pd.concat(
        [
            pd.DataFrame(cat_res, columns=cat_cols),
            pd.DataFrame(num_res, columns=num_cols),
        ],
        axis=1,
    )[feature_cols]
    for col in num_cols:  # recuperar el dtype entero donde corresponde
        if (X_train[col] % 1 == 0).all():
            X_resampled[col] = X_resampled[col].astype(int)

    return X_resampled, pd.Series(y_res, name=TARGET)


# --------------------------------------------------------------------------- #
# Orquestación
# --------------------------------------------------------------------------- #
def _class_summary(y: pd.Series) -> dict:
    y = pd.Series(y)
    return {
        "n": int(len(y)),
        "renuncia": int((y == 1).sum()),
        "se_queda": int((y == 0).sum()),
        "tasa_renuncia": round(float((y == 1).mean()), 4),
    }


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(
    input_path: str | Path,
    data_dir: str | Path,
    model_dir: str | Path,
    seed: int = SEED,
    test_size: float = TEST_SIZE,
    exclude=(),
) -> dict:
    input_path, data_dir, model_dir = Path(input_path), Path(data_dir), Path(model_dir)
    data_dir.mkdir(parents=True, exist_ok=True)
    model_dir.mkdir(parents=True, exist_ok=True)

    cat_cols, num_cols = feature_columns(exclude)
    feature_cols = cat_cols + num_cols

    df = load_raw(input_path)
    X_train, X_test, y_train, y_test, ids_train, ids_test = split_data(
        df, seed, test_size, feature_cols
    )

    preprocessor = build_preprocessor(cat_cols, num_cols)
    preprocessor.fit(X_train)  # solo entrenamiento

    X_res, y_res = resample_train(X_train, y_train, seed, cat_cols, num_cols)

    train_original = preprocessor.transform(X_train)
    train_resampled = preprocessor.transform(X_res)
    test = preprocessor.transform(X_test)  # prueba intacta: solo se transforma

    def _save(features: pd.DataFrame, target, name: str) -> None:
        out = features.reset_index(drop=True).copy()
        out[TARGET] = pd.Series(target).reset_index(drop=True)
        out.to_csv(data_dir / name, index=False)

    _save(train_original, y_train, "train_original.csv")  # sin SMOTE (para validación cruzada)
    _save(train_resampled, y_res, "train_resampled.csv")  # con SMOTENC
    _save(test, y_test, "test.csv")

    pd.concat(
        [
            pd.DataFrame({ID_COL: ids_train.to_numpy(), "split": "train"}),
            pd.DataFrame({ID_COL: ids_test.to_numpy(), "split": "test"}),
        ]
    ).to_csv(data_dir / "split_ids.csv", index=False)

    joblib.dump(preprocessor, model_dir / "preprocessor.joblib")

    metadata = {
        "creado_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "entrada": {"archivo": input_path.name, "sha256": _sha256(input_path)},
        "semilla": seed,
        "test_size": test_size,
        "versiones": {
            "pandas": pd.__version__,
            "numpy": np.__version__,
            "scikit-learn": sklearn.__version__,
            "imbalanced-learn": imblearn.__version__,
        },
        "columnas": {
            "objetivo": TARGET,
            "identificador_descartado": ID_COL,
            "constantes_descartadas": CONSTANT_COLS,
            "nominales": cat_cols,
            "numericas": num_cols,
            "excluidas": sorted(exclude),
        },
        "n_variables_entrada": len(feature_cols),
        "n_variables_salida": len(preprocessor.get_feature_names_out()),
        "variables_salida": list(preprocessor.get_feature_names_out()),
        "balanceo": {
            "metodo": "SMOTENC (solo entrenamiento)",
            "sinteticos_generados": int(len(X_res) - len(X_train)),
        },
        "clases": {
            "dataset_completo": _class_summary((df[TARGET] == "Yes").astype(int)),
            "train_original": _class_summary(y_train),
            "train_balanceado": _class_summary(y_res),
            "test": _class_summary(y_test),
        },
    }
    (data_dir / "metadata.json").write_text(
        json.dumps(metadata, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    return metadata


def main() -> None:
    parser = argparse.ArgumentParser(description="HU10: preparar y balancear el dataset")
    parser.add_argument(
        "--input",
        default=ROOT / "data" / "raw" / "WA_Fn-UseC_-HR-Employee-Attrition.csv",
        type=Path,
    )
    parser.add_argument("--data-dir", default=None, type=Path)
    parser.add_argument("--model-dir", default=None, type=Path)
    parser.add_argument("--seed", default=SEED, type=int)
    parser.add_argument(
        "--exclude-sensitive",
        action="store_true",
        help=f"Excluye {', '.join(SENSITIVE_COLS)}; salida en la subcarpeta 'sin_sensibles'.",
    )
    args = parser.parse_args()

    sub = Path("sin_sensibles") if args.exclude_sensitive else Path()
    args.data_dir = args.data_dir or ROOT / "data" / "processed" / sub
    args.model_dir = args.model_dir or ROOT / "models" / "preprocessor" / sub
    exclude = SENSITIVE_COLS if args.exclude_sensitive else ()

    meta = run(args.input, args.data_dir, args.model_dir, seed=args.seed, exclude=exclude)

    print("Dataset preparado.")
    for nombre, c in meta["clases"].items():
        print(f"  {nombre:<17} n={c['n']:>5}  renuncia={c['renuncia']:>5}  tasa={c['tasa_renuncia']:.2%}")
    print(f"  variables: {meta['n_variables_entrada']} -> {meta['n_variables_salida']}")
    print(f"  artefactos en: {args.data_dir} y {args.model_dir}")


if __name__ == "__main__":
    main()
