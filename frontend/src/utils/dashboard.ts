import type { DatasetListItem, EmployeeListItem, ModelInfoResponse } from "../api";
import { formatPercent1 } from "./format";

export const HISTOGRAM_BIN_STEP = 5;
export const HISTOGRAM_BIN_COUNT = 20;

export interface DashboardKpis {
  totalEmployees: number;
  evaluatedEmployees: number;
  atRiskCount: number;
  lowRiskCount: number;
  atRiskRate: number;
  atRiskPercentage: number;
  threshold: number | null;
  modelVersion: string | null;
}

export interface ProbabilityBin {
  start: number;
  end: number;
  label: string;
  count: number;
  atRiskCount: number;
  lowRiskCount: number;
  containsThreshold: boolean;
}

export interface DepartmentRiskStat {
  department: string;
  total: number;
  atRiskCount: number;
  lowRiskCount: number;
  atRiskRate: number;
  atRiskPercentage: number;
}

export function sortDatasetsByNewest(
  datasets: readonly DatasetListItem[],
): DatasetListItem[] {
  return [...datasets].sort((a, b) => {
    const timeA = Date.parse(a.created_at);
    const timeB = Date.parse(b.created_at);
    const validA = Number.isFinite(timeA);
    const validB = Number.isFinite(timeB);

    if (validA && validB && timeB !== timeA) {
      return timeB - timeA;
    }
    if (validA !== validB) {
      return validB ? 1 : -1;
    }
    return b.id - a.id;
  });
}

export function hasPendingPredictions(employees: readonly EmployeeListItem[]): boolean {
  return employees.length > 0 && employees.some((employee) => employee.probability === null);
}

export function formatModelVersion(version: string | null): string {
  if (!version) {
    return "—";
  }
  const trimmed = version.trim();
  if (!trimmed) {
    return "—";
  }
  return trimmed.startsWith("v") ? trimmed : `v${trimmed}`;
}

const MODEL_VARIANT_LABELS: Readonly<Record<string, string>> = {
  sin_sensibles: "Sin variables sensibles",
  completo: "Todas las variables",
};

export function formatModelVariant(variant: string | null | undefined): string {
  if (!variant) {
    return "Modelo predictivo activo";
  }
  const trimmed = variant.trim();
  if (!trimmed) {
    return "Modelo predictivo activo";
  }
  return MODEL_VARIANT_LABELS[trimmed.toLowerCase()] ?? trimmed;
}

export function computeDashboardKpis(
  employees: readonly EmployeeListItem[],
  modelInfo: ModelInfoResponse | null,
): DashboardKpis {
  const totalEmployees = employees.length;
  let evaluatedEmployees = 0;
  let atRiskCount = 0;
  let lowRiskCount = 0;

  for (const employee of employees) {
    if (employee.probability === null || !Number.isFinite(employee.probability)) {
      continue;
    }
    evaluatedEmployees += 1;
    if (employee.at_risk === true) {
      atRiskCount += 1;
    } else if (employee.at_risk === false) {
      lowRiskCount += 1;
    } else if (modelInfo && Number.isFinite(modelInfo.threshold)) {
      if (employee.probability >= modelInfo.threshold) {
        atRiskCount += 1;
      } else {
        lowRiskCount += 1;
      }
    }
  }

  const atRiskRate = evaluatedEmployees > 0 ? atRiskCount / evaluatedEmployees : 0;

  return {
    totalEmployees,
    evaluatedEmployees,
    atRiskCount,
    lowRiskCount,
    atRiskRate,
    atRiskPercentage: atRiskRate * 100,
    threshold: modelInfo && Number.isFinite(modelInfo.threshold) ? modelInfo.threshold : null,
    modelVersion: modelInfo?.version ?? null,
  };
}

export function getProbabilityBinIndex(probability: number): number {
  const clamped = Math.max(0, Math.min(1, probability));
  const percent = Number((clamped * 100).toPrecision(12));
  const index = Math.floor(percent / HISTOGRAM_BIN_STEP);
  return Math.max(0, Math.min(HISTOGRAM_BIN_COUNT - 1, index));
}

