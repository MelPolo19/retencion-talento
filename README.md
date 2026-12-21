# Sistema de Retención Prescriptiva de Talento (PY-RT-002)

Sistema web con Deep Learning e IA generativa que estima el riesgo de renuncia de cada colaborador y propone un plan
de retención personalizado. Proyecto del curso Ingeniería de Software II (UNS, 2026-2). El documento de referencia es
`PROYECTO.md`.

**Estado:** Sprints 1–4 implementados (preparación de datos, modelo MLP + MLflow + SHAP, API FastAPI con Gemini,
dashboard React/TypeScript, medición de desempeño y reentrenamiento simulado).

## Estructura

```
data/raw/            CSV original (no se sube a Git)
data/processed/      datos procesados y metadata.json (se generan, no se suben)
models/preprocessor/ preprocesador ajustado (se genera, no se sube)
models/bundle/       modelo 'champion' empaquetado para que la API arranque tras clonar
src/retencion/data/  preparación de datos (HU10)
src/retencion/models/ entrenamiento (HU11), MLflow (HU12) y SHAP (HU15)
src/retencion/service/ servicio de predicción y empaquetado (HU13)
src/retencion/llm/   integración y validación del plan con Gemini (HU16–HU18)
backend/app/         API REST en FastAPI (auth, usuarios, CSV, predicciones, planes, exportaciones)
backend/tests/       pruebas de la API (pytest)
frontend/            dashboard web en React + TypeScript + Vite + Tailwind + Recharts (Vitest)
prompts/             prompts versionados del LLM (HU18)
scripts/             utilidades de muestra, medición de desempeño y reentrenamiento simulado
reports/             resultados generados localmente; no se suben
tests/               pruebas automáticas de datos, modelo, servicio y LLM
docs/                contrato API (api.md), dataset.md, modelado.md y evidencias/
```

## Puesta en marcha

Requiere **Python 3.12 o 3.13** (3.10 a 3.14 también sirven) y **Node.js 20+** para el frontend.
**No uses Python 3.15 todavía**: PyTorch aún no publica paquetes para esa versión. En Windows: `py -3.13 -m venv .venv`.

```bash
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
pip install -e .
```

### Variables de entorno y primer administrador

1. Copiar `.env.example` como `.env` y completar `JWT_SECRET` (mínimo 32 caracteres) y `GEMINI_API_KEY` (si se van a
   generar planes con Gemini). Nunca subir `.env` a Git.
2. Crear el primer usuario administrador (pide correo, nombre y contraseña por consola):

```bash
python -m backend.app.create_admin
```

### Desarrollo (backend + frontend)

En una terminal levantar la API (`http://localhost:8000`, documentación interactiva en `/docs`):

```bash
uvicorn backend.app.main:app --reload
```

En otra terminal instalar dependencias y levantar el frontend (`http://localhost:5173`):

```bash
cd frontend
npm install
npm run dev
```

## Obtener el dataset

1. Descargar el CSV desde Kaggle (enlace en `docs/dataset.md`).
2. Dejarlo como `data/raw/WA_Fn-UseC_-HR-Employee-Attrition.csv`.

## Preparar los datos (HU10)

```bash
python -m retencion.data.prepare
# o con otra ruta: python -m retencion.data.prepare --input ruta/al/archivo.csv
```

Imprime el resumen de clases (completo, entrenamiento, entrenamiento balanceado y prueba) y deja los artefactos en
`data/processed/` y `models/preprocessor/`. Con la misma semilla, el resultado es siempre el mismo.

## Modelado (Sprint 2)

```bash
python -m retencion.data.prepare --exclude-sensitive            # variante sin Age, Gender y MaritalStatus
python -m retencion.models.train --stage cv --variant ambas --search   # compara modelos y variantes (no toca la prueba)
python -m retencion.models.train --stage final --variant sin_sensibles --search   # evalúa en prueba y registra la versión
python -m retencion.models.train --stage final --variant sin_sensibles --search --model mlp   # (opcional) forzar el modelo
python -m retencion.models.tracking listar                      # versiones registradas y sus métricas
python -m retencion.models.tracking promover 1                  # versión activa ('champion')
python -m retencion.models.explain --variant sin_sensibles      # SHAP: top 5 factores por empleado
mlflow ui --backend-store-uri sqlite:///mlflow.db               # interfaz web de MLflow
```

Detalle y criterios en `docs/modelado.md`.

## Servicio de predicción y plan con IA (Sprint 3)

```bash
python -m retencion.service.bundle                 # reempaqueta el modelo 'champion' en models/bundle
python -m retencion.service.demo --top 3           # predice y explica a los 3 empleados de mayor riesgo
python -m retencion.service.demo --top 3 --plan    # además pide a Gemini el plan del primero (usa .env)
python -m retencion.llm.check                      # prueba de la clave y del modelo de Gemini
```

