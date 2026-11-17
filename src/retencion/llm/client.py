"""Clientes del LLM. Gemini real y un cliente falso para pruebas."""
from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Protocol

from retencion.data.prepare import ROOT

DEFAULT_MODEL = "gemini-3.1-flash-lite"   # gemini-2.5-flash ya no está disponible para cuentas nuevas
TRANSIENT = (429, 500, 503, 504)
BACKOFF_S = (2, 5, 10)


class LLMConfigError(RuntimeError):
    pass


class LLMError(RuntimeError):
    """Fallo al llamar al LLM (cuota, modelo inexistente, red...). El mensaje nunca incluye la clave."""


class LLMClient(Protocol):
    model: str

    def complete(self, prompt: str) -> str: ...


def load_env(path: Path | None = None) -> None:
    """Carga KEY=VALOR de .env a os.environ sin pisar variables ya definidas."""
    path = path or ROOT / ".env"
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


class GeminiClient:
    def __init__(self, api_key: str | None = None, model: str | None = None,
                 temperature: float = 0.2, timeout_s: int = 60):
        load_env()
        self.api_key = api_key or os.environ.get("GEMINI_API_KEY", "")
        if not self.api_key or self.api_key.startswith("tu-clave"):
            raise LLMConfigError("Falta GEMINI_API_KEY en el archivo .env (o está con el valor de ejemplo).")
        self.model = model or os.environ.get("GEMINI_MODEL", DEFAULT_MODEL)
        self.temperature = temperature
        self.timeout_s = timeout_s
        from google import genai  # import tardío: las pruebas no lo necesitan

        self._client = genai.Client(api_key=self.api_key)

    def complete(self, prompt: str) -> str:
        from google.genai import types

        cfg = types.GenerateContentConfig(
            temperature=self.temperature,
            response_mime_type="application/json",
            max_output_tokens=4096,
            http_options=types.HttpOptions(timeout=self.timeout_s * 1000),
        )
        for espera in (*BACKOFF_S, None):
            try:
                resp = self._client.models.generate_content(model=self.model, contents=prompt, config=cfg)
                return resp.text or ""
            except Exception as e:
                transitorio = getattr(e, "code", None) in TRANSIENT
                if transitorio and espera is not None:
                    time.sleep(espera)      # saturación o cuota por minuto: se espera y se reintenta
                    continue
                msg = " ".join(str(e).split())[:300].replace(self.api_key, "***")
                raise LLMError(f"{type(e).__name__}: {msg}") from None

    def list_models(self) -> list[str]:
        """Modelos Gemini que admiten generación de contenido con esta clave."""
        out = []
        for m in self._client.models.list():
            actions = getattr(m, "supported_actions", None) or []
            name = (m.name or "").removeprefix("models/")
            if "gemini" in name and ("generateContent" in actions or not actions):
                out.append(name)
        return sorted(out)


class FakeLLM:
    """Responde con textos predefinidos, en orden. Para pruebas sin red."""

    def __init__(self, responses: list[str], model: str = "fake-llm"):
        self.model = model
        self._responses = list(responses)
        self.prompts: list[str] = []

    def complete(self, prompt: str) -> str:
        self.prompts.append(prompt)
        if not self._responses:
            raise RuntimeError("FakeLLM sin más respuestas")
        return self._responses.pop(0)
