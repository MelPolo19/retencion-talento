"""Datos sintéticos con el MISMO esquema que el dataset IBM HR (35 columnas).

Solo sirven para probar la lógica del pipeline sin depender del CSV de Kaggle.
No representan relaciones reales entre las variables.
"""
import numpy as np
import pandas as pd
import pytest

N = 1470
N_RENUNCIAS = 237  # ~16 %, como el dataset real


def make_synthetic_hr(seed: int = 0) -> pd.DataFrame:
    rng = np.random.default_rng(seed)

    def ri(lo, hi):  # entero en [lo, hi]
        return rng.integers(lo, hi + 1, N)

    attrition = np.array(["Yes"] * N_RENUNCIAS + ["No"] * (N - N_RENUNCIAS))
    rng.shuffle(attrition)

    return pd.DataFrame(
        {
            "Age": ri(18, 60),
            "Attrition": attrition,
            "BusinessTravel": rng.choice(["Non-Travel", "Travel_Rarely", "Travel_Frequently"], N),
            "DailyRate": ri(100, 1500),
            "Department": rng.choice(["Sales", "Research & Development", "Human Resources"], N),
            "DistanceFromHome": ri(1, 29),
            "Education": ri(1, 5),
            "EducationField": rng.choice(
                ["Life Sciences", "Medical", "Marketing", "Technical Degree", "Other", "Human Resources"], N
            ),
            "EmployeeCount": np.ones(N, dtype=int),
            "EmployeeNumber": np.arange(1, N + 1),
            "EnvironmentSatisfaction": ri(1, 4),
            "Gender": rng.choice(["Male", "Female"], N),
            "HourlyRate": ri(30, 100),
            "JobInvolvement": ri(1, 4),
            "JobLevel": ri(1, 5),
            "JobRole": rng.choice(
                [
                    "Sales Executive", "Research Scientist", "Laboratory Technician",
                    "Manufacturing Director", "Healthcare Representative", "Manager",
                    "Sales Representative", "Research Director", "Human Resources",
                ],
                N,
            ),
            "JobSatisfaction": ri(1, 4),
            "MaritalStatus": rng.choice(["Single", "Married", "Divorced"], N),
            "MonthlyIncome": ri(1000, 20000),
            "MonthlyRate": ri(2000, 27000),
            "NumCompaniesWorked": ri(0, 9),
            "Over18": ["Y"] * N,
            "OverTime": rng.choice(["Yes", "No"], N),
            "PercentSalaryHike": ri(11, 25),
            "PerformanceRating": rng.choice([3, 4], N),
            "RelationshipSatisfaction": ri(1, 4),
            "StandardHours": np.full(N, 80),
            "StockOptionLevel": ri(0, 3),
            "TotalWorkingYears": ri(0, 40),
            "TrainingTimesLastYear": ri(0, 6),
            "WorkLifeBalance": ri(1, 4),
            "YearsAtCompany": ri(0, 40),
            "YearsInCurrentRole": ri(0, 18),
            "YearsSinceLastPromotion": ri(0, 15),
            "YearsWithCurrManager": ri(0, 17),
        }
    )


@pytest.fixture(scope="session")
def raw_df() -> pd.DataFrame:
    return make_synthetic_hr()


@pytest.fixture(scope="session")
def raw_csv(tmp_path_factory, raw_df) -> "pd.PathLike":
    path = tmp_path_factory.mktemp("raw") / "hr_synthetic.csv"
    raw_df.to_csv(path, index=False)
    return path
