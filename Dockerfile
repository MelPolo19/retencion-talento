# Etapa 1: Compilar el frontend React/Vite dentro del contenedor
# (frontend/dist no necesita estar versionado en Git)
FROM node:20-slim AS frontend-builder

WORKDIR /frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
RUN npm run build


# Etapa 2: Runtime Python 3.13 + FastAPI + PyTorch CPU + SHAP + frontend/dist
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/src:/app \
    PORT=7860 \
    MODEL_BUNDLE_PATH=/app/models/bundle \
    FRONTEND_DIST_PATH=/app/frontend/dist \
    DATABASE_URL=sqlite:////tmp/app.db \
    ALLOW_HF_EMBED=true

# Dependencias mínimas de sistema (OpenMP para scikit-learn/numpy)
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Usuario no-root UID 1000 (recomendado por Hugging Face Spaces)
RUN useradd -m -u 1000 user

WORKDIR /app

COPY requirements-deploy.txt ./
RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir -r requirements-deploy.txt

COPY --chown=user:user pyproject.toml ./
COPY --chown=user:user src/ ./src/
COPY --chown=user:user backend/ ./backend/
COPY --chown=user:user prompts/ ./prompts/
COPY --chown=user:user models/bundle/ ./models/bundle/
COPY --from=frontend-builder --chown=user:user /frontend/dist ./frontend/dist

USER user

EXPOSE 7860

CMD ["sh", "-c", "uvicorn backend.app.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
