import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, type EmployeeListItem } from "../../api";
import { EmployeesPage } from "../EmployeesPage";

function renderEmployeesPage(initialEntry = "/datasets/7/employees") {
  return render(
    <MemoryRouter
      initialEntries={[initialEntry]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/datasets/:datasetId/employees" element={<EmployeesPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function makeEmployees(count: number, withNullProbability = false): EmployeeListItem[] {
  return Array.from({ length: count }, (_, idx) => {
    const id = 1001 + idx;
    if (withNullProbability) {
      return {
        employee_id: id,
        job_role: `Puesto ${idx + 1}`,
        department: "Sales",
        probability: null,
        at_risk: null,
      };
    }
    const high = idx % 2 === 0;
    return {
      employee_id: id,
      job_role: `Puesto ${idx + 1}`,
      department: high ? "Sales" : "Research & Development",
      probability: high ? 0.45 : 0.08,
      at_risk: high,
    };
  });
}

describe("EmployeesPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("llama a la API con los parámetros correctos al cambiar filtros de riesgo y orden", async () => {
    const user = userEvent.setup();
    const listSpy = vi
      .spyOn(api, "listDatasetEmployees")
      .mockResolvedValue(makeEmployees(3));

    renderEmployeesPage("/datasets/7/employees");

    await screen.findByText("EMP-1001");

    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(listSpy).toHaveBeenNthCalledWith(
      1,
      7,
      { risk: undefined, sort: "-probability" },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    // Filtro: Riesgo elevado (?risk=alto&sort=-probability)
    await user.click(screen.getByRole("button", { name: "Riesgo elevado" }));
    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(2));
    expect(listSpy).toHaveBeenNthCalledWith(
      2,
      7,
      { risk: "alto", sort: "-probability" },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    // Filtro: Riesgo bajo (?risk=bajo&sort=-probability)
    await user.click(screen.getByRole("button", { name: "Riesgo bajo" }));
    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(3));
    expect(listSpy).toHaveBeenNthCalledWith(
      3,
      7,
      { risk: "bajo", sort: "-probability" },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    // Orden: Menor probabilidad primero (?risk=bajo&sort=probability)
    await user.selectOptions(screen.getByLabelText(/Ordenar/i), "probability");
    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(4));
    expect(listSpy).toHaveBeenNthCalledWith(
      4,
      7,
      { risk: "bajo", sort: "probability" },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    // Volver a Todos (?sort=probability, sin risk)
    await user.click(screen.getByRole("button", { name: "Todos" }));
    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(5));
    expect(listSpy).toHaveBeenNthCalledWith(
      5,
      7,
      { risk: undefined, sort: "probability" },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("muestra aviso con botón Calcular riesgo cuando probability es null y recarga la lista al terminar", async () => {
    const user = userEvent.setup();
    const listSpy = vi
      .spyOn(api, "listDatasetEmployees")
      .mockResolvedValueOnce(makeEmployees(2, true))
      .mockResolvedValueOnce([
        {
          employee_id: 1001,
          job_role: "Sales Executive",
          department: "Sales",
          probability: 0.41,
          at_risk: true,
        },
        {
          employee_id: 1002,
          job_role: "Research Scientist",
          department: "Research & Development",
          probability: 0.09,
          at_risk: false,
        },
      ]);

    const predictSpy = vi.spyOn(api, "predictDataset").mockResolvedValueOnce({
      dataset_id: 7,
      employees: 2,
      at_risk: 1,
      model_version: "1",
      threshold: 0.19,
    });

    renderEmployeesPage("/datasets/7/employees");

    expect(
      await screen.findByText(/El riesgo de renuncia aún no ha sido calculado/i),
    ).toBeInTheDocument();

    const calcButton = screen.getByRole("button", { name: "Calcular riesgo" });
    await user.click(calcButton);

    await waitFor(() => {
      expect(predictSpy).toHaveBeenCalledWith(
        7,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    await waitFor(() => {
      expect(listSpy).toHaveBeenCalledTimes(2);
    });

    expect(await screen.findByText("41.0 %")).toBeInTheDocument();
    expect(screen.getByText(/Umbral de riesgo del modelo:/i)).toHaveTextContent(
      "Umbral de riesgo del modelo: 19.0 %. Se marca Riesgo elevado cuando la probabilidad es igual o mayor al umbral.",
    );
    const table = screen.getByRole("table");
    expect(within(table).getByText("Riesgo elevado")).toBeInTheDocument();
    expect(within(table).getByText("Riesgo bajo")).toBeInTheDocument();
    expect(
      screen.queryByText(/El riesgo de renuncia aún no ha sido calculado/i),
    ).not.toBeInTheDocument();
  });

  it("pagina en el cliente de 25 filas por página", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasetEmployees").mockResolvedValueOnce(makeEmployees(60));

    renderEmployeesPage("/datasets/7/employees");

    await screen.findByText("EMP-1001");

    const table = screen.getByRole("table");
    // 1 encabezado + 25 filas en la página 1
    expect(within(table).getAllByRole("row")).toHaveLength(26);
    expect(screen.getByText("EMP-1025")).toBeInTheDocument();
    expect(screen.queryByText("EMP-1026")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Anterior" })).toBeDisabled();

    // Página 2: filas 26 a 50
    await user.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(within(table).getAllByRole("row")).toHaveLength(26);
    expect(screen.getByText("EMP-1026")).toBeInTheDocument();
    expect(screen.getByText("EMP-1050")).toBeInTheDocument();
    expect(screen.queryByText("EMP-1001")).not.toBeInTheDocument();

    // Página 3: últimas 10 filas (51 a 60)
    await user.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(within(table).getAllByRole("row")).toHaveLength(11);
    expect(screen.getByText("EMP-1051")).toBeInTheDocument();
    expect(screen.getByText("EMP-1060")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Siguiente" })).toBeDisabled();
  });

  it("muestra estado de error con reintento y recarga al reintentar", async () => {
    const user = userEvent.setup();
    const listSpy = vi
      .spyOn(api, "listDatasetEmployees")
      .mockRejectedValueOnce(new ApiError(500, "Error temporal del servidor."))
      .mockResolvedValueOnce(makeEmployees(1));

    renderEmployeesPage("/datasets/7/employees");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Error temporal del servidor.",
    );

    await user.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("EMP-1001")).toBeInTheDocument();
    expect(listSpy).toHaveBeenCalledTimes(2);
  });

  it("muestra 0.1904 y 0.1896 como porcentajes distintos en la tabla", async () => {
    vi.spyOn(api, "listDatasetEmployees").mockResolvedValueOnce([
      {
        employee_id: 3001,
        job_role: "Sales Executive",
        department: "Sales",
        probability: 0.1904,
        at_risk: true,
      },
      {
        employee_id: 3002,
        job_role: "Research Scientist",
        department: "Research & Development",
        probability: 0.1896,
        at_risk: false,
      },
    ]);

    renderEmployeesPage("/datasets/7/employees");

    const rowHigh = (await screen.findByText("EMP-3001")).closest("tr");
    const rowLow = screen.getByText("EMP-3002").closest("tr");
    expect(rowHigh).not.toBeNull();
    expect(rowLow).not.toBeNull();

    const pctHigh = within(rowHigh!).getByText(/%$/).textContent;
    const pctLow = within(rowLow!).getByText(/%$/).textContent;

    expect(pctHigh).toBe("19.0 %");
    expect(pctLow).toBe("18.9 %");
    expect(pctHigh).not.toBe(pctLow);
    expect(within(rowHigh!).getByText("Riesgo elevado")).toBeInTheDocument();
    expect(within(rowLow!).getByText("Riesgo bajo")).toBeInTheDocument();
  });

  it("renderiza payloads con <script> y <img onerror> como texto plano y cancela con AbortController al desmontar", async () => {
    const xssRole = '<script>window.__xss=1</script>';
    const xssDept = '<img src=x onerror="window.__xss=2">';

    let capturedSignal: AbortSignal | undefined;
    vi.spyOn(api, "listDatasetEmployees").mockImplementationOnce(
      async (_datasetId, _params, options) => {
        capturedSignal = options?.signal;
        return [
          {
            employee_id: 2040,
            job_role: xssRole,
            department: xssDept,
            probability: 0.52,
            at_risk: true,
          },
        ];
      },
    );

    const { container, unmount } = renderEmployeesPage("/datasets/7/employees");

    expect(await screen.findByText(xssRole)).toBeInTheDocument();
    expect(screen.getByText(xssDept)).toBeInTheDocument();
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();

    expect(capturedSignal?.aborted).toBe(false);
    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });

  it("exporta reporte de riesgo y planes en CSV creando y revocando el objeto Blob URL", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasetEmployees").mockResolvedValueOnce(makeEmployees(2));

    const riskBlob = new Blob(["\uFEFFemployee_id,departamento\r\n1001,Sales\r\n"], {
      type: "text/csv;charset=utf-8",
    });
    const plansBlob = new Blob(["\uFEFFemployee_id,estado\r\n1001,pendiente\r\n"], {
      type: "text/csv;charset=utf-8",
    });

    const riskSpy = vi.spyOn(api, "exportRiskCsv").mockResolvedValueOnce({
      blob: riskBlob,
      filename: "riesgo_dataset_7.csv",
    });
    const plansSpy = vi.spyOn(api, "exportPlansCsv").mockResolvedValueOnce({
      blob: plansBlob,
      filename: null,
    });

    const createObjectUrlMock = vi
      .fn<(obj: Blob | MediaSource) => string>()
      .mockReturnValueOnce("blob:risk-7")
      .mockReturnValueOnce("blob:plans-7");
    const revokeObjectUrlMock = vi.fn<(url: string) => void>();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: createObjectUrlMock,
      revokeObjectURL: revokeObjectUrlMock,
    });

    const clickedLinks: Array<{ href: string; download: string }> = [];
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        clickedLinks.push({ href: this.href, download: this.download });
      });

    try {
      renderEmployeesPage("/datasets/7/employees");
      await screen.findByText("EMP-1001");

      await user.click(
        screen.getByRole("button", { name: "Exportar reporte de riesgo (CSV)" }),
      );

      await waitFor(() => expect(riskSpy).toHaveBeenCalledTimes(1));
      expect(riskSpy).toHaveBeenCalledWith(
        7,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(createObjectUrlMock).toHaveBeenCalledWith(riskBlob);
      expect(revokeObjectUrlMock).toHaveBeenCalledWith("blob:risk-7");
      expect(clickedLinks[0]).toEqual({
        href: "blob:risk-7",
        download: "riesgo_dataset_7.csv",
      });

      await user.click(screen.getByRole("button", { name: "Exportar planes (CSV)" }));

      await waitFor(() => expect(plansSpy).toHaveBeenCalledTimes(1));
      expect(plansSpy).toHaveBeenCalledWith(
        7,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(createObjectUrlMock).toHaveBeenCalledWith(plansBlob);
      expect(revokeObjectUrlMock).toHaveBeenCalledWith("blob:plans-7");
      expect(clickedLinks[1]).toEqual({
        href: "blob:plans-7",
        download: "planes_dataset_7.csv",
      });
      expect(clickSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("muestra estado de carga (botón deshabilitado y texto Descargando…) mientras exporta", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasetEmployees").mockResolvedValueOnce(makeEmployees(1));

    let resolveExport!: (value: { blob: Blob; filename: string | null }) => void;
    const pendingPromise = new Promise<{ blob: Blob; filename: string | null }>((resolve) => {
      resolveExport = resolve;
    });
    vi.spyOn(api, "exportRiskCsv").mockReturnValueOnce(pendingPromise);

    const createObjectUrlMock = vi.fn().mockReturnValue("blob:pending-risk");
    const revokeObjectUrlMock = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: createObjectUrlMock,
      revokeObjectURL: revokeObjectUrlMock,
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    try {
      renderEmployeesPage("/datasets/7/employees");
      await screen.findByText("EMP-1001");

      const exportBtn = screen.getByRole("button", {
        name: "Exportar reporte de riesgo (CSV)",
      });
      await user.click(exportBtn);

      const downloadingBtn = await screen.findByRole("button", { name: "Descargando…" });
      expect(downloadingBtn).toBeDisabled();

      resolveExport({
        blob: new Blob(["ok"], { type: "text/csv" }),
        filename: "riesgo_dataset_7.csv",
      });

      await waitFor(() => {
        const restored = screen.getByRole("button", {
          name: "Exportar reporte de riesgo (CSV)",
        });
        expect(restored).toBeEnabled();
      });
      expect(revokeObjectUrlMock).toHaveBeenCalledWith("blob:pending-risk");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("muestra mensaje en español ante errores 409, 404 y 401 al exportar", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasetEmployees").mockResolvedValueOnce(makeEmployees(1));

    vi.spyOn(api, "exportPlansCsv")
      .mockRejectedValueOnce(new ApiError(409, "Sin planes"))
      .mockRejectedValueOnce(new ApiError(404, "Dataset no encontrado."))
      .mockRejectedValueOnce(new ApiError(401, "No autenticado"));

    renderEmployeesPage("/datasets/7/employees");
    await screen.findByText("EMP-1001");

    const plansBtn = screen.getByRole("button", { name: "Exportar planes (CSV)" });

    // 409 -> "Aún no hay datos para exportar"
    await user.click(plansBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Aún no hay datos para exportar",
    );

    // 404 -> mensaje claro en español
    await user.click(plansBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No se encontró la carga solicitada para exportar.",
    );

    // 401 -> mensaje de sesión expirada en español
    await user.click(plansBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Tu sesión expiró o no es válida. Inicia sesión nuevamente.",
    );
  });
});
