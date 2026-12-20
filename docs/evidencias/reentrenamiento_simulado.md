# Informe de reentrenamiento simulado (Paso 6)

> **AVISO — LOTE SIMULADO:** El lote nuevo empleado en esta evaluación es **simulado** (remuestreo con reemplazo del conjunto de entrenamiento original con deriva controlada). El conjunto de prueba (294 filas) permanece intacto y jamás interviene en la generación del lote, el balanceo SMOTENC ni la selección de umbral.

## 1. Parámetros del lote y configuración

| Parámetro | Valor |
|---|---|
| Fecha (UTC) | 2026-12-20 19:28:41 UTC |
| Variante | `sin_sensibles` (sin `Age`, `Gender`, `MaritalStatus`) |
| Modelo (igual al champion) | `mlp` |
| Hiperparámetros | `{'hidden': '(64, 32)', 'dropout': 0.5, 'lr': 0.001, 'weight_decay': 0.01, 'epochs': 60, 'batch_size': 64}` |
| Versión champion evaluada (v1) | v1 |
| Versión candidata registrada (v2) | v2 |
| Filas entrenamiento original | 1176 |
| Filas lote nuevo simulado | 300 |
| Filas entrenamiento combinado (v2) | 1476 |
| Filas conjunto de prueba (intacto) | 294 |
| Semilla del split (igual a v1) | 42 |
| Semilla del lote simulado | 42 |
| Nivel de deriva | `leve` |
| Detalle de deriva aplicada | Deriva leve: MonthlyIncome -6% (+ruido 0.03*std), DistanceFromHome +1.5, YearsSinceLastPromotion +1.0, PercentSalaryHike -1.0, JobSatisfaction/WorkLifeBalance -1 en 15% de casos, OverTime='Yes' +8 pp. |

## 2. Comparación v1 vs v2 sobre el mismo conjunto de prueba

| Métrica | v1 (champion) | v2 (candidato) | Diferencia (v2 - v1) |
|---|---:|---:|---:|
| Recall (clase renuncia) | 0.6596 | 0.6170 | -0.0426 |
| F1 | 0.3690 | 0.4640 | +0.0950 |
| AUC | 0.7398 | 0.7439 | +0.0041 |
| Precisión | 0.2562 | 0.3718 | +0.1156 |
| F2 | 0.5016 | 0.5451 | +0.0435 |
| PR-AUC | 0.5346 | 0.5146 | -0.0200 |
| Umbral de decisión | 0.19 | 0.32 | +0.13 |

### Matrices de confusión en prueba

| Versión | VN (TN) | FP | FN | VP (TP) |
|---|---:|---:|---:|---:|
| v1 (champion) | 157 | 90 | 16 | 31 |
| v2 (candidato) | 198 | 49 | 18 | 29 |

### Cambios en predicciones individuales (conjunto de prueba)

| Indicador | Valor |
|---|---:|
| Empleados evaluados (prueba) | 294 |
| Empleados cuya clasificación cambia | 47 (15.99%) |
| Pasan a riesgo (0 -> 1) | 2 |
| Salen de riesgo (1 -> 0) | 45 |
| Cambio promedio absoluto de probabilidad | 0.0688 |
| Cambio máximo absoluto de probabilidad | 0.4131 |

## 3. Deriva de datos (entrenamiento original vs lote nuevo simulado)

### Top 5 variables numéricas con mayor deriva

| # | Variable | PSI | KS | p-valor KS | Media train | Media lote | Interpretación PSI |
|---:|---|---:|---:|---:|---:|---:|---|
| 1 | `YearsSinceLastPromotion` | 0.9579 | 0.3471 | 3.973e-26 | 2.18 | 3.10 | deriva alta (>=0.25) |
| 2 | `DistanceFromHome` | 0.4207 | 0.2048 | 2.907e-09 | 9.36 | 11.48 | deriva alta (>=0.25) |
| 3 | `PercentSalaryHike` | 0.1733 | 0.1561 | 1.478e-05 | 15.24 | 14.21 | deriva moderada (0.10-0.25) |
| 4 | `WorkLifeBalance` | 0.0516 | 0.0876 | 0.0478 | 2.76 | 2.62 | estable (<0.10) |
| 5 | `MonthlyIncome` | 0.0410 | 0.0414 | 0.7896 | 6544.02 | 6468.99 | estable (<0.10) |

### Deriva en `OverTime` (proporción de horas extra)

| Variable | Train original (`Yes`) | Lote nuevo (`Yes`) | Cambio (pp) | PSI binario |
|---|---:|---:|---:|---:|
| `OverTime` | 28.91% | 37.00% | +8.09 pp | 0.0297 |

### Detalle completo de deriva en variables numéricas

