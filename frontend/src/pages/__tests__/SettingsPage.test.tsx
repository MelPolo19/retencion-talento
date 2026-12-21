import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, type SystemSettingsResponse } from "../../api";
import { SettingsPage } from "../SettingsPage";

const DEFAULT_SETTINGS: SystemSettingsResponse = {
  risk_threshold: 0.19,
  risk_threshold_default: 0.19,
  risk_threshold_is_custom: false,
  high_risk_threshold: 0.4,
  high_risk_threshold_default: 0.4,
  high_risk_threshold_is_custom: false,
  max_csv_rows: 5000,
  max_csv_rows_default: 5000,
  max_csv_rows_is_custom: false,
  updated_at: null,
  updated_by_name: null,
};

describe("SettingsPage (HU26)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("carga los parámetros por defecto y permite guardar cambios válidos", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getSettings").mockResolvedValue(DEFAULT_SETTINGS);
    const updateSpy = vi.spyOn(api, "updateSettings").mockResolvedValue({
      ...DEFAULT_SETTINGS,
      risk_threshold: 0.25,
      risk_threshold_is_custom: true,
      high_risk_threshold: 0.55,
      high_risk_threshold_is_custom: true,
      max_csv_rows: 2500,
      max_csv_rows_is_custom: true,
      updated_at: "2026-12-21T06:00:00Z",
      updated_by_name: "Mel Admin",
    });

    render(<SettingsPage />);

    const riskInput = await screen.findByLabelText(/Umbral de riesgo elevado/i);
    const highInput = screen.getByLabelText(/Umbral de riesgo alto/i);
    const rowsInput = screen.getByLabelText(/Límite máximo de filas/i);

    await user.clear(riskInput);
    await user.type(riskInput, "0.25");
    await user.clear(highInput);
    await user.type(highInput, "0.55");
    await user.clear(rowsInput);
    await user.type(rowsInput, "2500");

    await user.click(screen.getByRole("button", { name: /Guardar parámetros/i }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith({
        risk_threshold: 0.25,
        high_risk_threshold: 0.55,
        max_csv_rows: 2500,
      });
    });

    expect(await screen.findByRole("status")).toHaveTextContent(
      /Parámetros generales actualizados/i,
    );
    expect(screen.getByText(/Mel Admin/)).toBeInTheDocument();
  });

  it("valida en cliente que el umbral alto sea mayor que el umbral elevado sin llamar al API", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getSettings").mockResolvedValue(DEFAULT_SETTINGS);
    const updateSpy = vi.spyOn(api, "updateSettings");

    render(<SettingsPage />);

    const riskInput = await screen.findByLabelText(/Umbral de riesgo elevado/i);
    const highInput = screen.getByLabelText(/Umbral de riesgo alto/i);

    await user.clear(riskInput);
    await user.type(riskInput, "0.50");
    await user.clear(highInput);
    await user.type(highInput, "0.40");

    await user.click(screen.getByRole("button", { name: /Guardar parámetros/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /estrictamente mayor/i,
    );
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("permite restablecer valores por defecto tras confirmación y maneja errores 403", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getSettings").mockResolvedValue({
      ...DEFAULT_SETTINGS,
      risk_threshold: 0.3,
      risk_threshold_is_custom: true,
    });
    const resetSpy = vi.spyOn(api, "resetSettings").mockResolvedValue(DEFAULT_SETTINGS);

    render(<SettingsPage />);

    await screen.findByLabelText(/Umbral de riesgo elevado/i);

    await user.click(
      screen.getByRole("button", { name: /Restablecer por defecto/i }),
    );
    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() => {
      expect(resetSpy).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      /restablecidos a sus valores por defecto/i,
    );

    vi.spyOn(api, "updateSettings").mockRejectedValueOnce(
      new ApiError(403, "Solo admin"),
    );
    await user.click(screen.getByRole("button", { name: /Guardar parámetros/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Solo los administradores/i,
    );
  });
});
