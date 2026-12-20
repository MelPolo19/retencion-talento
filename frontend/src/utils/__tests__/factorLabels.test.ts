import { describe, expect, it } from "vitest";
import {
  ACTIONABLE_FACTOR_LABELS,
  formatFactorValue,
  resolveFactorLabel,
} from "../factorLabels";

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

  it("traduce valores crudos del dataset IBM HR al español legible", () => {
    expect(formatFactorValue("OverTime", "Yes")).toBe("Sí");
    expect(formatFactorValue("OverTime", "No")).toBe("No");
    expect(formatFactorValue("BusinessTravel", "Travel_Frequently")).toBe(
      "Viaja con frecuencia",
    );
    expect(formatFactorValue("BusinessTravel", "Non-Travel")).toBe("Sin viajes");
    expect(formatFactorValue("JobSatisfaction", 2)).toBe("2 / 4 (Media)");
    expect(formatFactorValue("WorkLifeBalance", 4)).toBe("4 / 4 (Excelente)");
    expect(formatFactorValue("StockOptionLevel", 0)).toBe("0 (Sin opciones)");
    expect(formatFactorValue("StockOptionLevel", 2)).toBe("Nivel 2");
    expect(formatFactorValue("PercentSalaryHike", 14)).toBe("14 %");
    expect(formatFactorValue("DistanceFromHome", 12)).toBe("12 km");
    expect(formatFactorValue("YearsAtCompany", 1)).toBe("1 año");
    expect(formatFactorValue("TotalWorkingYears", 5)).toBe("5 años");
    expect(formatFactorValue("OverTime", null)).toBe("Sin dato");
  });
});
