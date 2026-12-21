import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../../api";
import { EmployeeHistoryPage } from "../EmployeeHistoryPage";

function renderHistoryPage(initialEntry = "/historial") {
  return render(
    <MemoryRouter
      initialEntries={[initialEntry]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/historial" element={<EmployeeHistoryPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("EmployeeHistoryPage (HU23)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("carga automáticamente el historial cuando employee_id viene en la URL y muestra evaluaciones y planes", async () => {
    const spy = vi.spyOn(api, "getEmployeeHistory").mockResolvedValue({
      employee_id: 1052,
      latest_department: "Sales",
      latest_job_role: "Sales Executive",
      evaluations: [
        {
          prediction_id: 2,
          dataset_id: 8,
          dataset_filename: "noviembre.csv",
          department: "Sales",
          job_role: "Sales Executive",
          probability: 0.14,
          threshold: 0.19,
          at_risk: false,
          model_version: "2",
          evaluated_at: "2026-11-20T14:30:00Z",
        },
        {
          prediction_id: 1,
          dataset_id: 7,
          dataset_filename: "octubre.csv",
          department: "Sales",
          job_role: "Sales Representative",
          probability: 0.58,
          threshold: 0.19,
          at_risk: true,
          model_version: "1",
          evaluated_at: "2026-10-15T10:00:00Z",
        },
      ],
      plans: [
        {
          id: 33,
          dataset_id: 7,
          dataset_filename: "octubre.csv",
          status: "aplicado",
          comment: "Se ajustó horario en octubre.",
          prompt_version: "plan_retencion_v1",
          llm_model: "gemini-3.1-flash-lite",
          created_at: "2026-10-15T11:00:00Z",
          resumen: "Riesgo elevado en octubre por horas extra.",
          nivel_riesgo: "alto",
          acciones: [
            {
              factor: "OverTime",
              accion: "Reequilibrar carga semanal.",
              prioridad: "alta",
              plazo: "30 dias",
              justificacion: "Horas extra constantes.",
            },
          ],
          advertencias: ["Es una estimación estadística."],
        },
      ],
    });

    renderHistoryPage("/historial?employee_id=1052");

    expect(await screen.findByText("Colaborador EMP-1052")).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(
      1052,
      { date_from: undefined, date_to: undefined },
      expect.any(Object),
    );
    expect(screen.getByText("noviembre.csv")).toBeInTheDocument();
    expect(screen.getByText("octubre.csv")).toBeInTheDocument();
    expect(screen.getByText("Evaluaciones de riesgo (2)")).toBeInTheDocument();
    expect(screen.getByText("Planes de retención generados (1)")).toBeInTheDocument();
    expect(screen.getByText("Reequilibrar carga semanal.")).toBeInTheDocument();
    expect(screen.getByText("Se ajustó horario en octubre.")).toBeInTheDocument();
  });

  it("permite consultar un empleado y filtrar por período desde el formulario", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(api, "getEmployeeHistory").mockResolvedValue({
      employee_id: 1052,
      latest_department: "Sales",
      latest_job_role: "Sales Executive",
      evaluations: [],
      plans: [],
    });

    renderHistoryPage("/historial");

    expect(
      screen.getByText("Consulta el historial de un colaborador"),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText("Número de colaborador"), "EMP-1052");
    await user.type(screen.getByLabelText("Desde (UTC)"), "2026-10-01");
    await user.type(screen.getByLabelText("Hasta (UTC)"), "2026-10-31");
    await user.click(screen.getByRole("button", { name: "Consultar" }));

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith(
        1052,
        { date_from: "2026-10-01", date_to: "2026-10-31" },
        expect.any(Object),
      );
    });
  });

  it("muestra alerta en español cuando el colaborador no existe (404)", async () => {
    vi.spyOn(api, "getEmployeeHistory").mockRejectedValue(
      new ApiError(404, "Empleado no encontrado en ninguna carga."),
    );

    renderHistoryPage("/historial?employee_id=99999");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No se encontró al colaborador EMP-99999 en ninguna carga registrada.",
    );
  });
});
