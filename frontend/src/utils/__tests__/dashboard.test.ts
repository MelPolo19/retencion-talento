import { describe, expect, it } from "vitest";
import type { DatasetListItem, EmployeeListItem, ModelInfoResponse } from "../../api";
import {
  buildDepartmentChartAriaLabel,
  buildDepartmentRiskSummary,
  buildHistogramAriaLabel,
  buildProbabilityHistogram,
  computeDashboardKpis,
  formatModelVersion,
  getProbabilityBinIndex,
  getThresholdBinLabel,
  getTopRiskEmployees,
  hasPendingPredictions,
  HISTOGRAM_BIN_COUNT,
  sortDatasetsByNewest,
} from "../dashboard";

function makeEmployee(
  id: number,
  probability: number | null,
  atRisk: boolean | null,
  department = "Sales",
  jobRole = "Sales Executive",
): EmployeeListItem {
  return {
    employee_id: id,
    job_role: jobRole,
    department,
    probability,
    at_risk: atRisk,
  };
}

const MODEL_INFO: ModelInfoResponse = {
  version: "1",
  threshold: 0.19,
  variant: "mlp_champion",
  trained_at: "2026-11-17T10:00:00Z",
};

describe("utils/dashboard", () => {
  describe("buildProbabilityHistogram y límites de tramos", () => {
    it("genera 20 tramos de 5 puntos porcentuales y ubica correctamente los límites exactos", () => {
      expect(getProbabilityBinIndex(0)).toBe(0);
      expect(getProbabilityBinIndex(0.0499)).toBe(0);
      expect(getProbabilityBinIndex(0.05)).toBe(1);
      expect(getProbabilityBinIndex(0.19)).toBe(3);
      expect(getProbabilityBinIndex(0.2)).toBe(4);
      // 0.3 / 0.05 en punto flotante es 5.999999999999999; debe caer en el tramo 30–35 % (índice 6)
      expect(getProbabilityBinIndex(0.3)).toBe(6);
      expect(getProbabilityBinIndex(0.9499)).toBe(18);
      expect(getProbabilityBinIndex(0.95)).toBe(19);
      expect(getProbabilityBinIndex(1)).toBe(19);
      // Valores fuera de [0, 1] se acotan a los extremos
      expect(getProbabilityBinIndex(-0.1)).toBe(0);
      expect(getProbabilityBinIndex(1.25)).toBe(19);

      const employees: EmployeeListItem[] = [
        makeEmployee(1, 0, false),
        makeEmployee(2, 0.0499, false),
        makeEmployee(3, 0.05, false),
        makeEmployee(4, 0.1896, false),
        makeEmployee(5, 0.19, true),
        makeEmployee(6, 0.3, true),
        makeEmployee(7, 0.95, true),
        makeEmployee(8, 1.0, true),
        makeEmployee(9, null, null),
      ];

      const bins = buildProbabilityHistogram(employees, 0.19);
      expect(bins).toHaveLength(HISTOGRAM_BIN_COUNT);
      expect(bins[0]).toMatchObject({
        start: 0,
        end: 5,
        label: "0–5 %",
        count: 2,
        lowRiskCount: 2,
        atRiskCount: 0,
        containsThreshold: false,
      });
      expect(bins[1]).toMatchObject({
        start: 5,
        end: 10,
        label: "5–10 %",
        count: 1,
        lowRiskCount: 1,
        atRiskCount: 0,
      });
      // Tramo 15–20 % contiene el umbral 0.19 y separa bajo (0.1896) y elevado (0.19)
      expect(bins[3]).toMatchObject({
        start: 15,
        end: 20,
        label: "15–20 %",
        count: 2,
        lowRiskCount: 1,
        atRiskCount: 1,
        containsThreshold: true,
      });
      expect(bins[6]).toMatchObject({
        start: 30,
        end: 35,
        label: "30–35 %",
        count: 1,
        atRiskCount: 1,
      });
      expect(bins[19]).toMatchObject({
        start: 95,
        end: 100,
        label: "95–100 %",
        count: 2,
        atRiskCount: 2,
      });
      expect(getThresholdBinLabel(bins)).toBe("15–20 %");
    });

    it("no marca ningún tramo de umbral cuando threshold es null", () => {
      const bins = buildProbabilityHistogram([makeEmployee(1, 0.25, true)], null);
      expect(bins.every((bin) => !bin.containsThreshold)).toBe(true);
      expect(getThresholdBinLabel(bins)).toBeNull();
    });
  });

  describe("buildDepartmentRiskSummary", () => {
    it("agrupa por departamento, calcula cantidad y porcentaje y ordena de mayor a menor riesgo", () => {
      const employees: EmployeeListItem[] = [
        makeEmployee(1, 0.45, true, "Sales"),
        makeEmployee(2, 0.35, true, "Sales"),
        makeEmployee(3, 0.12, false, "Sales"),
        makeEmployee(4, 0.28, true, "Research & Development"),
        makeEmployee(5, 0.08, false, "Research & Development"),
        makeEmployee(6, 0.07, false, "Research & Development"),
        makeEmployee(7, 0.06, false, "Research & Development"),
        makeEmployee(8, 0.05, false, "Human Resources"),
        makeEmployee(9, 0.04, false, "Human Resources"),
        // probability null se ignora
        makeEmployee(10, null, null, "Human Resources"),
      ];

      const summary = buildDepartmentRiskSummary(employees);
      expect(summary).toHaveLength(3);

      expect(summary[0]).toMatchObject({
        department: "Sales",
        total: 3,
        atRiskCount: 2,
        lowRiskCount: 1,
      });
      expect(summary[0].atRiskRate).toBeCloseTo(2 / 3, 6);
      expect(summary[0].atRiskPercentage).toBeCloseTo((2 / 3) * 100, 4);

      expect(summary[1]).toMatchObject({
        department: "Research & Development",
        total: 4,
        atRiskCount: 1,
        lowRiskCount: 3,
        atRiskRate: 0.25,
        atRiskPercentage: 25,
      });

      expect(summary[2]).toMatchObject({
        department: "Human Resources",
        total: 2,
        atRiskCount: 0,
        lowRiskCount: 2,
        atRiskRate: 0,
        atRiskPercentage: 0,
      });
    });

    it("devuelve arreglo vacío cuando no hay empleados evaluados y normaliza departamentos vacíos", () => {
      expect(buildDepartmentRiskSummary([])).toEqual([]);
      expect(buildDepartmentRiskSummary([makeEmployee(1, null, null, "Sales")])).toEqual([]);

      const blankDept = buildDepartmentRiskSummary([makeEmployee(1, 0.5, true, "   ")]);
      expect(blankDept).toEqual([
        {
          department: "Sin departamento",
          total: 1,
          atRiskCount: 1,
          lowRiskCount: 0,
          atRiskRate: 1,
          atRiskPercentage: 100,
        },
      ]);
    });
  });

  describe("computeDashboardKpis y división por cero", () => {
    it("calcula total, en riesgo, porcentaje, umbral y versión correctamente", () => {
      const employees: EmployeeListItem[] = [
        makeEmployee(1, 0.55, true),
        makeEmployee(2, 0.25, true),
        makeEmployee(3, 0.12, false),
        makeEmployee(4, 0.05, false),
      ];

      const kpis = computeDashboardKpis(employees, MODEL_INFO);
      expect(kpis).toEqual({
        totalEmployees: 4,
        evaluatedEmployees: 4,
        atRiskCount: 2,
        lowRiskCount: 2,
        atRiskRate: 0.5,
        atRiskPercentage: 50,
        threshold: 0.19,
        modelVersion: "1",
      });
    });

    it("evita división por cero con lista vacía o solo probabilidades null", () => {
      const emptyKpis = computeDashboardKpis([], MODEL_INFO);
      expect(emptyKpis.totalEmployees).toBe(0);
      expect(emptyKpis.evaluatedEmployees).toBe(0);
      expect(emptyKpis.atRiskCount).toBe(0);
      expect(emptyKpis.atRiskRate).toBe(0);
      expect(emptyKpis.atRiskPercentage).toBe(0);
      expect(Number.isNaN(emptyKpis.atRiskRate)).toBe(false);

      const nullOnly = [makeEmployee(1, null, null), makeEmployee(2, null, null)];
      const nullKpis = computeDashboardKpis(nullOnly, null);
      expect(nullKpis.totalEmployees).toBe(2);
      expect(nullKpis.evaluatedEmployees).toBe(0);
      expect(nullKpis.atRiskRate).toBe(0);
      expect(nullKpis.atRiskPercentage).toBe(0);
      expect(nullKpis.threshold).toBeNull();
      expect(nullKpis.modelVersion).toBeNull();
    });
  });

  describe("helpers complementarios", () => {
    it("ordena las cargas de la más reciente a la más antigua", () => {
      const datasets: DatasetListItem[] = [
        { id: 1, filename: "antiguo.csv", rows: 50, created_at: "2026-10-01T10:00:00Z" },
        { id: 3, filename: "reciente.csv", rows: 120, created_at: "2026-11-20T10:00:00Z" },
        { id: 2, filename: "intermedio.csv", rows: 80, created_at: "2026-11-05T10:00:00Z" },
      ];

      const sorted = sortDatasetsByNewest(datasets);
      expect(sorted.map((d) => d.id)).toEqual([3, 2, 1]);
    });

    it("detecta predicciones pendientes y devuelve los 10 de mayor riesgo ordenados", () => {
      expect(hasPendingPredictions([])).toBe(false);
      expect(hasPendingPredictions([makeEmployee(1, null, null)])).toBe(true);
      expect(hasPendingPredictions([makeEmployee(1, 0.2, true)])).toBe(false);

      const many = Array.from({ length: 15 }, (_, idx) =>
        makeEmployee(100 + idx, (idx + 1) * 0.05, (idx + 1) * 0.05 >= 0.19),
      );
      const top10 = getTopRiskEmployees(many, 10);
      expect(top10).toHaveLength(10);
      expect(top10[0].employee_id).toBe(114);
      expect(top10[9].employee_id).toBe(105);
    });

    it("formatea la versión del modelo y genera textos aria-label descriptivos", () => {
      expect(formatModelVersion("1")).toBe("v1");
      expect(formatModelVersion("v2")).toBe("v2");
      expect(formatModelVersion(null)).toBe("—");

      const employees = [
        makeEmployee(1, 0.42, true, "Sales"),
        makeEmployee(2, 0.12, false, "Sales"),
      ];
      const bins = buildProbabilityHistogram(employees, 0.19);
      const depts = buildDepartmentRiskSummary(employees);

      expect(buildHistogramAriaLabel(bins, 0.19, 2)).toContain("2 colaboradores");
      expect(buildHistogramAriaLabel(bins, 0.19, 2)).toContain("19.0 %");
      expect(buildDepartmentChartAriaLabel(depts)).toContain("Sales: 1 de 2 (50.0 %)");
    });
  });
});
