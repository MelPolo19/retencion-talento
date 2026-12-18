import { describe, expect, it } from "vitest";
import type { EmployeeListItem } from "../../api";
import {
  filterEmployees,
  matchesEmployeeSearch,
  normalizeSearchText,
} from "../employeeSearch";

const SAMPLE_EMPLOYEES: EmployeeListItem[] = [
  {
    employee_id: 622,
    department: "Investigación y Desarrollo",
    job_role: "Técnico de Laboratorio",
    probability: 0.72,
    at_risk: true,
  },
  {
    employee_id: 1045,
    department: "Ventas",
    job_role: "Ejecutivo Comercial",
    probability: 0.34,
    at_risk: true,
  },
  {
    employee_id: 2088,
    department: "Recursos Humanos",
    job_role: "Especialista de Selección",
    probability: 0.09,
    at_risk: false,
  },
];

describe("utils/employeeSearch", () => {
  it("normaliza espacios extremos, mayúsculas y tildes", () => {
    expect(normalizeSearchText("  Investigación  ")).toBe("investigacion");
    expect(normalizeSearchText("TÉCNICO DE LABORATORIO")).toBe("tecnico de laboratorio");
    expect(normalizeSearchText("   EMP-622   ")).toBe("emp-622");
    expect(normalizeSearchText("   ")).toBe("");
  });

  it("filtra por número de empleado con o sin prefijo EMP- y recorta espacios", () => {
    expect(filterEmployees(SAMPLE_EMPLOYEES, "622").map((e) => e.employee_id)).toEqual([622]);
    expect(filterEmployees(SAMPLE_EMPLOYEES, "EMP-622").map((e) => e.employee_id)).toEqual([622]);
    expect(filterEmployees(SAMPLE_EMPLOYEES, "  emp-622  ").map((e) => e.employee_id)).toEqual([
      622,
    ]);
    expect(filterEmployees(SAMPLE_EMPLOYEES, "104").map((e) => e.employee_id)).toEqual([1045]);
  });

  it("filtra por departamento y puesto sin distinguir mayúsculas ni tildes", () => {
    expect(
      filterEmployees(SAMPLE_EMPLOYEES, "investigacion").map((e) => e.employee_id),
    ).toEqual([622]);
    expect(
      filterEmployees(SAMPLE_EMPLOYEES, "SELECCIÓN").map((e) => e.employee_id),
    ).toEqual([2088]);
    expect(
      filterEmployees(SAMPLE_EMPLOYEES, "seleccion").map((e) => e.employee_id),
    ).toEqual([2088]);
    expect(
      filterEmployees(SAMPLE_EMPLOYEES, "TECNICO").map((e) => e.employee_id),
    ).toEqual([622]);
  });

  it("conserva el orden del servidor y devuelve todos los registros si la consulta está vacía o solo tiene espacios", () => {
    const ordered: EmployeeListItem[] = [
      SAMPLE_EMPLOYEES[2],
      SAMPLE_EMPLOYEES[0],
      SAMPLE_EMPLOYEES[1],
    ];

    expect(filterEmployees(ordered, "").map((e) => e.employee_id)).toEqual([2088, 622, 1045]);
    expect(filterEmployees(ordered, "   ").map((e) => e.employee_id)).toEqual([2088, 622, 1045]);
    expect(filterEmployees(ordered, "e").map((e) => e.employee_id)).toEqual([2088, 622, 1045]);
  });

  it("devuelve arreglo vacío cuando no hay coincidencias", () => {
    expect(filterEmployees(SAMPLE_EMPLOYEES, "finanzas")).toEqual([]);
    expect(matchesEmployeeSearch(SAMPLE_EMPLOYEES[0], "no-existe")).toBe(false);
  });
});
