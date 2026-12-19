/**
 * Etiquetas en español para las 13 variables accionables del modelo predictivo,
 * alineadas con los nombres empleados por el backend (src/retencion/models/explain.py).
 */
export const ACTIONABLE_FACTOR_LABELS: Readonly<Record<string, string>> = {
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
};

const NORMALIZED_ACTIONABLE_FACTOR_LABELS: ReadonlyMap<string, string> = new Map(
  Object.entries(ACTIONABLE_FACTOR_LABELS).map(([variable, label]) => [
    variable.trim().toLowerCase(),
    label,
  ]),
);

/**
 * Resuelve el nombre visible en español de un factor respetando el orden de prioridad:
 * 1) etiqueta del factor SHAP del mismo empleado,
 * 2) diccionario constante de las 13 variables accionables,
 * 3) código técnico original como último respaldo.
 */
export function resolveFactorLabel(
  rawFactor: string,
  shapLabelsByVariable?: ReadonlyMap<string, string>,
): string {
  const normalized = rawFactor.trim().toLowerCase();
  if (!normalized) {
    return rawFactor;
  }

  return (
    shapLabelsByVariable?.get(normalized) ??
    NORMALIZED_ACTIONABLE_FACTOR_LABELS.get(normalized) ??
    rawFactor
  );
}
