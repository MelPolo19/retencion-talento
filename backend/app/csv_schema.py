"""
Definición y validación del esquema de columnas de empleados según IBM HR Analytics.
HU06-HU07: Carga y validación de CSV.
"""
from __future__ import annotations

import csv
import io
import math
from typing import Any

# Columnas sensibles: se aceptan en el CSV pero se ignoran y nunca se guardan
SENSITIVE_COLUMNS = {"Age", "Gender", "MaritalStatus"}

# Columna objetivo: opcional en producción
OPTIONAL_COLUMNS = {"Attrition"}

# Identificador de empleado
ID_COLUMN = "EmployeeNumber"

# Constantes del dataset IBM
CONSTANT_COLUMNS = {
    "EmployeeCount",
    "Over18",
    "StandardHours",
}

# Columnas categóricas con sus valores permitidos
CATEGORICAL_RULES: dict[str, set[str]] = {
    "BusinessTravel": {"Non-Travel", "Travel_Rarely", "Travel_Frequently"},
    "Department": {"Sales", "Research & Development", "Human Resources"},
    "EducationField": {
        "Life Sciences",
        "Medical",
        "Marketing",
        "Technical Degree",
        "Other",
        "Human Resources",
    },
    "JobRole": {
        "Sales Executive",
        "Research Scientist",
        "Laboratory Technician",
        "Manufacturing Director",
        "Healthcare Representative",
        "Manager",
        "Sales Representative",
        "Research Director",
        "Human Resources",
    },
    "OverTime": {"Yes", "No"},
    "Over18": {"Y", "Yes"},
}

# Columnas numéricas (enteras) con sus rangos permitidos [min, max]
NUMERIC_RULES: dict[str, tuple[int, int]] = {
    "EmployeeNumber": (1, 10_000_000),
    "DailyRate": (10, 100_000),
    "DistanceFromHome": (0, 500),
    "Education": (1, 5),
    "EmployeeCount": (1, 100),
    "EnvironmentSatisfaction": (1, 4),
    "HourlyRate": (1, 1_000),
    "JobInvolvement": (1, 4),
    "JobLevel": (1, 5),
    "JobSatisfaction": (1, 4),
    "MonthlyIncome": (100, 1_000_000),
    "MonthlyRate": (100, 1_000_000),
    "NumCompaniesWorked": (0, 50),
    "PercentSalaryHike": (0, 100),
    "PerformanceRating": (1, 4),
    "RelationshipSatisfaction": (1, 4),
    "StandardHours": (1, 200),
    "StockOptionLevel": (0, 3),
    "TotalWorkingYears": (0, 70),
    "TrainingTimesLastYear": (0, 30),
    "WorkLifeBalance": (1, 4),
    "YearsAtCompany": (0, 70),
    "YearsInCurrentRole": (0, 70),
    "YearsSinceLastPromotion": (0, 70),
    "YearsWithCurrManager": (0, 70),
}

# Todas las columnas requeridas (no sensibles)
REQUIRED_COLUMNS = (
    {ID_COLUMN}
    | set(CATEGORICAL_RULES.keys())
    | set(NUMERIC_RULES.keys())
) - SENSITIVE_COLUMNS - OPTIONAL_COLUMNS


