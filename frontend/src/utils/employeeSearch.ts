import type { EmployeeListItem } from "../api";

export const EMPLOYEE_SEARCH_MAX_LENGTH = 100;

/**
 * Normaliza un texto para búsqueda insensible a mayúsculas, tildes y espacios
 * al inicio y al final.
 */
export function normalizeSearchText(value: string): string {
  return value
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * Evalúa si un colaborador coincide parcialmente con la consulta ya normalizada
 * por número de empleado ("622" o "EMP-622"), departamento o puesto.
 */
export function matchesEmployeeSearch(
  employee: EmployeeListItem,
  normalizedQuery: string,
): boolean {
  if (normalizedQuery.length === 0) {
    return true;
  }

  const employeeCode = `emp-${employee.employee_id}`;
  if (employeeCode.includes(normalizedQuery)) {
    return true;
  }

  if (normalizeSearchText(employee.department).includes(normalizedQuery)) {
    return true;
  }

  return normalizeSearchText(employee.job_role).includes(normalizedQuery);
}

/**
 * Filtra empleados en cliente respetando exactamente el orden recibido del servidor.
 */
export function filterEmployees(
  employees: readonly EmployeeListItem[],
  query: string,
): EmployeeListItem[] {
  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery.length === 0) {
    return [...employees];
  }

  return employees.filter((employee) =>
    matchesEmployeeSearch(employee, normalizedQuery),
  );
}
