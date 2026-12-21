import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../../api";
import { AuditLogsPage } from "../AuditLogsPage";

describe("AuditLogsPage (HU27)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("muestra los eventos de auditoría con etiquetas legibles y aviso de inmutabilidad", async () => {
    vi.spyOn(api, "listAuditLogs").mockResolvedValue({
      total: 2,
      items: [
        {
          id: 10,
          user_id: 1,
          user_name: "Mel Admin",
          user_email: "admin@empresa.com",
          user_role: "admin",
          action: "datasets.uploaded",
          resource: "dataset:7",
          outcome: "ok",
          detail: "Archivo: empleados.csv (120 filas)",
          created_at: "2026-12-20T15:30:00Z",
        },
        {
          id: 9,
          user_id: null,
          user_name: null,
          user_email: null,
          user_role: null,
          action: "auth.login_failed",
          resource: null,
          outcome: "denied",
          detail: "Credenciales incorrectas",
          created_at: "2026-12-20T15:20:00Z",
        },
      ],
    });

    render(<AuditLogsPage />);

    expect(await screen.findByText("Mel Admin")).toBeInTheDocument();
    expect(screen.getByText("Registro inmutable:")).toBeInTheDocument();
    expect(screen.getByText("dataset:7")).toBeInTheDocument();
    expect(screen.getByText("Archivo: empleados.csv (120 filas)")).toBeInTheDocument();
    expect(screen.getByText("No identificado")).toBeInTheDocument();
    expect(screen.getByText("2 eventos")).toBeInTheDocument();
  });

  it("filtra por acción y resultado enviando los parámetros al backend", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "listAuditLogs").mockResolvedValue({
      total: 0,
      items: [],
    });

    render(<AuditLogsPage />);

    await screen.findByText("Aún no hay eventos registrados");

    await user.selectOptions(
      screen.getByLabelText("Acción o módulo"),
      "auth.login_failed",
    );
    await user.selectOptions(screen.getByLabelText("Resultado"), "denied");

    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          action: "auth.login_failed",
          outcome: "denied",
          limit: 25,
          offset: 0,
        }),
        expect.any(Object),
      );
    });

    expect(
      await screen.findByText("No hay eventos que coincidan con los filtros"),
    ).toBeInTheDocument();
  });

  it("muestra alerta de error cuando el API responde 403 o falla", async () => {
    vi.spyOn(api, "listAuditLogs").mockRejectedValue(
      new ApiError(403, "Acceso denegado"),
    );

    render(<AuditLogsPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Solo los administradores pueden consultar el registro de auditoría.",
    );
  });
});