El backend carga `models/bundle` con `retencion.service.Predictor` (probabilidades de toda una carga de una vez;
SHAP solo al abrir el detalle de un empleado o al exportar riesgo) y genera planes con `retencion.llm.generate_plan`.
El cálculo SHAP (`KernelExplainer`) es **determinista**: utiliza una semilla local fija por fila (sin alterar el estado
global de NumPy) con `nsamples=500`, garantizando el mismo top-5 y los mismos valores entre `GET /employees/{id}/risk`,
`POST /employees/{id}/recommendation` y `GET /datasets/{id}/export/risk.csv`.

## Modo de un solo servidor (demo)

Para ejecutar la aplicación completa desde un único servidor en `http://localhost:8000` (el backend sirve
`frontend/dist` automáticamente cuando existe `frontend/dist/index.html`, o la ruta definida en `FRONTEND_DIST_PATH`):

```bash
cd frontend
npm run build
cd ..
uvicorn backend.app.main:app
```

Luego abrir `http://localhost:8000` en el navegador (`frontend/.env.production` ya fija `VITE_API_URL=/api/v1` para usar
el mismo origen).

### Despliegue gratuito en Hugging Face Spaces (Paso 7)

El proyecto incluye un `Dockerfile` multi-stage (compila `frontend/dist` dentro del contenedor sin requerir subirlo a
Git) y `requirements-deploy.txt` con PyTorch CPU-only. Consulta los pasos completos en
`docs/despliegue_huggingface.md`.

## Pruebas

```bash
pytest                      # datos, modelo, servicio, LLM y API (backend/tests)
cd frontend && npm test     # pruebas unitarias y de componentes (Vitest)
```

Las pruebas usan datos sintéticos con el mismo esquema, así que no necesitan el CSV real ni llamadas reales a Gemini.
Verifican el pipeline sin fuga de datos, el servicio de predicción, la validación anti-alucinaciones, los endpoints y
permisos de la API y las vistas del frontend.

## Medición de desempeño

Con el servidor ya levantado (`uvicorn backend.app.main:app`), ejecuta `scripts/medir_desempeno.py` para medir
latencias de los endpoints y validar automáticamente la calidad de los planes generados con Gemini. Las credenciales se
toman de `MEDIR_EMAIL` y `MEDIR_PASSWORD` o se solicitan de forma interactiva (nunca en código ni en archivos):

```bash
# Usando una carga existente (genera reports/desempeno_sprint4.md y reports/desempeno_sprint4.csv)
python scripts/medir_desempeno.py --dataset-id 1 --repeticiones 3 --rep-rapidas 10 --planes 10

# Evaluar solo la calidad de los planes ya existentes sin llamar a Gemini
python scripts/medir_desempeno.py --dataset-id 1 --solo-evaluar

# Subiendo un CSV nuevo para medir también POST /datasets
python scripts/medir_desempeno.py --csv data/sample/empleados_ejemplo.csv --base-url http://localhost:8000/api/v1 --salida reports/
```

## Reentrenamiento simulado (Paso 6)

Simula la llegada de un lote nuevo (remuestreo con deriva controlada desde el entrenamiento de `sin_sensibles`, sin
tocar el conjunto de prueba de 294 filas), registra el candidato v2 en MLflow, calcula la deriva de datos (PSI y KS) y
evalúa la regla de promoción (`recall(v2) >= recall(v1)` y `F1(v2) >= F1(v1)`). Genera
`reports/reentrenamiento_simulado.md` y `reports/reentrenamiento_simulado.csv` sin modificar `models/bundle` ni el
backend:

```bash
# Simulación por defecto (300 filas, deriva leve; no promueve automáticamente)
python scripts/simular_reentrenamiento.py --filas 300 --semilla 42 --deriva leve

# Promover a champion solo si v2 cumple la regla en el conjunto de prueba
python scripts/simular_reentrenamiento.py --filas 300 --semilla 42 --deriva moderada --promover
```

## Respaldos y restauración (HU28)

Los respaldos de base de datos se almacenan **fuera del repositorio** (por defecto en `~/retencion-talento-backups`)
y generan checksum SHA-256 para verificar integridad antes de restaurar:

```bash
python scripts/backup_db.py backup
python scripts/backup_db.py list
python scripts/backup_db.py verify "<ruta_al_respaldo>"
python scripts/backup_db.py restore "<ruta_al_respaldo>" --force
```

El procedimiento completo para SQLite (local) y PostgreSQL/Neon está en `docs/respaldos.md`.

## Reglas del equipo (de PROYECTO.md)

- Claves de API y secretos en variables de entorno (`.env`), nunca en el repositorio.
- Código, modelo, preprocesador y prompts versionados.
- El código generado con asistentes (Antigravity u otros) se revisa línea por línea; el prompt usado se anota en el
  commit o en la tarjeta de Jira.
