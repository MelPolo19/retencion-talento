# Guía de despliegue gratuito en Hugging Face Spaces (Paso 7 — Demostración)

Esta guía permite desplegar **backend (FastAPI + PyTorch CPU + SHAP + Gemini) y frontend (React/Vite)** juntos en un solo contenedor Docker gratuito en Hugging Face Spaces (**16 GB de RAM / 2 vCPU gratis**, sin tarjeta de crédito).

> **¿Por qué no hace falta subir `frontend/dist/` a Git?**
> El [Dockerfile](../Dockerfile) es *multi-stage*: en la etapa 1 usa `node:20-slim` para ejecutar `npm ci` y `npm run build` dentro de Hugging Face, y en la etapa 2 copia el `frontend/dist/` compilado al contenedor Python 3.13 junto con `models/bundle/` y `prompts/`.

---

## 1. (Recomendado) Base de datos PostgreSQL gratuita

Si no configuras `DATABASE_URL`, el contenedor usa SQLite temporal en `/tmp/app.db` (se borra si el Space reinicia). Para conservar usuarios, cargas CSV y planes entre reinicios:

1. Crea un proyecto gratuito en **[Neon](https://neon.tech/)** o **[Supabase](https://supabase.com/)**.
2. Copia la cadena de conexión PostgreSQL (`postgresql://usuario:clave@host/db?sslmode=require`).
   - El backend normaliza automáticamente `postgres://` y `postgresql://` a `postgresql+psycopg://` y activa `pool_pre_ping=True`.

---

## 2. Crear el Space en Hugging Face

1. Inicia sesión en [huggingface.co](https://huggingface.co/) y haz clic en **New Space**.
2. Configura:
   - **Space name:** por ejemplo `retencion-talento`
   - **SDK:** **Docker** (plantilla *Blank*)
   - **Space hardware:** **CPU basic · 2 vCPU · 16 GB · Free**
   - **Visibility:** Public (o Private si solo lo verás con tu cuenta)
3. Crea el Space.

---

## 3. Configurar Secrets y Variables en el Space

Ve a **Settings → Variables and secrets** en tu Space y agrega:

### Secrets (datos confidenciales)

| Nombre | Valor |
|---|---|
| `JWT_SECRET` | Cadena aleatoria de al menos 32 caracteres (puedes generarla con `python -c "import secrets; print(secrets.token_urlsafe(48))"`) |
| `GEMINI_API_KEY` | Tu clave real de Gemini API |
| `DATABASE_URL` | *(Recomendado)* Tu cadena de conexión de Neon o Supabase (`postgresql://...`) |
| `INITIAL_ADMIN_EMAIL` | *(Temporal, solo para el primer arranque)* Correo del primer administrador |
| `INITIAL_ADMIN_PASSWORD` | *(Temporal, solo para el primer arranque)* Contraseña inicial (mín. 10 caracteres) |

### Variables (no sensibles)

| Nombre | Valor |
|---|---|
| `FRONTEND_ORIGIN` | `https://<tu-usuario>-<tu-space>.hf.space` |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite` |
| `INITIAL_ADMIN_NAME` | Nombre del administrador inicial (opcional, por defecto `Administrador`) |

> **Seguridad importante:** apenas inicies sesión por primera vez con tu administrador, **elimina los Secrets `INITIAL_ADMIN_EMAIL` e `INITIAL_ADMIN_PASSWORD`** en la configuración del Space. El bootstrap es idempotente (nunca sobrescribe usuarios existentes), pero conviene no dejar credenciales temporales almacenadas.

---

## 4. Subir el código al Space

Hugging Face Spaces exige un bloque YAML al inicio del `README.md` de su repositorio remoto para reconocer el puerto `7860`:

```yaml
---
title: Retención Prescriptiva de Talento
emoji: 📊
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
---
```

Tienes dos formas simples de subirlo:

### Opción A: Empujar una rama dedicada a Hugging Face (recomendada para no ensuciar `main` de GitHub)

1. Crea un token de acceso en Hugging Face (**Settings → Access Tokens**, permiso *Write*).
2. Agrega el Space como remoto adicional y sube con el frontmatter YAML en una rama `hf-deploy`:

```powershell
git remote add hf https://huggingface.co/spaces/<tu-usuario>/<tu-space>
git checkout -b hf-deploy
```

Agrega el bloque YAML de arriba al principio de `README.md`, haz commit en `hf-deploy` y súbelo al Space:

```powershell
git add README.md
git commit -m "chore: agregar cabecera YAML para Hugging Face Spaces"
git push hf hf-deploy:main
```

3. Luego vuelve a `main` en tu repo local (`git checkout main`). Cada vez que actualices `main`, haces `git checkout hf-deploy && git merge main && git push hf hf-deploy:main`.

---

## 5. Verificar el despliegue

1. En tu Space, abre la pestaña **Logs → Build** para ver la compilación de Node (`npm run build`) y Python (`requirements-deploy.txt` con PyTorch CPU). El primer build tarda ~3–5 minutos.
2. Cuando pase a estado **Running**, prueba:
   - `https://<tu-usuario>-<tu-space>.hf.space/health` → debe responder `{"status":"ok"}`.
   - `https://<tu-usuario>-<tu-space>.hf.space` → pantalla de inicio de sesión.
3. Inicia sesión con tu administrador inicial, sube la plantilla o el dataset de prueba y prueba predicción, SHAP y generación de plan con Gemini.
