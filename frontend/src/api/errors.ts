import type { CsvValidationError } from "./types";

/**
 * Error tipado devuelto por el cliente de la API.
 * En errores 400 de carga de CSV, incluye la lista de errores por fila y columna.
 */
export class ApiError extends Error {
  public readonly status: number;
  public readonly detail: string;
  public readonly errors?: CsvValidationError[];

  constructor(status: number, detail: string, errors?: CsvValidationError[]) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
    this.errors = errors;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}