| Variable | PSI | KS | p-valor KS | Media train | Media lote | Interpretación PSI |
|---|---:|---:|---:|---:|---:|---|
| `YearsSinceLastPromotion` | 0.9579 | 0.3471 | 3.973e-26 | 2.18 | 3.10 | deriva alta (>=0.25) |
| `DistanceFromHome` | 0.4207 | 0.2048 | 2.907e-09 | 9.36 | 11.48 | deriva alta (>=0.25) |
| `PercentSalaryHike` | 0.1733 | 0.1561 | 1.478e-05 | 15.24 | 14.21 | deriva moderada (0.10-0.25) |
| `WorkLifeBalance` | 0.0516 | 0.0876 | 0.0478 | 2.76 | 2.62 | estable (<0.10) |
| `MonthlyIncome` | 0.0410 | 0.0414 | 0.7896 | 6544.02 | 6468.99 | estable (<0.10) |
| `YearsAtCompany` | 0.0396 | 0.0364 | 0.8952 | 7.05 | 7.40 | estable (<0.10) |
| `YearsWithCurrManager` | 0.0367 | 0.0498 | 0.5727 | 4.20 | 4.13 | estable (<0.10) |
| `DailyRate` | 0.0359 | 0.0586 | 0.3686 | 803.99 | 772.68 | estable (<0.10) |
| `RelationshipSatisfaction` | 0.0346 | 0.0844 | 0.062 | 2.74 | 2.93 | estable (<0.10) |
| `StockOptionLevel` | 0.0337 | 0.0524 | 0.5079 | 0.79 | 0.73 | estable (<0.10) |
| `JobSatisfaction` | 0.0264 | 0.0656 | 0.2429 | 2.72 | 2.59 | estable (<0.10) |
| `NumCompaniesWorked` | 0.0258 | 0.0216 | 0.9998 | 2.69 | 2.69 | estable (<0.10) |
| `MonthlyRate` | 0.0227 | 0.0444 | 0.7147 | 14390.24 | 14723.59 | estable (<0.10) |
| `HourlyRate` | 0.0215 | 0.0518 | 0.5238 | 65.50 | 64.50 | estable (<0.10) |
| `TrainingTimesLastYear` | 0.0194 | 0.0378 | 0.8698 | 2.76 | 2.81 | estable (<0.10) |
| `TotalWorkingYears` | 0.0164 | 0.0310 | 0.9694 | 11.36 | 11.76 | estable (<0.10) |
| `YearsInCurrentRole` | 0.0122 | 0.0307 | 0.9717 | 4.23 | 4.33 | estable (<0.10) |
| `EnvironmentSatisfaction` | 0.0119 | 0.0310 | 0.9691 | 2.72 | 2.74 | estable (<0.10) |
| `Education` | 0.0102 | 0.0236 | 0.9989 | 2.91 | 2.87 | estable (<0.10) |
| `JobLevel` | 0.0026 | 0.0212 | 0.9998 | 2.08 | 2.13 | estable (<0.10) |
| `JobInvolvement` | 0.0024 | 0.0122 | 1 | 2.74 | 2.72 | estable (<0.10) |
| `PerformanceRating` | 0.0015 | 0.0140 | 1 | 3.16 | 3.14 | estable (<0.10) |

## 4. Decisión de promoción

| Criterio | Resultado |
|---|---|
| Regla | `recall(v2) >= recall(v1)` Y `F1(v2) >= F1(v1)` en el conjunto de prueba |
| Cumple recall | No (0.6170 vs 0.6596) |
| Cumple F1 | Sí (0.4640 vs 0.3690) |
| Cumple regla completa | No |
| Bandera `--promover` solicitada | No |
| Promovido a `champion` | No |
| Versión `champion` vigente | v1 |
| Razón | v2 NO cumple la regla de promoción (recall empeoró (0.6170 < 0.6596)): se conserva v1 como champion. |

## 5. Limitaciones del reentrenamiento simulado

- El lote nuevo es SIMULADO: se obtiene remuestreando con reemplazo filas del conjunto de entrenamiento original y aplicando perturbaciones controladas.
- El dataset base (IBM HR) es ficticio/sintético; los resultados no se extrapolan a una organización real sin datos propios y validación externa.
- Las etiquetas de renuncia del lote provienen de los registros históricos remuestreados (desplazamiento de covariables), no de renuncias reales observadas en un período posterior.
- El conjunto de prueba tiene 294 filas (47 renuncias): un solo acierto o error cambia el recall en más de 2 puntos porcentuales.
- Este ejercicio valida el protocolo técnico de reentrenamiento, medición de deriva y compuerta de promoción, pero no demuestra por sí mismo reducción de la rotación.
