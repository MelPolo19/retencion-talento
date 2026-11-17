"""Prueba manual con tu clave real: python -m retencion.llm.check [--model NOMBRE] [--solo-listar]"""
from __future__ import annotations

import argparse
import json

from retencion.llm.client import GeminiClient, LLMConfigError
from retencion.llm.generate import PlanGenerationError, generate_plan

EJEMPLO = [
    {"factor": "Horas extra", "variable": "OverTime", "valor": "Yes", "impacto": 0.143, "direccion": "aumenta el riesgo"},
    {"factor": "Ingreso mensual", "variable": "MonthlyIncome", "valor": 2800, "impacto": 0.081, "direccion": "aumenta el riesgo"},
    {"factor": "Años de experiencia total", "variable": "TotalWorkingYears", "valor": 3, "impacto": 0.060, "direccion": "aumenta el riesgo"},
    {"factor": "Satisfacción laboral", "variable": "JobSatisfaction", "valor": 2, "impacto": 0.044, "direccion": "aumenta el riesgo"},
    {"factor": "Opciones de acciones", "variable": "StockOptionLevel", "valor": 0, "impacto": -0.020, "direccion": "reduce el riesgo"},
]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default=None)
    ap.add_argument("--solo-listar", action="store_true", help="solo lista los modelos disponibles")
    args = ap.parse_args()
    try:
        client = GeminiClient(model=args.model)
    except LLMConfigError as e:
        raise SystemExit(f"Configuración: {e}")
    print(f"Modelo configurado: {client.model}")
    try:
        print("Modelos disponibles para tu clave:")
        for m in client.list_models():
            print("  -", m)
    except Exception as e:
        print(f"No se pudo listar modelos ({type(e).__name__}). Sigo con la prueba.")
    if args.solo_listar:
        return
    try:
        res = generate_plan(client, probability=0.41, threshold=0.19, factors=EJEMPLO)
    except PlanGenerationError as e:
        print("\nNo se obtuvo un plan válido. Errores de validación:")
        for err in e.errors:
            print("  -", err)
        print("\nÚltima respuesta cruda:\n", (e.raw_responses or [""])[-1][:1500])
        raise SystemExit(1)
    print(f"\nPlan válido en {res.attempts} intento(s) con {res.llm_model} ({res.prompt_version}):")
    print(json.dumps(res.plan, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
