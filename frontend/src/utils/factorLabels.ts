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

const SATISFACTION_SCALE: Readonly<Record<number, string>> = {
  1: "1 / 4 (Baja)",
  2: "2 / 4 (Media)",
  3: "3 / 4 (Alta)",
  4: "4 / 4 (Muy alta)",
};

const WORK_LIFE_BALANCE_SCALE: Readonly<Record<number, string>> = {
  1: "1 / 4 (Deficiente)",
  2: "2 / 4 (Regular)",
  3: "3 / 4 (Bueno)",
  4: "4 / 4 (Excelente)",
};

const EDUCATION_SCALE: Readonly<Record<number, string>> = {
  1: "1 (Técnico / secundaria)",
  2: "2 (Universitario incompleto)",
  3: "3 (Grado universitario)",
  4: "4 (Maestría)",
  5: "5 (Doctorado)",
};

const PERFORMANCE_SCALE: Readonly<Record<number, string>> = {
  1: "1 (Bajo)",
  2: "2 (Bueno)",
  3: "3 (Excelente)",
  4: "4 (Sobresaliente)",
};

const BUSINESS_TRAVEL_LABELS: Readonly<Record<string, string>> = {
  travel_frequently: "Viaja con frecuencia",
  travel_rarely: "Viaja ocasionalmente",
  "non-travel": "Sin viajes",
};

const DEPARTMENT_LABELS: Readonly<Record<string, string>> = {
  sales: "Ventas",
  "research & development": "Investigación y Desarrollo",
  "human resources": "Recursos Humanos",
};

const SATISFACTION_VARS = new Set([
  "jobsatisfaction",
  "environmentsatisfaction",
  "relationshipsatisfaction",
  "jobinvolvement",
]);

const YEAR_VARS = new Set([
  "yearsatcompany",
  "yearsincurrentrole",
  "yearssincelastpromotion",
  "yearswithcurrmanager",
  "totalworkingyears",
]);

const INTEGER_FORMATTER = new Intl.NumberFormat("es-PE");

function parseNumericValue(value: string | number): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Traduce a lenguaje natural en español los valores crudos del dataset IBM HR
 * para mostrarlos en el detalle SHAP de forma comprensible para RR. HH.
 */
export function formatFactorValue(
  variable: string,
  value: string | number | boolean | null,
): string {
  if (value === null) {
    return "Sin dato";
  }
  if (typeof value === "boolean") {
    return value ? "Sí" : "No";
  }

  const normalizedVar = variable.trim().toLowerCase();

  if (typeof value === "string") {
    const trimmed = value.trim();
    const lower = trimmed.toLowerCase();

    if (normalizedVar === "overtime" || lower === "yes" || lower === "no") {
      if (lower === "yes") {
        return "Sí";
      }
      if (lower === "no") {
        return "No";
      }
    }

    if (normalizedVar === "businesstravel" && lower in BUSINESS_TRAVEL_LABELS) {
      return BUSINESS_TRAVEL_LABELS[lower];
    }

    if (normalizedVar === "department" && lower in DEPARTMENT_LABELS) {
      return DEPARTMENT_LABELS[lower];
    }
  }

  const numeric = parseNumericValue(value);
  if (numeric !== null) {
    if (SATISFACTION_VARS.has(normalizedVar) && numeric in SATISFACTION_SCALE) {
      return SATISFACTION_SCALE[numeric];
    }
    if (normalizedVar === "worklifebalance" && numeric in WORK_LIFE_BALANCE_SCALE) {
      return WORK_LIFE_BALANCE_SCALE[numeric];
    }
    if (normalizedVar === "education" && numeric in EDUCATION_SCALE) {
      return EDUCATION_SCALE[numeric];
    }
    if (normalizedVar === "performancerating" && numeric in PERFORMANCE_SCALE) {
      return PERFORMANCE_SCALE[numeric];
    }
    if (normalizedVar === "stockoptionlevel") {
      return numeric === 0 ? "0 (Sin opciones)" : `Nivel ${numeric}`;
    }
    if (normalizedVar === "percentsalaryhike") {
      return `${numeric} %`;
    }
    if (normalizedVar === "monthlyincome") {
      return INTEGER_FORMATTER.format(numeric);
    }
    if (normalizedVar === "distancefromhome") {
      return `${numeric} km`;
    }
    if (YEAR_VARS.has(normalizedVar)) {
      return numeric === 1 ? "1 año" : `${numeric} años`;
    }
  }

  return String(value);
}
