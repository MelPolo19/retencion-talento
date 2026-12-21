# Contrato de la API y del LLM (Sprint 3)

Este documento es la fuente de verdad entre backend, frontend y el módulo LLM. Los nombres de campo son fijos.
Base: `/api/v1`. Formato JSON. Autenticación: `Authorization: Bearer <jwt>`. Errores: `{"detail": "mensaje"}` con el
código HTTP adecuado (400 validación, 401 sin sesión, 403 sin permiso, 404, 413 archivo grande, 422 esquema, 502 LLM).
Los errores `422` de validación de esquema devuelven `{"detail": [{"loc": [...], "msg": "...", "type": "..."}]}` (solo
esos tres campos, sin `input`, `ctx` ni `url`, para no devolver valores enviados).

Roles: `admin` (gestiona usuarios) y `rrhh` (analiza empleados y genera planes). `admin` también puede todo lo de `rrhh`.

## 1. Autenticación y usuarios (HU01–HU04)

| Método y ruta | Rol | Cuerpo / respuesta |
|---|---|---|
| `POST /auth/login` | público | `{email, password}` → `{access_token, token_type:"bearer", role, name}` |
| `GET /auth/me` | cualquiera | `{id, email, name, role}` |
| `PATCH /auth/me/password` | cualquiera | `{current_password, new_password}` → `204` sin cuerpo |
| `GET /users` | admin | lista de usuarios |
| `POST /users` | admin | `{email, name, password, role}` → usuario creado (sin contraseña) |
| `PATCH /users/{id}` | admin | `{name?, role?, active?, password?}` |

Contraseñas: de 10 a 128 caracteres (sin recortar espacios), almacenadas con hash Argon2. Bloqueo temporal de 15 minutos tras 5 intentos fallidos compartidos entre `POST /auth/login` y `PATCH /auth/me/password` (devuelve `429` mientras la cuenta permanece bloqueada).

### Cambio de contraseña propia (`PATCH /auth/me/password`)

Permite al usuario autenticado (cualquier rol activo) cambiar su propia contraseña. Cuerpo JSON: `{"current_password": "...", "new_password": "..."}`.

| Código | Motivo |
|---|---|
| `204` | Contraseña actualizada (sin cuerpo). Reinicia el contador de intentos fallidos. |
| `400` | `La contraseña actual no es correcta` (incrementa el contador de intentos fallidos y puede activar el bloqueo) o `La nueva contraseña debe ser distinta de la actual`. |
| `401` | Sin token, token inválido/expirado o usuario inactivo. |
| `422` | Cuerpo inválido o contraseña fuera del rango de 10 a 128 caracteres: `{"detail": [{"loc": [...], "msg": "...", "type": "..."}]}` (sin `input`, `ctx` ni `url`). |
| `429` | Cuenta bloqueada temporalmente tras 5 intentos fallidos (15 minutos). |

**Limitación conocida:** los tokens JWT ya emitidos siguen siendo válidos hasta su expiración porque la autenticación es sin estado (no se revocan sesiones previas al cambiar la contraseña).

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

`GET /datasets` → lista de cargas (`{id, filename, rows, created_at, predicted, at_risk_count}`). `GET /datasets/{id}/employees` → lista de empleados de esa carga (ver §3, sin factores).
`POST /datasets/{id}/sync` (rrhh o admin, `multipart/form-data`, campo `file`, solo `.csv`, máx. 5 MB) → `200` con `{dataset_id, filename, total_rows, created, updated, unchanged_existing, warnings}` (HU08). Actualiza por `EmployeeNumber` los empleados existentes (conservando intacto su historial de evaluaciones y planes), agrega los nuevos y registra la operación en auditoría (`datasets.synced`). Devuelve `404` si la carga no existe y `400`/`413` si el CSV es inválido.
`DELETE /datasets/{id}` (rrhh o admin) → `204` sin cuerpo; elimina la carga junto con sus empleados, predicciones y planes asociados en una transacción atómica (`404` si no existe).

## 3. Riesgo de renuncia (HU13, HU15)

`POST /datasets/{id}/predict` (rrhh) — calcula y guarda la predicción de todos los empleados de la carga. `200`:
`{"dataset_id": 7, "employees": 120, "at_risk": 31, "model_version": "1", "threshold": 0.19}`