def validate_csv_content(
    content_str: str,
) -> tuple[list[dict[str, Any]], list[str], list[dict[str, Any]]]:
    """
    Parsea y valida el contenido en texto del archivo CSV.

    Devuelve:
        (valid_employees, warnings, errors)
    """
    warnings: list[str] = []
    errors: list[dict[str, Any]] = []

    reader = csv.reader(io.StringIO(content_str))

    try:
        header = next(reader)
    except StopIteration:
        return [], warnings, [{"row": 1, "column": "CSV", "message": "El archivo está vacío."}]
    except csv.Error:
        return [], warnings, [{
            "row": 1,
            "column": "Fila",
            "message": "fila ilegible o con un campo demasiado grande",
        }]

    # Limpiar posibles espacios en encabezados
    header = [col.strip() for col in header]

    # Verificar encabezado no vacío
    if not header or all(len(c) == 0 for c in header):
        return [], warnings, [{"row": 1, "column": "CSV", "message": "El encabezado está vacío."}]

    # 1. Comprobar encabezados duplicados
    seen_headers: set[str] = set()
    for col in header:
        if col in seen_headers:
            errors.append({
                "row": 1,
                "column": col,
                "message": f"Columna duplicada: {col}",
            })
            if len(errors) >= 20:
                return [], warnings, errors
        seen_headers.add(col)

    if errors:
        return [], warnings, errors

    header_set = set(header)

    # 2. Comprobar columnas requeridas faltantes
    missing_required = sorted(REQUIRED_COLUMNS - header_set)
    if missing_required:
        for col in missing_required:
            errors.append({
                "row": 1,
                "column": col,
                "message": f"Columna requerida faltante: {col}",
            })
            if len(errors) >= 20:
                return [], warnings, errors
        return [], warnings, errors

    # 3. Detectar columnas sensibles y emitir warning
    ignored_sensitives = [c for c in ["Age", "Gender", "MaritalStatus"] if c in header_set]
    if ignored_sensitives:
        warnings.append(f"Se ignoraron las columnas {', '.join(ignored_sensitives)}")

    # 4. Detectar columnas desconocidas extra y emitir warning
    known_columns = REQUIRED_COLUMNS | SENSITIVE_COLUMNS | OPTIONAL_COLUMNS
    unknown_cols = sorted(header_set - known_columns)
    if unknown_cols:
        warnings.append(f"Se ignoraron columnas no reconocidas: {', '.join(unknown_cols)}")

    # 5. Validar filas de datos
    valid_employees: list[dict[str, Any]] = []
    seen_employee_numbers: set[int] = set()

    col_indices = {col: idx for idx, col in enumerate(header)}

    # La fila 1 es el encabezado; los datos empiezan en la fila 2
    row_num = 1
    while True:
        try:
            row = next(reader)
        except StopIteration:
            break
        except csv.Error:
            errors.append({
                "row": row_num + 1,
                "column": "Fila",
                "message": "fila ilegible o con un campo demasiado grande",
            })
            return [], warnings, errors

        row_num += 1

        # Ignorar filas completamente vacías al final
        if not row or all(len(cell.strip()) == 0 for cell in row):
            continue

        if len(row) != len(header):
            errors.append({
                "row": row_num,
                "column": "Fila",
                "message": f"Número de columnas ({len(row)}) no coincide con el encabezado ({len(header)})",
            })
            if len(errors) >= 20:
                return [], warnings, errors
            continue

        row_data: dict[str, Any] = {}
        row_has_error = False

        # Validar numéricas
        for col_name, (min_val, max_val) in NUMERIC_RULES.items():
            if col_name in SENSITIVE_COLUMNS:
                continue

            idx = col_indices[col_name]
            raw_val = row[idx].strip()

            try:
                float_val = float(raw_val)
                # Rechazar valores no finitos (inf, -inf, nan)
                if not math.isfinite(float_val):
                    errors.append({
                        "row": row_num,
                        "column": col_name,
                        "message": "debe ser un número entero",
                    })
                    row_has_error = True
                    if len(errors) >= 20:
                        return [], warnings, errors
                    continue

                # Exigir que sea entero (12.0 vale, 12.7 no)
                if not float_val.is_integer():
                    errors.append({
                        "row": row_num,
                        "column": col_name,
                        "message": "debe ser un número entero",
                    })
                    row_has_error = True
                    if len(errors) >= 20:
                        return [], warnings, errors
                    continue

                val_num = int(float_val)
                if val_num < min_val or val_num > max_val:
                    errors.append({
                        "row": row_num,
                        "column": col_name,
                        "message": f"valor fuera de rango [{min_val}, {max_val}]: {raw_val}",
                    })
                    row_has_error = True
                    if len(errors) >= 20:
                        return [], warnings, errors
                else:
                    row_data[col_name] = val_num
            except (ValueError, TypeError, OverflowError):
                errors.append({
                    "row": row_num,
                    "column": col_name,
                    "message": "debe ser un número entero",
                })
                row_has_error = True
                if len(errors) >= 20:
                    return [], warnings, errors

        # Validar categóricas
        for col_name, allowed_vals in CATEGORICAL_RULES.items():
            if col_name in SENSITIVE_COLUMNS:
                continue

            idx = col_indices[col_name]
            raw_val = row[idx].strip()

            if raw_val not in allowed_vals:
                errors.append({
                    "row": row_num,
                    "column": col_name,
                    "message": "valor no permitido",
                })
                row_has_error = True
                if len(errors) >= 20:
                    return [], warnings, errors
            else:
                row_data[col_name] = raw_val

        # Validar Attrition si está presente
        if "Attrition" in header_set:
            attr_val = row[col_indices["Attrition"]].strip()
            if attr_val and attr_val not in {"Yes", "No"}:
                errors.append({
                    "row": row_num,
                    "column": "Attrition",
                    "message": "valor no permitido en Attrition (debe ser Yes o No)",
                })
                row_has_error = True
                if len(errors) >= 20:
                    return [], warnings, errors
            elif attr_val:
                row_data["Attrition"] = attr_val

        # Verificar unicidad de EmployeeNumber dentro del archivo
        emp_num = row_data.get(ID_COLUMN)
        if emp_num is not None:
            if emp_num in seen_employee_numbers:
                errors.append({
                    "row": row_num,
                    "column": ID_COLUMN,
                    "message": f"EmployeeNumber duplicado: {emp_num}",
                })
                row_has_error = True
                if len(errors) >= 20:
                    return [], warnings, errors
            else:
                seen_employee_numbers.add(emp_num)

        if not row_has_error:
            # Sanitizar campos: Asegurar que nunca se guarden sensibles
            for sens in SENSITIVE_COLUMNS:
                row_data.pop(sens, None)

            valid_employees.append({
                "employee_id": emp_num,
                "job_role": row_data.get("JobRole"),
                "department": row_data.get("Department"),
                "data": row_data,
            })

    return valid_employees, warnings, errors
