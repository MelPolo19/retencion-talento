import { describe, expect, it } from "vitest";
import { ACTIONABLE_FACTOR_LABELS, resolveFactorLabel } from "../factorLabels";

describe("factorLabels", () => {
  it("contiene exactamente las 13 variables accionables con las etiquetas en español del backend", () => {
    expect(Object.keys(ACTIONABLE_FACTOR_LABELS)).toHaveLength(13);
    expect(ACTIONABLE_FACTOR_LABELS).toEqual({
      OverTime: "Horas extra",
      StockOptionLevel: "Opciones de acciones",
      MonthlyIncome: "Ingreso mensual",
      PercentSalaryHike: "Aumento salarial (%)",
      JobInvolvement: "Involucramiento en el trabajo",
      JobSatisfaction: "Satisfacción laboral",
      EnvironmentSatisfaction: "Satisfacción con el ambiente",
      WorkLifeBalance: "Equilibrio vida-trabajo",
      RelationshipSatisfaction: "Satisfacción con las relaciones",
      TrainingTimesLastYear: "Capacitaciones el último año",
      YearsSinceLastPromotion: "Años desde el último ascenso",
      BusinessTravel: "Frecuencia de viajes",
      DistanceFromHome: "Distancia al trabajo",
    });
  });

  it("aplica el orden de prioridad: 1) factor SHAP del empleado, 2) diccionario, 3) código técnico", () => {
    const shapLabels = new Map<string, string>([
      ["overtime", "Horas extra personalizadas (SHAP)"],
      ["customshapvar", "Etiqueta exclusiva de SHAP"],
    ]);

    // 1) Prioriza la etiqueta SHAP sobre el diccionario
    expect(resolveFactorLabel("OverTime", shapLabels)).toBe(
      "Horas extra personalizadas (SHAP)",
    );
    expect(resolveFactorLabel("CustomShapVar", shapLabels)).toBe(
      "Etiqueta exclusiva de SHAP",
    );

    // 2) Usa el diccionario cuando la variable accionable no está en SHAP
    expect(resolveFactorLabel("WorkLifeBalance", shapLabels)).toBe(
      "Equilibrio vida-trabajo",
    );
    expect(resolveFactorLabel("  businesstravel  ", shapLabels)).toBe(
      "Frecuencia de viajes",
    );
    expect(resolveFactorLabel("DistanceFromHome")).toBe("Distancia al trabajo");

    // 3) Usa el código técnico como último respaldo cuando no está ni en SHAP ni en el diccionario
    expect(resolveFactorLabel("YearsWithCurrManager", shapLabels)).toBe(
      "YearsWithCurrManager",
    );
    expect(resolveFactorLabel("UnknownMetricCode")).toBe("UnknownMetricCode");
  });
});
