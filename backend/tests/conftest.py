"""
conftest.py — se ejecuta ANTES de cualquier import del módulo de tests.

Fija JWT_SECRET y DATABASE_URL en el entorno para que Settings() (que se
instancia al importar config.py) no falle ni use valores de .env.
"""
from __future__ import annotations

import os

# Estos valores deben establecerse ANTES de que se importen los módulos de la app.
os.environ.setdefault("JWT_SECRET", "test-secret-key-must-be-at-least-32chars!")
os.environ.setdefault("DATABASE_URL", "sqlite:///:memory:")
os.environ.setdefault("FRONTEND_ORIGIN", "http://localhost:5173")
