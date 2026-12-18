import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  api,
  ApiError,
  clearStoredToken,
  getStoredToken,
  setStoredToken,
  setUnauthorizedHandler,
} from "../index";

function createJsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("API client", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    clearStoredToken();
    sessionStorage.clear();
    localStorage.clear();
    setUnauthorizedHandler(null);
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("adjunta Authorization: Bearer cuando existe un token guardado y no usa localStorage", async () => {
    const fakeToken = "jwt-token-de-prueba-123";
    setStoredToken(fakeToken);

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(1);

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(
        [{ id: 7, filename: "empleados.csv", rows: 120, created_at: "2026-11-20T10:00:00Z" }],
        200,
      ),
    );

    const logSpy = vi.spyOn(console, "log");
    const errSpy = vi.spyOn(console, "error");
    const warnSpy = vi.spyOn(console, "warn");

    const datasets = await api.listDatasets();

    expect(datasets).toHaveLength(1);
    expect(datasets[0]?.id).toBe(7);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/\/datasets$/);
    const headers = new Headers(init?.headers);
    expect(headers.get("Authorization")).toBe(`Bearer ${fakeToken}`);

    // Nunca imprime tokens ni datos en consola
    expect(logSpy).not.toHaveBeenCalled();
    expect(errSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("ante 401 en un endpoint protegido limpia el token y ejecuta el manejador de cierre de sesión", async () => {
    setStoredToken("token-expirado");
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);

    fetchMock.mockResolvedValueOnce(
      createJsonResponse({ detail: "Token expirado o inválido." }, 401),
    );

    await expect(api.listDatasets()).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
      detail: "Token expirado o inválido.",
    });

    expect(getStoredToken()).toBeNull();
    expect(sessionStorage.length).toBe(0);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("ante 401 en login lanza ApiError sin disparar el cierre de sesión global", async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);

    fetchMock.mockResolvedValueOnce(
      createJsonResponse({ detail: "Credenciales incorrectas." }, 401),
    );

    await expect(
      api.login({ email: "rrhh@empresa.com", password: "incorrecta" }),
    ).rejects.toMatchObject({
      status: 401,
      detail: "Credenciales incorrectas.",
    });

    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("convierte un error 400 de carga de CSV con lista errors en un ApiError tipado", async () => {
    setStoredToken("token-valido");

    const backendPayload = {
      detail: "El archivo CSV contiene errores de validación.",
      errors: [
        { row: 5, column: "OverTime", message: "valor no permitido" },
        { row: 8, column: "MonthlyIncome", message: "debe ser un entero positivo" },
      ],
    };

    fetchMock.mockResolvedValueOnce(createJsonResponse(backendPayload, 400));

    const file = new File(["EmployeeNumber,OverTime\n1,TalVez"], "empleados.csv", {
      type: "text/csv",
    });

    let caughtError: unknown;
    try {
      await api.uploadDataset(file);
    } catch (error) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(ApiError);
    const apiError = caughtError as ApiError;
    expect(apiError.status).toBe(400);
    expect(apiError.detail).toBe("El archivo CSV contiene errores de validación.");
    expect(apiError.errors).toEqual(backendPayload.errors);
  });

  it("convierte un rechazo de red de fetch en ApiError con status 0", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(api.listDatasets()).rejects.toMatchObject({
      name: "ApiError",
      status: 0,
    });
  });

  it("convierte un error 429 con detail en ApiError conservando el detail", async () => {
    fetchMock.mockResolvedValueOnce(
      createJsonResponse(
        { detail: "Cuenta bloqueada temporalmente. Intenta en 15 minuto(s)." },
        429,
      ),
    );

    await expect(
      api.login({ email: "rrhh@empresa.com", password: "incorrecta" }),
    ).rejects.toMatchObject({
      name: "ApiError",
      status: 429,
      detail: "Cuenta bloqueada temporalmente. Intenta en 15 minuto(s).",
    });
  });

  it("ante 422 con detail en lista devuelve mensaje genérico sin exponer los valores enviados", async () => {
    const sentValue = "dato-sensible-enviado-12345";
    fetchMock.mockResolvedValueOnce(
      createJsonResponse(
        {
          detail: [
            {
              type: "value_error",
              loc: ["body", "email"],
              msg: `value is not a valid email: ${sentValue}`,
              input: sentValue,
            },
          ],
        },
        422,
      ),
    );

    let caughtError: unknown;
    try {
      await api.login({ email: sentValue, password: "PasswordValida123" });
    } catch (error) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(ApiError);
    const apiError = caughtError as ApiError;
    expect(apiError.status).toBe(422);
    expect(apiError.detail).toBe("Los datos enviados no cumplen el formato esperado.");
    expect(apiError.detail).not.toContain(sentValue);
    expect(apiError.message).not.toContain(sentValue);
  });

  it("resuelve VITE_API_URL relativa contra window.location.origin sin lanzar TypeError", async () => {
    vi.stubEnv("VITE_API_URL", "/api/v1");
    fetchMock.mockResolvedValueOnce(createJsonResponse([], 200));

    await api.listDatasets();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe(`${window.location.origin}/api/v1/datasets`);
  });

  it("relanza AbortError tal cual sin convertirlo en ApiError", async () => {
    const abortError = new DOMException("The operation was aborted.", "AbortError");
    fetchMock.mockRejectedValueOnce(abortError);

    let caughtError: unknown;
    try {
      await api.listDatasets();
    } catch (error) {
      caughtError = error;
    }

    expect(caughtError).toBe(abortError);
    expect(caughtError).not.toBeInstanceOf(ApiError);
  });

  it("soporta respuestas 204 sin cuerpo en api.changePassword sin fallar al leer JSON", async () => {
    setStoredToken("token-valido-204");
    const controller = new AbortController();

    const empty204 = new Response(null, {
      status: 204,
      headers: { "Content-Type": "application/json" },
    });
    const jsonSpy = vi.spyOn(empty204, "json");
    fetchMock.mockResolvedValueOnce(empty204);

    const result = await api.changePassword(
      {
        current_password: "ActualPassword123",
        new_password: "NuevaPassword123",
      },
      { signal: controller.signal },
    );

    expect(result).toBeUndefined();
    expect(jsonSpy).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/\/auth\/me\/password$/);
    expect(init?.method).toBe("PATCH");
    expect(init?.signal).toBe(controller.signal);
    const headers = new Headers(init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer token-valido-204");
    expect(JSON.parse(String(init?.body))).toEqual({
      current_password: "ActualPassword123",
      new_password: "NuevaPassword123",
    });
  });

  it("descarga CSV autenticado con Bearer y extrae el nombre de archivo de Content-Disposition", async () => {
    setStoredToken("token-export-csv");
    const controller = new AbortController();

    fetchMock.mockResolvedValueOnce(
      new Response("\uFEFFemployee_id,departamento\r\n101,Ventas\r\n", {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="riesgo_dataset_7.csv"',
        },
      }),
    );

    const result = await api.exportRiskCsv(7, { signal: controller.signal });

    expect(result.filename).toBe("riesgo_dataset_7.csv");
    expect(result.blob).toBeInstanceOf(Blob);
    expect(result.blob.size).toBeGreaterThan(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/\/datasets\/7\/export\/risk\.csv$/);
    expect(init?.method).toBe("GET");
    expect(init?.signal).toBe(controller.signal);
    const headers = new Headers(init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer token-export-csv");
  });

  it("maneja 401 y 409 al descargar exportaciones CSV reutilizando el manejador global de sesión", async () => {
    setStoredToken("token-export-expirado");
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);

    fetchMock.mockResolvedValueOnce(
      createJsonResponse({ detail: "No autenticado" }, 401),
    );

    await expect(api.exportRiskCsv(7)).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
    });
    expect(getStoredToken()).toBeNull();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    setStoredToken("token-export-valido");
    fetchMock.mockResolvedValueOnce(
      createJsonResponse({ detail: "El dataset aún no tiene planes de retención." }, 409),
    );

    await expect(api.exportPlansCsv(7)).rejects.toMatchObject({
      name: "ApiError",
      status: 409,
    });
  });
});
