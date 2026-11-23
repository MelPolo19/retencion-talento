"""Dependencia de FastAPI para el cliente de Gemini."""
from functools import lru_cache

from fastapi import HTTPException

from backend.app.core.config import settings
from retencion.llm.client import GeminiClient, LLMClient, LLMConfigError


@lru_cache(maxsize=1)
def _build_client(api_key: str, model: str) -> GeminiClient:
    return GeminiClient(api_key=api_key, model=model)


def get_llm_client() -> LLMClient:
    api_key = (settings.GEMINI_API_KEY or "").strip()
    if not api_key:
        raise HTTPException(status_code=503, detail="Servicio de IA no disponible")

    try:
        return _build_client(api_key, settings.GEMINI_MODEL)
    except LLMConfigError:
        raise HTTPException(status_code=503, detail="Servicio de IA no disponible") from None
    except Exception:
        raise HTTPException(status_code=502, detail="No se pudo generar un plan válido") from None
