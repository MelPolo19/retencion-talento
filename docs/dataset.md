# Documentación del dataset (entregable de HU10)

## 1. Fuente

- **IBM HR Analytics Employee Attrition & Performance** (Kaggle):
  https://www.kaggle.com/datasets/pavansubhasht/ibm-hr-analytics-attrition-dataset
- Archivo esperado: `data/raw/WA_Fn-UseC_-HR-Employee-Attrition.csv`.
- Según la ficha de la fuente: 1,470 filas, 35 columnas, sin valores nulos, ~84 % se queda y ~16 % renuncia.
  El script valida que no haya nulos y registra los conteos reales en `data/processed/metadata.json`;
  esos conteos, no esta ficha, son los que se citan en el informe.
- **Dataset ficticio/sintético**, creado por científicos de datos de IBM con fines de práctica
  (ver la nota de honestidad académica en `PROYECTO.md`, sección 2).

## 2. Variable objetivo

`Attrition` (`Yes`/`No`) se codifica como `1` = renuncia y `0` = se queda. La clase positiva (renuncia) es la
minoritaria, y es la que prioriza el recall en el Sprint 2.

## 3. Columnas

| Grupo | Columnas | Tratamiento |
|---|---|---|
| Objetivo | `Attrition` | Yes/No → 1/0 |
| Identificador | `EmployeeNumber` | Se descarta como variable; se conserva en `split_ids.csv` para trazabilidad |
| Constantes | `EmployeeCount`, `Over18`, `StandardHours` | Se descartan (un único valor, sin poder predictivo). El script falla si dejan de ser constantes |
| Nominales (7) | `BusinessTravel`, `Department`, `EducationField`, `Gender`, `JobRole`, `MaritalStatus`, `OverTime` | One-hot (las binarias quedan en una sola columna, p. ej. `OverTime_Yes`) |
| Numéricas (23) | `Age`, `DailyRate`, `DistanceFromHome`, `Education`, `EnvironmentSatisfaction`, `HourlyRate`, `JobInvolvement`, `JobLevel`, `JobSatisfaction`, `MonthlyIncome`, `MonthlyRate`, `NumCompaniesWorked`, `PercentSalaryHike`, `PerformanceRating`, `RelationshipSatisfaction`, `StockOptionLevel`, `TotalWorkingYears`, `TrainingTimesLastYear`, `WorkLifeBalance`, `YearsAtCompany`, `YearsInCurrentRole`, `YearsSinceLastPromotion`, `YearsWithCurrManager` | Escalado estándar. Las ordinales (escalas 1–4, `Education`, `JobLevel`, `StockOptionLevel`) se tratan como numéricas |

Resultado: 30 variables de entrada → 49 variables de salida (23 numéricas + 26 columnas one-hot).

## 4. Pasos de preparación (orden fijo, para evitar fuga de datos)

1. **Validar y codificar.** Esquema completo, sin nulos, constantes realmente constantes, objetivo solo Yes/No.
   Son operaciones sin ajuste, no aprenden de los datos.
2. **Dividir** en entrenamiento (80 %) y prueba (20 %), **estratificado** por el objetivo, con semilla fija (42).
3. **Ajustar el preprocesador solo con entrenamiento** (medias y desviaciones del escalador, categorías del one-hot).
4. **Balancear solo el entrenamiento** con SMOTENC (una variante de SMOTE para datos con variables nominales),
   aplicada antes de transformar, de modo que las categorías sintéticas siguen siendo categorías válidas y las
   variables enteras siguen siendo enteras y dentro del rango real.
5. **Transformar** entrenamiento balanceado, entrenamiento original y prueba con el preprocesador ya ajustado.
   El conjunto de prueba solo se transforma: no se balancea ni participa en ningún ajuste.
6. **Guardar** preprocesador, datos procesados y `metadata.json` (semilla, versiones de librerías, hash del CSV,
   conteos de clases y nombres de las variables de salida).

## 5. Archivos generados

| Archivo | Contenido | Uso previsto |
|---|---|---|
| `models/preprocessor/preprocessor.joblib` | Preprocesador ajustado | Backend (predicción) y reentrenamiento |
| `data/processed/train_resampled.csv` | Entrenamiento balanceado (SMOTENC) + objetivo | Entrenamiento final del modelo |
| `data/processed/train_original.csv` | Entrenamiento sin balancear + objetivo | Validación cruzada (ver nota) |
| `data/processed/test.csv` | Prueba intacta + objetivo | Evaluación final, una sola vez |
| `data/processed/split_ids.csv` | `EmployeeNumber` y a qué conjunto pertenece | Trazabilidad |
| `data/processed/metadata.json` | Parámetros, versiones y conteos | Reproducibilidad e informe |

## 6. Notas para el Sprint 2

- **Validación cruzada:** no usar `train_resampled.csv` para validar, porque los sintéticos de un pliegue se parecen
  a sus vecinos reales en otro pliegue y las métricas salen infladas. La validación cruzada se hace sobre
  `train_original.csv`, con el balanceo aplicado dentro de cada pliegue.
- **Umbral de riesgo e hiperparámetros:** se eligen con validación, nunca con `test.csv`. La prueba se usa una sola vez,
  al final.
- **Nombres para SHAP:** las columnas de salida ya tienen nombres legibles (`OverTime_Yes`, `JobRole_Manager`...).
  Si se quiere mostrar una variable nominal como un solo factor, hay que agrupar sus columnas one-hot al calcular SHAP.

## 7. Limitaciones y decisiones abiertas

- **Origen sintético:** los resultados no demuestran desempeño en un caso real.
- **Variables sensibles:** `Age`, `Gender` y `MaritalStatus` están entre las variables de entrada. El proyecto declara
  que el sistema no busca sancionar ni discriminar. **Decisión del equipo:** evaluar con y sin ellas y decidir con las métricas de validación cruzada;
  conservarlas por paridad con la literatura exigiría documentar el riesgo de sesgo. El script ya prepara la variante sin ellas
  (`python -m retencion.data.prepare --exclude-sensitive`, salida en `data/processed/sin_sensibles/`) y el Sprint 2
  compara ambas con las mismas personas en entrenamiento y prueba (ver `docs/modelado.md`).
- **Balanceo:** el documento del proyecto indica SMOTE; se usa SMOTENC por ser la variante adecuada para datos mixtos.
  Si el docente exige SMOTE estándar, el cambio está localizado en `resample_train`.
