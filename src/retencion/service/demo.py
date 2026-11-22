"""Prueba de punta a punta con tu modelo real: python -m retencion.service.demo [--plan]

Carga el bundle, predice sobre el CSV, muestra los empleados de mayor riesgo con sus factores SHAP y,
con --plan, pide a Gemini el plan de retención del primero (usa tu .env).
"""
from __future__ import annotations

import argparse
import json

import pandas as pd

from retencion.data.prepare import ID_COL, ROOT
from retencion.service.bundle import DEFAULT_DIR
from retencion.service.predictor import Predictor


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--bundle", default=str(DEFAULT_DIR))
    ap.add_argument("--csv", default=str(ROOT / "data" / "raw" / "WA_Fn-UseC_-HR-Employee-Attrition.csv"))
    ap.add_argument("--top", type=int, default=3, help="cuántos empleados de mayor riesgo explicar")
    ap.add_argument("--plan", action="store_true", help="generar también el plan con Gemini (empleado de mayor riesgo)")
    args = ap.parse_args()

    pred = Predictor.load(args.bundle)
    df = pd.read_csv(args.csv)
    res = pred.predict(df)
    print(f"Modelo v{pred.version} ({pred.manifest['modelo']}), umbral {pred.threshold:.2f}")
    print(f"{len(res)} empleados · {int(res.at_risk.sum())} en riesgo ({res.at_risk.mean():.0%})")

    top = res.sort_values("probability", ascending=False).head(args.top)
    first = None
    for _, r in top.iterrows():
        row = df[df[ID_COL] == r.employee_id] if ID_COL in df.columns else df.loc[[r.employee_id]]
        d = pred.risk_detail(row)
        first = first or d
        print(f"\nEmpleado {d['employee_id']} · P(renuncia) = {d['probability']:.2f}")
        for f in d["factors"]:
            print(f"  {f['impacto']:+.3f}  {f['factor']:<32} valor={f['valor']!s:<18} "
                  f"{'accionable' if f['actionable'] else 'contexto'}")

    if args.plan and first:
        from retencion.llm.client import GeminiClient
        from retencion.llm.generate import PlanGenerationError, SinFactoresAccionables, generate_plan
        try:
            r = generate_plan(GeminiClient(), first["probability"], first["threshold"], first["factors"])
            print(f"\nPlan de retención ({r.llm_model}, {r.prompt_version}, {r.attempts} intento/s):")
            print(json.dumps(r.plan, ensure_ascii=False, indent=2))
        except SinFactoresAccionables:
            print("\nNingún factor principal es accionable: no hay plan que proponer.")
        except PlanGenerationError as e:
            print("\nNo se obtuvo un plan válido:", *e.errors, sep="\n  - ")


if __name__ == "__main__":
    main()
