import { ApiError } from "./errors";
import { clearStoredToken, getStoredToken } from "./tokenStorage";
import type { CsvValidationError } from "./types";

const DEFAULT_API_URL = "http://127.0.0.1:8000/api/v1";

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_URL?.trim();
  const base = configured && configured.length > 0 ? configured : DEFAULT_API_URL;
  if (base === "/") {
    return "/";
  }
  return base.replace(/\/+$/, "");
}

type UnauthorizedHandler = () => void;

let unauthorizedHandler: UnauthorizedHandler | null = null;

/**
 * Registra el callback que cierra la sesión y redirige a /login ante respuestas 401.
 */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  skipAuth?: boolean;
  signal?: AbortSignal;
}

export interface BlobDownloadResult {
  blob: Blob;
  filename: string | null;
}

function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) {
    return null;
  }
  const match =
    /filename="([^"]+)"/i.exec(header) ?? /filename=([^;\s]+)/i.exec(header);
  if (!match?.[1]) {
    return null;
  }
  const basename = match[1].trim().split(/[\\/]/).pop() ?? "";
  return basename.length > 0 ? basename : null;
}

function defaultMessageForStatus(status: number): string {
  switch (status) {
    case 400:
      return "La solicitud contiene datos inválidos.";
    case 401:
      return "Tu sesión expiró o no es válida. Inicia sesión nuevamente.";
    case 403:
      return "No tienes permisos para realizar esta acción.";
    case 404:
      return "El recurso solicitado no fue encontrado.";
    case 409:
      return "La operación no puede completarse por un conflicto de estado.";
    case 413:
      return "El archivo excede el tamaño máximo permitido (5 MB).";
    case 422:
      return "Los datos enviados no cumplen el formato esperado.";
    case 429:
      return "Demasiados intentos. Intenta nuevamente más tarde.";
    case 502:
      return "No se pudo completar la operación con el servicio externo.";
    case 503:
      return "El servicio no está disponible temporalmente.";
    default:
      return "Ocurrió un error inesperado al comunicarse con el servidor.";
  }
}

function parseCsvErrors(rawErrors: unknown): CsvValidationError[] | undefined {
  if (!Array.isArray(rawErrors)) {
    return undefined;
  }

  const parsed: CsvValidationError[] = [];
  for (const item of rawErrors) {
    if (item && typeof item === "object") {
      const record = item as Record<string, unknown>;
      const row = typeof record.row === "number" ? record.row : Number(record.row);
      const column = typeof record.column === "string" ? record.column : String(record.column ?? "");
      const message = typeof record.message === "string" ? record.message : String(record.message ?? "");
      if (!Number.isNaN(row) && message.length > 0) {
        parsed.push({ row, column, message });
      }
    }
  }

  return parsed.length > 0 ? parsed : undefined;
}

function extractDetail(payload: unknown, status: number): string {
  if (payload && typeof payload === "object" && "detail" in payload) {
    const detail = (payload as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail.trim().length > 0) {
      return detail;
    }
    if (Array.isArray(detail) && detail.length > 0) {
      return defaultMessageForStatus(status);
    }
  }
  return defaultMessageForStatus(status);
}

function buildUrl(
  path: string,
  query?: Record<string, string | number | boolean | undefined | null>,
): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const base = getApiBaseUrl();

  let url: URL;
  if (base.startsWith("/")) {
    const origin =
      typeof window !== "undefined" && window.location?.origin
        ? window.location.origin
        : "http://localhost";
    const prefix = base === "/" ? "" : base;
    url = new URL(`${prefix}${normalizedPath}`, origin);
  } else {
    url = new URL(`${base}${normalizedPath}`);
  }

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }
  }

  return url.toString();
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const { method = "GET", body, query, skipAuth = false, signal } = options;

  const headers = new Headers();
  headers.set("Accept", "application/json");

  if (!skipAuth) {
    const token = getStoredToken();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
  }

  let fetchBody: BodyInit | undefined;
  if (body instanceof FormData) {
    fetchBody = body;
  } else if (body !== undefined) {
    headers.set("Content-Type", "application/json");
    fetchBody = JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      headers,
      body: fetchBody,
      signal,
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "name" in error &&
      (error as { name?: unknown }).name === "AbortError"
    ) {
      throw error;
    }
    throw new ApiError(
      0,
      "No se pudo conectar con el servidor. Verifica que el backend esté activo e inténtalo de nuevo.",
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  let payload: unknown = null;
  if (response.status !== 204 && contentType.includes("application/json")) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const detail = extractDetail(payload, response.status);
    const csvErrors =
      response.status === 400 && payload && typeof payload === "object" && "errors" in payload
        ? parseCsvErrors((payload as { errors?: unknown }).errors)
        : undefined;

    if (response.status === 401 && !skipAuth) {
      clearStoredToken();
      unauthorizedHandler?.();
    }

    throw new ApiError(response.status, detail, csvErrors);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return payload as T;
}

export async function apiDownloadBlob(
  path: string,
  options: Pick<ApiRequestOptions, "query" | "skipAuth" | "signal"> & {
    accept?: string;
  } = {},
): Promise<BlobDownloadResult> {
  const { query, skipAuth = false, signal, accept = "text/csv, application/json" } = options;

  const headers = new Headers();
  headers.set("Accept", accept);

  if (!skipAuth) {
    const token = getStoredToken();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
  }

  let response: Response;
  try {
    response = await fetch(buildUrl(path, query), {
      method: "GET",
      headers,
      signal,
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "name" in error &&
      (error as { name?: unknown }).name === "AbortError"
    ) {
      throw error;
    }
    throw new ApiError(
      0,
      "No se pudo conectar con el servidor. Verifica que el backend esté activo e inténtalo de nuevo.",
    );
  }

  if (!response.ok) {
    const contentType = response.headers.get("content-type") ?? "";
    let payload: unknown = null;
    if (contentType.includes("application/json")) {
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
    }

    const detail = extractDetail(payload, response.status);

    if (response.status === 401 && !skipAuth) {
      clearStoredToken();
      unauthorizedHandler?.();
    }

    throw new ApiError(response.status, detail);
  }

  const blob = await response.blob();
  const filename = parseContentDispositionFilename(
    response.headers.get("content-disposition"),
  );
  return { blob, filename };
}
