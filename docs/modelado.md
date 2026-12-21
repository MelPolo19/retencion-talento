# Modelado (Sprint 2: HU11, HU12, HU15)

## 1. Protocolo de evaluación (sin fuga de datos)

| Etapa | Datos | Para qué |
|---|---|---|
| Validación cruzada (5 pliegues, estratificada) | `train_original.csv` (sin balancear) | Comparar modelos y variantes. SMOTENC se aplica **dentro de cada pliegue**, solo a la parte de entrenamiento; el pliegue de validación conserva su desbalance real |
| Entrenamiento final | `train_resampled.csv` (balanceado) | Reentrenar el mejor modelo con todo el entrenamiento |
| Evaluación final | `test.csv` | Se usa **una sola vez**, después de elegir variante y modelo |

La prueba nunca interviene en la elección del modelo, de la variante ni del umbral.

## 2. Modelos comparados

| Modelo | Rol |
|---|---|
| `logreg` (regresión logística) | Modelo base lineal |
| `random_forest` | Modelo base de árboles |
| `gradient_boosting` | Modelo base de árboles con boosting |
| `mlp` (PyTorch, capas 64-32, dropout 0.3) | Modelo de Deep Learning del proyecto |

Los modelos base existen para saber si el MLP aporta algo: en datos tabulares pequeños es frecuente que un modelo
más simple iguale o supere a una red neuronal. Si ocurre, se reporta tal cual; el aporte del proyecto está en la
capa prescriptiva (LLM), no en que gane el MLP.

## 3. Evaluación justa y criterio de selección

La selección prioriza el recall de la clase renuncia (HU11). Como el recall solo se puede inflar prediciendo
"renuncia" para todos, se usa **F2** (el recall pesa 4 veces más que la precisión), con el AUC como desempate.
Se reportan también precisión, F1, AUC y AUC-PR.

Para que ningún modelo parta con ventaja, todos reciben **las mismas reglas**:

- **Umbral propio por modelo.** Cada modelo corta en el umbral que maximiza F2. En cada pliegue, ese umbral se
  elige con las predicciones de los **otros** pliegues, nunca con las del pliegue que se evalúa. El umbral final
  del modelo ganador se calcula con todas las predicciones fuera de pliegue y se guarda con la versión registrada.
- **Búsqueda corta de hiperparámetros para los 4 modelos** (`--search`): 4 configuraciones para la regresión
  logística, el random forest y el gradient boosting, y 8 para el MLP (capas, dropout y weight decay).
  Todas se comparan con los mismos pliegues y los mismos datos balanceados. Las configuraciones probadas quedan en
  `reports/busqueda_<variante>.csv`.
- **Sesgo optimista conocido.** La configuración ganadora se elige con la misma validación cruzada con que se
  reporta, así que sus métricas son algo optimistas, y más en el modelo con más configuraciones (el MLP). El número
  que no tiene ese sesgo es el de la prueba final.

Un umbral bajo cambia la lectura: sube el recall y baja la precisión (se marcan como riesgo más empleados de los
que realmente renuncian). Es una decisión de diseño coherente con el objetivo del sistema, que ordena por riesgo
para que el especialista priorice, y no sustituye su criterio.

Si el equipo decide usar un modelo distinto del que gana por F2 (por ejemplo, porque hay un empate dentro de la
variación entre pliegues), se usa `--model` en la etapa final. La versión registrada queda marcada como
`seleccion = manual` en MLflow, para que la decisión sea trazable.

## 4. Variantes: con y sin variables sensibles

`completo` (49 columnas) y `sin_sensibles` (44; sin `Age`, `Gender` y `MaritalStatus`). Usan **las mismas personas
en entrenamiento y prueba**, así que la comparación es justa.

```
python -m retencion.data.prepare                       # variante completa
python -m retencion.data.prepare --exclude-sensitive   # variante sin sensibles
python -m retencion.models.train --stage cv --variant ambas --search
```

Regla de decisión propuesta: si la diferencia en F2 entre variantes es menor que la desviación entre pliegues,
se usa `sin_sensibles` y se documenta con estos números. Si es grande, se discute en el equipo.

## 5. Versionado con MLflow (HU12)

Todo se guarda en `mlflow.db` (SQLite local, no se sube a Git).

```
python -m retencion.models.train --stage final --variant sin_sensibles --search   # registra una nueva versión
python -m retencion.models.train --stage final --variant sin_sensibles --search --model mlp   # forzar el modelo (selección manual)
python -m retencion.models.tracking listar                                # ver versiones y métricas
python -m retencion.models.tracking promover 1                            # versión activa ('champion')
mlflow ui --backend-store-uri sqlite:///mlflow.db                         # interfaz web
```

Cada versión conserva parámetros, **umbral de decisión** (`tracking.get_threshold(version)`), métricas (validación
cruzada y prueba), matriz de confusión, el hash del CSV de origen, el preprocesador y su `metadata.json`. Se puede cargar una versión concreta (`tracking.load_model(2)`) o la
activa (`tracking.load_model("champion")`). Una versión nueva **no** pasa a ser la activa hasta promoverla.

## 6. Explicabilidad con SHAP (HU15)

```
python -m retencion.models.explain --variant sin_sensibles
```

- Los valores SHAP se calculan sobre la probabilidad de renuncia: +0.08 significa "este factor sube el riesgo
  8 puntos". Base + suma de factores = probabilidad predicha.
- Las columnas one-hot de una variable se suman en un solo factor con nombre legible (`JobRole_*` → "Puesto").
- Por empleado se devuelven los 5 factores principales con nombre, valor real, impacto y dirección.
- Salidas: `reports/shap_top5_<variante>.csv` y `reports/shap_global_<variante>.csv`.

## 7. Nivel de confianza (HU14)

Conforme al acuerdo documentado en `PROYECTO.md` (§11.6, HU14), el sistema expone un indicador simple y transparente de **confianza respecto al umbral de decisión**, basado en el margen `|probabilidad - umbral|`:

| Nivel de confianza | Regla | Interpretación para RR. HH. |
|---|---|---|
| **Alta** | `|p - umbral| >= 0.20` | La estimación está claramente alejada del corte de decisión. |
| **Media** | `0.08 <= |p - umbral| < 0.20` | Margen intermedio respecto al umbral. |
| **Baja** | `|p - umbral| < 0.08` | Caso fronterizo muy cercano al umbral; conviene revisión detallada. |

**Nota metodológica honesta:** las probabilidades de salida del MLP entrenado con SMOTENC **no** están calibradas mediante Platt scaling ni regresión isotónica. Este indicador mide la cercanía a la frontera de decisión para apoyar la priorización de RR. HH., no una probabilidad calibrada en sentido frecuentista.

## 8. Limitaciones

- Dataset sintético: las métricas no se extrapolan a un caso real.
- Con ~1,470 filas, las métricas de prueba (294 filas, 47 renuncias) tienen mucha incertidumbre: un caso más o menos
  mueve el recall más de 2 puntos. Por eso la decisión se apoya en la validación cruzada y la prueba solo confirma.
- Si el MLP no supera a un modelo más simple tras esta evaluación, se reporta tal cual (ver sección 2).
- SHAP explica el modelo, no causalidad: un factor que "aumenta el riesgo" no implica que cambiarlo reduzca la renuncia.