export function buildProbabilityHistogram(
  employees: readonly EmployeeListItem[],
  threshold: number | null,
): ProbabilityBin[] {
  const thresholdIndex =
    threshold !== null && Number.isFinite(threshold)
      ? getProbabilityBinIndex(threshold)
      : -1;

  const bins: ProbabilityBin[] = Array.from({ length: HISTOGRAM_BIN_COUNT }, (_, idx) => {
    const start = idx * HISTOGRAM_BIN_STEP;
    const end = start + HISTOGRAM_BIN_STEP;
    return {
      start,
      end,
      label: `${start}–${end} %`,
      count: 0,
      atRiskCount: 0,
      lowRiskCount: 0,
      containsThreshold: idx === thresholdIndex,
    };
  });

  for (const employee of employees) {
    if (employee.probability === null || !Number.isFinite(employee.probability)) {
      continue;
    }

    const binIndex = getProbabilityBinIndex(employee.probability);
    const bin = bins[binIndex];
    bin.count += 1;

    const isAtRisk =
      employee.at_risk !== null
        ? employee.at_risk
        : threshold !== null && Number.isFinite(threshold)
          ? employee.probability >= threshold
          : false;

    if (isAtRisk) {
      bin.atRiskCount += 1;
    } else {
      bin.lowRiskCount += 1;
    }
  }

  return bins;
}

export function getThresholdBinLabel(bins: readonly ProbabilityBin[]): string | null {
  const match = bins.find((bin) => bin.containsThreshold);
  return match ? match.label : null;
}

export function buildDepartmentRiskSummary(
  employees: readonly EmployeeListItem[],
): DepartmentRiskStat[] {
  const grouped = new Map<string, { total: number; atRiskCount: number }>();

  for (const employee of employees) {
    if (employee.probability === null || !Number.isFinite(employee.probability)) {
      continue;
    }

    const department = employee.department.trim() || "Sin departamento";
    const entry = grouped.get(department) ?? { total: 0, atRiskCount: 0 };
    entry.total += 1;
    if (employee.at_risk === true) {
      entry.atRiskCount += 1;
    }
    grouped.set(department, entry);
  }

  const stats: DepartmentRiskStat[] = [];
  for (const [department, entry] of grouped.entries()) {
    const atRiskRate = entry.total > 0 ? entry.atRiskCount / entry.total : 0;
    stats.push({
      department,
      total: entry.total,
      atRiskCount: entry.atRiskCount,
      lowRiskCount: entry.total - entry.atRiskCount,
      atRiskRate,
      atRiskPercentage: atRiskRate * 100,
    });
  }

  return stats.sort((a, b) => {
    if (b.atRiskCount !== a.atRiskCount) {
      return b.atRiskCount - a.atRiskCount;
    }
    if (b.atRiskRate !== a.atRiskRate) {
      return b.atRiskRate - a.atRiskRate;
    }
    return a.department.localeCompare(b.department, "es");
  });
}

export function getTopRiskEmployees(
  employees: readonly EmployeeListItem[],
  limit = 10,
): EmployeeListItem[] {
  const safeLimit = Math.max(0, Math.floor(limit));
  if (safeLimit === 0) {
    return [];
  }

  return employees
    .filter(
      (employee): employee is EmployeeListItem & { probability: number } =>
        employee.probability !== null && Number.isFinite(employee.probability),
    )
    .sort((a, b) => {
      if (b.probability !== a.probability) {
        return b.probability - a.probability;
      }
      return a.employee_id - b.employee_id;
    })
    .slice(0, safeLimit);
}

export function buildHistogramAriaLabel(
  bins: readonly ProbabilityBin[],
  threshold: number | null,
  totalEvaluated: number,
): string {
  if (totalEvaluated === 0) {
    return "Gráfico de barras de distribución de probabilidades en tramos de 5 puntos porcentuales sin colaboradores evaluados.";
  }

  let peakBin: ProbabilityBin | null = null;
  for (const bin of bins) {
    if (!peakBin || bin.count > peakBin.count) {
      peakBin = bin;
    }
  }

  const parts = [
    `Gráfico de barras de distribución de probabilidades en tramos de 5 puntos porcentuales para ${totalEvaluated} colaboradores.`,
  ];

  if (peakBin && peakBin.count > 0) {
    parts.push(
      `Tramo con mayor concentración: ${peakBin.label} con ${peakBin.count} colaboradores.`,
    );
  }

  if (threshold !== null && Number.isFinite(threshold)) {
    parts.push(`Línea de referencia en el umbral de riesgo: ${formatPercent1(threshold)}.`);
  }

  return parts.join(" ");
}

export function buildDepartmentChartAriaLabel(
  departments: readonly DepartmentRiskStat[],
): string {
  if (departments.length === 0) {
    return "Gráfico de barras horizontales de colaboradores con riesgo elevado por departamento sin datos disponibles.";
  }

  const detail = departments
    .map(
      (item) =>
        `${item.department}: ${item.atRiskCount} de ${item.total} (${formatPercent1(item.atRiskRate)})`,
    )
    .join("; ");

  return `Gráfico de barras horizontales de colaboradores con riesgo elevado por departamento. ${detail}.`;
}
