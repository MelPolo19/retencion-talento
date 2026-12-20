import type { UserRole } from "../api";

export function formatRoleLabel(role: UserRole): string {
  return role === "admin" ? "Administrador" : "RR. HH.";
}

export function formatDateTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return new Intl.DateTimeFormat("es-ES", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function formatPercent(value: number): string {
  return `${Math.round(value * 100)} %`;
}

/**
 * Formatea una probabilidad [0, 1] con 1 decimal truncado para evitar que valores
 * ligeramente menores al umbral (ej. 0.1896) se redondeen al umbral (19.0 %).
 */
export function formatPercent1(value: number): string {
  const truncatedTenths = Math.trunc(Number((value * 1000).toPrecision(12))) / 10;
  return `${truncatedTenths.toFixed(1)} %`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function parsePositiveIntParam(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}