`GET /datasets/{id}/employees?risk=alto|bajo&sort=-probability` → lista de:

```json
{"employee_id": 1052, "job_role": "Sales Executive", "department": "Sales",
 "probability": 0.41, "at_risk": true, "risk_level": "alto", "confidence": "alta"}
```

Si aún no se ejecutó `POST /datasets/{id}/predict` para la carga, `probability`, `at_risk`, `risk_level` y `confidence` se devuelven como `null`.

`GET /employees/{employee_id}/risk?dataset_id=7` → detalle:

```json
{
  "employee_id": 1052, "dataset_id": 7,
  "department": "Sales", "job_role": "Sales Executive",
  "probability": 0.41, "threshold": 0.19, "high_risk_threshold": 0.40,
  "at_risk": true, "risk_level": "alto", "confidence": "alta",
  "model_version": "1",
  "factors": [
    {"factor": "Horas extra", "variable": "OverTime", "valor": "Yes", "impacto": 0.1432,
     "direccion": "aumenta el riesgo", "actionable": true}
  ]
}
```

`factors` son los 5 factores SHAP (formato de `retencion.models.explain.top_factors`) más el campo `actionable`
(ver §5). `impacto` está en puntos de probabilidad (0.1432 = +14.3 puntos).

El cálculo SHAP (`KernelExplainer`) es **determinista**: fija localmente la semilla por fila (`seed=42`, guardando y
restaurando el estado global de NumPy) con `nsamples=500`. Así, la misma entrada produce siempre el mismo top-5 y los
mismos valores de impacto en `GET /employees/{id}/risk`, `POST /employees/{id}/recommendation` y
`GET /datasets/{id}/export/risk.csv`.

## 4. Plan de retención con LLM (HU16–HU18)

Los tres endpoints requieren el rol `rrhh` o `admin`. En las rutas por empleado, `employee_id` es el
`EmployeeNumber` del CSV y `dataset_id` es obligatorio porque el número solo es único dentro de una carga.

| Ruta | Respuesta |
|---|---|
| `POST /employees/{employee_id}/recommendation?dataset_id=7` | `201` con el plan generado a partir del riesgo y de los factores SHAP. |
| `GET /employees/{employee_id}/recommendations?dataset_id=7` | `200` con el historial de esa carga, del plan más reciente al más antiguo. |
| `PATCH /recommendations/{id}` | `200` con el plan actualizado. El cuerpo acepta `status` (`aplicado` o `descartado`) y `comment` opcional, de hasta 1000 caracteres tras recortar los espacios de los extremos. Si se omite, conserva el comentario anterior. Con `null`, se borra. |
| `DELETE /recommendations/{id}` | `204` sin cuerpo. Elimina permanentemente la recomendación (`404` si no existe). |
| `GET /employees/{employee_id}/history` | `200` con el historial consolidado del empleado entre todas las cargas (HU23): evaluaciones (fecha, versión del modelo, probabilidad, umbral, riesgo, carga) y planes de retención. Acepta filtros opcionales `date_from` y `date_to` (`YYYY-MM-DD`, UTC; `422` si `date_from > date_to`, `404` si el empleado no existe en ninguna carga). |

Cada plan devuelto combina el objeto de §5 con estos metadatos:

```json
{"id": 33, "employee_id": 1052, "dataset_id": 7, "status": "pendiente", "comment": null,
 "prompt_version": "plan_retencion_v1", "llm_model": "gemini-3.1-flash-lite", "created_at": "2026-11-20T12:00:00Z"}
```

Para trazabilidad, el backend guarda la respuesta cruda del intento aceptado y los datos de entrada que recibió el LLM.
Ambos campos son internos. Solo se guardan planes que superan la validación.

| Código | Motivo |
|---|---|
| `404` | El dataset, el empleado de esa carga o la recomendación no existe. |
| `409` | `El empleado no supera el umbral de riesgo`. |
| `422` | `Sin factores sobre los que se pueda actuar` o datos de solicitud inválidos. |
| `502` | `No se pudo generar un plan válido`. Gemini falló o agotó los intentos sin obtener un plan válido. |
| `503` | `Servicio de IA no disponible`. Falta configurar la clave de Gemini. |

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

## 6. Exportaciones CSV (HU24–HU25)

