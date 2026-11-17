# Contrato de la API y del LLM (Sprint 3)

Este documento es la fuente de verdad entre backend, frontend y el módulo LLM. Los nombres de campo son fijos.
Base: `/api/v1`. Formato JSON. Autenticación: `Authorization: Bearer <jwt>`. Errores: `{"detail": "mensaje"}` con el
código HTTP adecuado (400 validación, 401 sin sesión, 403 sin permiso, 404, 413 archivo grande, 422 esquema, 502 LLM).

Roles: `admin` (gestiona usuarios) y `rrhh` (analiza empleados y genera planes). `admin` también puede todo lo de `rrhh`.

## 1. Autenticación y usuarios (HU01–HU04)

| Método y ruta | Rol | Cuerpo / respuesta |
|---|---|---|
| `POST /auth/login` | público | `{email, password}` → `{access_token, token_type:"bearer", role, name}` |
| `GET /auth/me` | cualquiera | `{id, email, name, role}` |
| `GET /users` | admin | lista de usuarios |
| `POST /users` | admin | `{email, name, password, role}` → usuario creado (sin contraseña) |
| `PATCH /users/{id}` | admin | `{name?, role?, active?, password?}` |

Contraseñas: mínimo 10 caracteres, almacenadas con hash. Bloqueo temporal tras 5 intentos fallidos de login.

## 2. Carga de empleados (HU06–HU07)

`POST /datasets` (rrhh, `multipart/form-data`, campo `file`, solo `.csv`, máx. 5 MB)

Valida el esquema de las columnas originales del dataset IBM (ver `docs/dataset.md`; `Attrition` es opcional porque en
producción no se conoce). Respuesta `201`:

```json
{"id": 7, "filename": "empleados.csv", "rows": 120, "created_at": "2026-11-20T10:00:00Z",
 "warnings": ["Se ignoraron las columnas Age, Gender, MaritalStatus"]}
```

Si el CSV es inválido → `400` con `{"detail": "...", "errors": [{"row": 5, "column": "OverTime", "message": "valor no permitido"}]}`
(máximo 20 errores listados).

`GET /datasets` → lista de cargas. `GET /datasets/{id}/employees` → lista de empleados de esa carga (ver §3, sin factores).

## 3. Riesgo de renuncia (HU13, HU15)

`POST /datasets/{id}/predict` (rrhh) — calcula y guarda la predicción de todos los empleados de la carga. `200`:
`{"dataset_id": 7, "employees": 120, "at_risk": 31, "model_version": "1", "threshold": 0.19}`

`GET /datasets/{id}/employees?risk=alto|bajo&sort=-probability` → lista de:

```json
{"employee_id": 1052, "job_role": "Sales Executive", "department": "Sales",
 "probability": 0.41, "at_risk": true}
```

`GET /employees/{employee_id}/risk?dataset_id=7` → detalle:

```json
{
  "employee_id": 1052, "dataset_id": 7,
  "probability": 0.41, "threshold": 0.19, "at_risk": true,
  "model_version": "1",
  "factors": [
    {"factor": "Horas extra", "variable": "OverTime", "valor": "Yes", "impacto": 0.1432,
     "direccion": "aumenta el riesgo", "actionable": true}
  ]
}
```

`factors` son los 5 factores SHAP (formato de `retencion.models.explain.top_factors`) más el campo `actionable`
(ver §5). `impacto` está en puntos de probabilidad (0.1432 = +14.3 puntos).

## 4. Plan de retención con LLM (HU16–HU18)

`POST /employees/{employee_id}/recommendation?dataset_id=7` (rrhh) — genera el plan con Gemini a partir de la
probabilidad y los factores. Solo para empleados `at_risk`. Respuesta `201` = objeto `plan` de §5 más:
`{"id": 33, "employee_id": 1052, "prompt_version": "plan_retencion_v1", "llm_model": "gemini-...", "created_at": "..."}`

`GET /employees/{employee_id}/recommendations` → historial de planes de ese empleado.
`PATCH /recommendations/{id}` → `{"status": "aplicado" | "descartado", "comment": "..."}` (HU19, seguimiento).

Se guarda siempre: prompt usado (versión), modelo del LLM, respuesta cruda y respuesta validada, para trazabilidad.
Si el empleado no supera el umbral (`NoEnRiesgo`) → `409`; si ninguno de sus 5 factores es accionable
(`SinFactoresAccionables`) → `422` con `{"detail": "Sin factores sobre los que se pueda actuar"}`.
Si Gemini falla o la validación no pasa tras 2 intentos (`PlanGenerationError`) → `502` con `{"detail": "No se pudo generar un plan válido"}`;
nunca se muestra un plan sin validar.

## 5. Formato JSON del plan (lo produce el módulo `retencion.llm`)

```json
{
  "resumen": "Texto de 2-3 frases en español, sin números que no estén en la entrada.",
  "nivel_riesgo": "alto",
  "acciones": [
    {
      "factor": "OverTime",
      "accion": "Revisar la carga de trabajo y reducir las horas extra a casos puntuales.",
      "prioridad": "alta",
      "plazo": "30 dias",
      "justificacion": "Las horas extra son el factor que más aumenta su riesgo."
    }
  ],
  "advertencias": ["Es una estimación estadística; la decisión final es de RR. HH."]
}
```

Reglas (las valida el código, no el LLM):
- `nivel_riesgo`: lo calcula el código, no el LLM: `alto` si la probabilidad es ≥ 0.40, `medio` entre el umbral y 0.40.
- `acciones`: entre 1 y 5; `prioridad` ∈ `alta|media|baja`; `plazo` ∈ `30 dias|60 dias|90 dias`.
- Cada `factor` debe ser una `variable` presente en los factores de entrada **y** marcada `actionable: true`.
- Prohibido mencionar Age, Gender, MaritalStatus o cualquier atributo sensible, ni inferirlos.
- Prohibido inventar cifras (montos de salario, porcentajes) que no estén en la entrada.
- No se promete resultado ("retendrá al empleado"); el tono es de sugerencia.

**Factores accionables** (RR. HH. puede intervenir): `OverTime`, `StockOptionLevel`, `MonthlyIncome`,
`PercentSalaryHike`, `JobInvolvement`, `JobSatisfaction`, `EnvironmentSatisfaction`, `WorkLifeBalance`,
`RelationshipSatisfaction`, `TrainingTimesLastYear`, `YearsSinceLastPromotion`, `BusinessTravel`, `DistanceFromHome`.
**No accionables** (solo contexto): `TotalWorkingYears`, `YearsAtCompany`, `YearsInCurrentRole`,
`YearsWithCurrManager`, `NumCompaniesWorked`, `JobLevel`, `JobRole`, `Department`, `Education`, `EducationField`,
`PerformanceRating`, `DailyRate`, `HourlyRate`, `MonthlyRate`.

## 6. Utilidades

`GET /health` → `{"status": "ok"}` (sin auth). `GET /model/info` (rrhh) → `{version, threshold, variant, trained_at}`.

## 7. Variables de entorno

`DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRE_MINUTES`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `FRONTEND_ORIGIN`,
`MODEL_BUNDLE_PATH`. Todas en `.env`; `.env.example` con valores falsos.
