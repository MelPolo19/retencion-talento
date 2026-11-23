# AGENTS.md — contexto para asistentes de código (Codex, Antigravity)

Proyecto PY-RT-002: sistema web que estima el riesgo de renuncia de cada colaborador (MLP en PyTorch), explica la
predicción (SHAP) y genera un plan de retención con un LLM (Gemini). Curso Ingeniería de Software II, UNS.

**Lee antes de trabajar:** `PROYECTO.md` (alcance e historias de usuario), `docs/api.md` (contrato de la API y del JSON
del LLM) y `docs/modelado.md` (cómo se entrenó el modelo). Si algo de estos documentos y tu idea chocan, gana el
documento; si crees que está mal, díselo a Mel en lugar de cambiarlo.

## Estructura

```
src/retencion/data/      HU10, preparación de datos            (NO TOCAR)
src/retencion/models/    entrenamiento, MLflow, SHAP            (NO TOCAR)
src/retencion/llm/       módulo Gemini: prompt, validación      (lo escribe Claude; no modificar sin avisar)
src/retencion/service/   servicio de predicción (HU13)          (lo escribe Claude)
backend/app/             API FastAPI: auth, usuarios, CSV, rutas
frontend/                React + TypeScript + Vite + Tailwind + Recharts
prompts/                 prompts versionados del LLM (HU18)      (no editar sin avisar)
tests/                   pruebas (pytest); backend/tests para la API
```

El backend **importa** `retencion.service` y `retencion.llm`; no reimplementa predicción ni llamadas a Gemini.

## Stack

Python 3.13, FastAPI + Uvicorn + Pydantic v2, SQLAlchemy 2 + Alembic, SQLite en desarrollo (la URL de la base sale de
`DATABASE_URL`, para pasar a PostgreSQL sin cambiar código), JWT para autenticación, React 18 + TypeScript + Vite +
Tailwind + Recharts. Pruebas: pytest (backend) y Vitest (frontend).

## Reglas obligatorias

1. **Secretos solo en variables de entorno** (`.env`, ya en `.gitignore`). Jamás claves en código, ejemplos o commits.
   Mantén un `.env.example` con nombres y valores falsos. No leas ni muestres el contenido de .env; usa solo .env.example.
2. **No usar Age, Gender ni MaritalStatus** en ninguna parte del flujo de predicción ni del prompt (decisión de equipo:
   el sistema no discrimina). Tampoco mostrarlas como factores.
3. **Rutas y datos**: nunca leer ni escribir en `data/`, `models/`, `mlruns/`, `mlflow.db` desde la API. El modelo se
   obtiene vía `retencion.service`.
4. **Seguridad (OWASP Top 10)**: contraseñas con bcrypt/argon2, validación Pydantic en toda entrada, consultas solo con
   SQLAlchemy (sin SQL a mano), límite de tamaño y tipo en la subida de CSV, CORS limitado al origen del frontend,
   mensajes de error sin datos internos, roles verificados en el servidor (nunca solo en el frontend).
5. **Datos personales**: el CSV subido contiene datos de personas. No imprimirlos en logs ni en errores.
6. **Pruebas**: cada endpoint nuevo lleva al menos una prueba de caso feliz y una de error/permiso. Antes de dar algo
   por terminado: `pytest` en verde.
7. **Cambios pequeños**: una rama por tarea (`feat/...`), commits pequeños, sin reformatear archivos que no tocaste.
8. **Idioma**: nombres de código en inglés o como ya estén en el repo; textos al usuario, comentarios y docs en español.
9. En el mensaje del commit, anotar el prompt usado con el asistente (regla del equipo).

## Comandos

```bash
pytest                                          # pruebas existentes
uvicorn backend.app.main:app --reload           # API en desarrollo
cd frontend && npm run dev                      # frontend
```