Ambos endpoints requieren rol `rrhh` o `admin`. Devuelven archivos CSV en streaming codificados en UTF-8 con BOM (`utf-8-sig`) para compatibilidad con Excel, con cabecera `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment` con nombre sin datos sensibles, protección contra CSV injection (anteponiendo `'` cuando una celda comienza por `=`, `+`, `-`, `@`, tabulación o retorno de carro) y sin incluir nunca `Age`, `Gender` ni `MaritalStatus`.

| Método y ruta | Archivo descargado | Columnas y orden |
|---|---|---|
| `GET /datasets/{id}/export/risk.csv` | `riesgo_dataset_{id}.csv` | Acepta filtros opcionales `risk=alto\|bajo`, `dept`, `q`. Columnas: `employee_id`, `departamento`, `puesto`, `probabilidad_pct` (1 decimal), `nivel` (`Riesgo elevado` / `Riesgo bajo`), `confianza` (`Alta` / `Media` / `Baja`), `model_version`, `top5_factores_shap` (texto unido por ` \| `). Ordenado por probabilidad descendente. |
| `GET /datasets/{id}/export/plans.csv` | `planes_dataset_{id}.csv` | `employee_id`, `estado` (`pendiente`/`aplicado`/`descartado`), `fecha` (ISO-8601 UTC), `model_version`, `llm_model`, `prompt_version`, `plan` (texto), `comentario`. Solo incluye empleados con al menos una recomendación. |

| Código | Motivo |
|---|---|
| `200` | Archivo CSV generado correctamente en streaming. |
| `401` | Sin token, token inválido/expirado o usuario inactivo. |
| `403` | El usuario autenticado no tiene rol `rrhh` ni `admin`. |
| `404` | `Dataset no encontrado.` |
| `409` | El dataset aún no tiene predicciones (`risk.csv`) o aún no tiene planes de retención (`plans.csv`). |

## 7. Auditoría y trazabilidad (HU27)

`GET /audit-logs` (solo `admin`, solo lectura; el registro es inmutable y nunca guarda contraseñas ni datos personales de empleados).

Parámetros de consulta opcionales:
- `action`: código exacto de acción (p. ej. `auth.login_success`, `datasets.uploaded`) o prefijo de categoría terminado en `.` (p. ej. `auth.`, `users.`, `datasets.`, `predictions.`, `recommendations.`, `exports.`).
- `outcome`: `ok`, `denied` o `error`.
- `user_id`: identificador numérico del usuario actor.
- `date_from`, `date_to`: rango de fechas en formato `YYYY-MM-DD` (UTC; `422` si `date_from > date_to`).
- `limit` (1–200, por defecto 50) y `offset` (≥ 0, por defecto 0).

Respuesta `200`:

```json
{
  "total": 42,
  "items": [
    {
      "id": 10,
      "user_id": 1,
      "user_name": "Administrador",
      "user_email": "admin@empresa.com",
      "user_role": "admin",
      "action": "datasets.uploaded",
      "resource": "dataset:7",
      "outcome": "ok",
      "detail": "Archivo: empleados.csv (120 filas)",
      "created_at": "2026-11-20T10:00:00Z"
    }
  ]
}
```

## 8. Parámetros generales (HU26)

| Método y ruta | Rol | Descripción |
|---|---|---|
| `GET /settings` | rrhh, admin | Devuelve los parámetros vigentes y sus valores por defecto (`risk_threshold`, `high_risk_threshold`, `max_csv_rows`, `updated_at`, `updated_by_name`). |
| `PATCH /settings` | admin | Actualiza uno o más parámetros con validación de rango (`risk_threshold` en `0.05–0.95`, `high_risk_threshold` en `0.10–0.98` y siempre `> risk_threshold`, `max_csv_rows` en `100–5000`; `null` restaura el valor por defecto del campo). Registra el cambio en `audit_logs` (`settings.updated`). |
| `POST /settings/reset` | admin | Restablece todos los parámetros a sus valores por defecto y registra el evento en auditoría. |

## 9. Utilidades

`GET /health` → `{"status": "ok"}` (sin auth; expuesto en la raíz `/health`, sin prefijo `/api/v1`). `GET /model/info` (rrhh) → `{version, threshold, variant, trained_at}`.

## 10. Variables de entorno

`DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRE_MINUTES`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `FRONTEND_ORIGIN`,
`MODEL_BUNDLE_PATH`. Todas en `.env`; `.env.example` con valores falsos.
