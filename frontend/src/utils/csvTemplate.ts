/**
 * Plantilla CSV de ejemplo con las 31 columnas exactas requeridas por el backend
 * (backend/app/csv_schema.py), excluyendo expresamente atributos sensibles
 * (Age, Gender, MaritalStatus).
 */
export const CSV_TEMPLATE_FILENAME = "plantilla_empleados.csv";

export const CSV_TEMPLATE_COLUMNS: readonly string[] = [
  "EmployeeNumber",
  "Department",
  "JobRole",
  "BusinessTravel",
  "DailyRate",
  "DistanceFromHome",
  "Education",
  "EducationField",
  "EmployeeCount",
  "EnvironmentSatisfaction",
  "HourlyRate",
  "JobInvolvement",
  "JobLevel",
  "JobSatisfaction",
  "MonthlyIncome",
  "MonthlyRate",
  "NumCompaniesWorked",
  "Over18",
  "OverTime",
  "PercentSalaryHike",
  "PerformanceRating",
  "RelationshipSatisfaction",
  "StandardHours",
  "StockOptionLevel",
  "TotalWorkingYears",
  "TrainingTimesLastYear",
  "WorkLifeBalance",
  "YearsAtCompany",
  "YearsInCurrentRole",
  "YearsSinceLastPromotion",
  "YearsWithCurrManager",
];

const SAMPLE_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = [
  [
    9001,
    "Sales",
    "Sales Executive",
    "Travel_Frequently",
    850,
    14,
    3,
    "Marketing",
    1,
    2,
    65,
    3,
    2,
    2,
    4800,
    14200,
    3,
    "Y",
    "Yes",
    12,
    3,
    3,
    80,
    0,
    6,
    2,
    2,
    4,
    3,
    3,
    2,
  ],
  [
    9002,
    "Research & Development",
    "Research Scientist",
    "Travel_Rarely",
    1120,
    4,
    4,
    "Life Sciences",
    1,
    4,
    78,
    3,
    3,
    4,
    8200,
    18500,
    1,
    "Y",
    "No",
    18,
    3,
    4,
    80,
    2,
    10,
    3,
    3,
    8,
    5,
    1,
    5,
  ],
];

/** Construye el contenido CSV con BOM UTF-8 para abrir correctamente en Excel. */
export function buildCsvTemplateContent(): string {
  const lines = [
    CSV_TEMPLATE_COLUMNS.join(","),
    ...SAMPLE_ROWS.map((row) => row.join(",")),
  ];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** Dispara la descarga local del archivo plantilla_empleados.csv. */
export function downloadCsvTemplate(): void {
  const blob = new Blob([buildCsvTemplateContent()], {
    type: "text/csv;charset=utf-8",
  });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = CSV_TEMPLATE_FILENAME;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    document.body.removeChild(link);
    URL.revokeObjectURL(objectUrl);
  }
}
