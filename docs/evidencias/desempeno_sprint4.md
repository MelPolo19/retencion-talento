# Informe de medición de desempeño y calidad de planes (Sprint 4)

## 1. Contexto y entorno de ejecución

| Campo | Valor |
|---|---|
| Fecha (UTC) | 2026-12-20 18:55:12 UTC |
| URL base medida | `http://localhost:8000/api/v1` |
| Modo de ejecución | Completo (generación y evaluación de planes) |
| Repeticiones (pesadas / rápidas) | 3 / 10 |
| Dataset ID | 2 |
| Cantidad de empleados | 1470 |
| Empleados en riesgo elevado | 594 |
| Versión del modelo | 1 |
| Umbral del modelo | 0.1900 |
| Variante del modelo | sin_sensibles |
| Entrenamiento del modelo | 2026-12-03T00:35:59+00:00 |
| Sistema operativo | Windows 10 (Windows-10-10.0.19045-SP0) |
| Versión de Python | 3.13.0 |

## 2. Tiempos de respuesta por operación

> **Nota metodológica:** Se utiliza la **mediana** como valor de referencia del tiempo de respuesta típico. El primer request de una operación (especialmente `GET /health` o el primer llamado al servidor) puede incluir el costo de establecer la conexión inicial (resolución DNS/TCP), lo que eleva el máximo y el promedio.

| Operación | n | Mín (ms) | Mediana (ms) [Ref.] | Promedio (ms) | P95 (ms) | Máx (ms) | Notas |
|---|---:|---:|---:|---:|---:|---:|---|
| `GET /health` | 10 | 1.27 | 3.07 | 208.40 | 1132.64 | 2050.50 | OK |
| `POST /auth/login` | 10 | 121.61 | 134.32 | 218.64 | 531.94 | 670.39 | OK |
| `POST /datasets/{id}/predict` | 3 | 352.99 | 516.38 | 516.03 | 662.51 | 678.74 | 1470 empleados |
| `GET /datasets/{id}/employees` | 10 | 56.08 | 62.05 | 79.71 | 153.95 | 212.22 | 1470 empleados |
| `GET /employees/{id}/risk?dataset_id=` | 20 | 84.49 | 101.31 | 111.90 | 188.18 | 192.07 | 20 consultas sobre 20 empleados (SHAP) |
| `GET /datasets/{id}/export/risk.csv` | 3 | 38722.75 | 39251.47 | 41420.60 | 45583.96 | 46287.57 | 1470 empleados |
| `GET /datasets/{id}/export/plans.csv` | 10 | 13.48 | 15.33 | 15.39 | 17.00 | 17.35 | OK |
| `POST /employees/{id}/recommendation?dataset_id=` | 8 | 1756.34 | 3675.42 | 3510.20 | 5687.64 | 6105.78 | 10 intentos (latencia de respuestas 201) |

## 3. Códigos de respuesta del endpoint de planes (`POST /employees/{id}/recommendation`)

| Resultado / Código HTTP | Cantidad | Porcentaje |
|---|---:|---:|
| 201 (Plan generado) | 8 | 80.0% |
| 409 (No supera umbral) | 0 | 0.0% |
| 422 (Sin factores accionables / validación) | 0 | 0.0% |
| 502 (Error de generación LLM) | 2 | 20.0% |
| 503 (Servicio IA no disponible) | 0 | 0.0% |
| Timeout (> 90 s) | 0 | 0.0% |
| Otros códigos / errores de red | 0 | 0.0% |
| **Total de intentos** | **10** | **100.0%** |

**Tasa de éxito (201 / intentos):** 80.0% (8/10)

### Intentos fallidos

| employee_id | Código HTTP | Detalle / mensaje de error |
|---:|:---:|---|
| 1494 | 502 | No se pudo generar un plan válido |
| 55 | 502 | No se pudo generar un plan válido |

## 4. Calidad de los planes generados

| Verificación | Cumplen | Evaluados | Porcentaje |
|---|---:|---:|---:|
| (a) `nivel_riesgo` coherente (alto >= 0.40, medio entre umbral y 0.40) | 8 | 8 | 100.0% |
| (b) Cantidad de acciones entre 1 y 5 | 8 | 8 | 100.0% |
| (c) `prioridad` en alta/media/baja y `plazo` en 30/60/90 dias | 8 | 8 | 100.0% |
| (d1) Cada factor pertenece a las variables accionables de `docs/api.md` | 8 | 8 | 100.0% |
| (e) Sin términos sensibles (Age, Gender, MaritalStatus, edad, género, estado civil) | 8 | 8 | 100.0% |
| (f) Resumen sin promesas de resultado (retendrá, garantiza, asegura) | 8 | 8 | 100.0% |
| **Total de planes válidos (cumplen a, b, c, d1, e, f)** | **8** | **8** | **100.0%** |

### Verificación informativa (d2) — no invalida el plan

| Verificación informativa | Cumplen | Fuera del top-5 mostrado | Evaluados | Porcentaje |
|---|---:|---:|---:|---:|
| (d2) Factores presentes en los 5 factores SHAP mostrados por `GET /employees/{id}/risk` | 8 | 0 | 8 | 100.0% |

### Detalle por identificador de empleado

| employee_id | recommendation_id | (a) | (b) | (c) | (d1) | (d2)* | (e) | (f) | Válido |
|---:|---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| 622 | 24 | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| 911 | 25 | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| 33 | 26 | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| 1279 | 27 | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| 1649 | 28 | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| 1108 | 29 | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| 1868 | 30 | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| 1968 | 31 | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |

_* `(d2)` es una verificación informativa ("acción sobre un factor fuera del top-5 mostrado"; diferencia entre dos cálculos SHAP independientes, verificada como determinista) y no cuenta para invalidar el plan._
