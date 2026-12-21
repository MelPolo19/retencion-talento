import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, type EmployeeListItem } from "../../api";
import { EmployeeDetailPage } from "../EmployeeDetailPage";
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
    expect(screen.getAllByText(xssDept).length).toBeGreaterThanOrEqual(1);
    expect(within(screen.getByRole("table")).getByText(xssDept)).toBeInTheDocument();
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

  it("muestra aviso auxiliar con role=status mientras descarga el reporte de riesgo CSV y lo oculta al finalizar", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasetEmployees").mockResolvedValueOnce(makeEmployees(1));

    let resolveRiskExport!: (value: { blob: Blob; filename: string | null }) => void;
    const pendingRisk = new Promise<{ blob: Blob; filename: string | null }>((resolve) => {
      resolveRiskExport = resolve;
    });
    vi.spyOn(api, "exportRiskCsv").mockReturnValueOnce(pendingRisk);

    let resolvePlansExport!: (value: { blob: Blob; filename: string | null }) => void;
    const pendingPlans = new Promise<{ blob: Blob; filename: string | null }>((resolve) => {
      resolvePlansExport = resolve;
    });
    vi.spyOn(api, "exportPlansCsv").mockReturnValueOnce(pendingPlans);

    const createObjectUrlMock = vi
      .fn()
      .mockReturnValueOnce("blob:risk-status")
      .mockReturnValueOnce("blob:plans-status");
    const revokeObjectUrlMock = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: createObjectUrlMock,
      revokeObjectURL: revokeObjectUrlMock,
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const expectedNotice =
      "Generando el reporte con los factores SHAP de cada empleado. Puede tardar hasta un minuto.";

    try {
      renderEmployeesPage("/datasets/7/employees");
      await screen.findByText("EMP-1001");

      expect(screen.queryByText(expectedNotice)).not.toBeInTheDocument();

      await user.click(
        screen.getByRole("button", { name: "Exportar reporte de riesgo (CSV)" }),
      );

      const statusEl = await screen.findByRole("status");
      expect(statusEl).toHaveTextContent(expectedNotice);
      expect(screen.getByRole("button", { name: "Descargando…" })).toBeDisabled();

      resolveRiskExport({
        blob: new Blob(["ok"], { type: "text/csv" }),
        filename: "riesgo_dataset_7.csv",
      });

      await waitFor(() => {
        expect(screen.queryByText(expectedNotice)).not.toBeInTheDocument();
      });

      // Al exportar planes CSV no debe aparecer el aviso de SHAP
      await user.click(screen.getByRole("button", { name: "Exportar planes (CSV)" }));
      expect(await screen.findByRole("button", { name: "Descargando…" })).toBeDisabled();
      expect(screen.queryByText(expectedNotice)).not.toBeInTheDocument();

      resolvePlansExport({
        blob: new Blob(["ok"], { type: "text/csv" }),
        filename: "planes_dataset_7.csv",
      });

      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: "Exportar planes (CSV)" }),
        ).toBeEnabled();
      });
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

  it("filtra en el cliente por número (622 y EMP-622), departamento y puesto sin distinguir mayúsculas ni tildes y actualiza contadores", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "listDatasetEmployees").mockResolvedValueOnce([
      {
        employee_id: 622,
        department: "Investigación y Desarrollo",
        job_role: "Técnico de Laboratorio",
        probability: 0.68,
        at_risk: true,
      },
      {
        employee_id: 1045,
        department: "Ventas",
        job_role: "Ejecutivo Comercial",
        probability: 0.41,
        at_risk: true,
      },
      {
        employee_id: 2088,
        department: "Recursos Humanos",
        job_role: "Especialista de Selección",
        probability: 0.08,
        at_risk: false,
      },
    ]);

    renderEmployeesPage("/datasets/7/employees");

    await screen.findByText("EMP-622");

    const searchInput = screen.getByLabelText("Buscar");
    expect(searchInput).toHaveAttribute("placeholder", "Número, departamento o puesto");
    expect(searchInput).toHaveAttribute("maxLength", "100");

    const totalCard = screen.getByText("Colaboradores en esta vista").parentElement!;
    const highCard = screen.getAllByText("Riesgo elevado")[0].parentElement!;
    const lowCard = screen.getAllByText("Riesgo bajo")[0].parentElement!;

    expect(totalCard).toHaveTextContent("3");
    expect(highCard).toHaveTextContent("2");
    expect(lowCard).toHaveTextContent("1");

    // Búsqueda por número con espacios alrededor ("  622  ")
    await user.type(searchInput, "  622  ");
    expect(screen.getByText("EMP-622")).toBeInTheDocument();
    expect(screen.queryByText("EMP-1045")).not.toBeInTheDocument();
    expect(screen.queryByText("EMP-2088")).not.toBeInTheDocument();
    expect(totalCard).toHaveTextContent("1");
    expect(highCard).toHaveTextContent("1");
    expect(lowCard).toHaveTextContent("0");

    // Búsqueda con prefijo EMP-622
    await user.clear(searchInput);
    await user.type(searchInput, "EMP-622");
    expect(screen.getByText("EMP-622")).toBeInTheDocument();
    expect(screen.queryByText("EMP-1045")).not.toBeInTheDocument();

    // Búsqueda por departamento sin tildes ni mayúsculas
    await user.clear(searchInput);
    await user.type(searchInput, "investigacion");
    expect(screen.getByText("EMP-622")).toBeInTheDocument();
    expect(screen.queryByText("EMP-1045")).not.toBeInTheDocument();
    expect(screen.queryByText("EMP-2088")).not.toBeInTheDocument();

    // Búsqueda por puesto sin tildes ni mayúsculas
    await user.clear(searchInput);
    await user.type(searchInput, "SELECCION");
    expect(screen.getByText("EMP-2088")).toBeInTheDocument();
    expect(screen.queryByText("EMP-622")).not.toBeInTheDocument();
    expect(totalCard).toHaveTextContent("1");
    expect(highCard).toHaveTextContent("0");
    expect(lowCard).toHaveTextContent("1");

    // La búsqueda es 100% en cliente, no vuelve a llamar a la API
    expect(listSpy).toHaveBeenCalledTimes(1);
  });

  it("combina la búsqueda de texto con el filtro de riesgo y respeta el orden del servidor", async () => {
    const user = userEvent.setup();
    const listSpy = vi
      .spyOn(api, "listDatasetEmployees")
      .mockResolvedValueOnce([
        {
          employee_id: 301,
          department: "Ventas",
          job_role: "Ejecutivo Senior",
          probability: 0.82,
          at_risk: true,
        },
        {
          employee_id: 302,
          department: "Finanzas",
          job_role: "Analista Contable",
          probability: 0.71,
          at_risk: true,
        },
        {
          employee_id: 303,
          department: "Ventas",
          job_role: "Ejecutivo Junior",
          probability: 0.48,
          at_risk: true,
        },
        {
          employee_id: 304,
          department: "Ventas",
          job_role: "Asistente Comercial",
          probability: 0.11,
          at_risk: false,
        },
      ])
      .mockResolvedValueOnce([
        {
          employee_id: 301,
          department: "Ventas",
          job_role: "Ejecutivo Senior",
          probability: 0.82,
          at_risk: true,
        },
        {
          employee_id: 302,
          department: "Finanzas",
          job_role: "Analista Contable",
          probability: 0.71,
          at_risk: true,
        },
        {
          employee_id: 303,
          department: "Ventas",
          job_role: "Ejecutivo Junior",
          probability: 0.48,
          at_risk: true,
        },
      ]);

    renderEmployeesPage("/datasets/7/employees");

    await screen.findByText("EMP-301");

    const searchInput = screen.getByLabelText("Buscar");
    await user.type(searchInput, "ventas");

    // 3 empleados de Ventas antes de filtrar por riesgo
    expect(screen.getByText("EMP-301")).toBeInTheDocument();
    expect(screen.getByText("EMP-303")).toBeInTheDocument();
    expect(screen.getByText("EMP-304")).toBeInTheDocument();
    expect(screen.queryByText("EMP-302")).not.toBeInTheDocument();

    // Combinar con filtro de riesgo elevado (el servidor devuelve solo riesgo alto en orden)
    await user.click(screen.getByRole("button", { name: "Riesgo elevado" }));
    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(2));

    expect(listSpy).toHaveBeenNthCalledWith(
      2,
      7,
      { risk: "alto", sort: "-probability" },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row");
    // 1 fila de encabezado + 2 coincidencias (EMP-301 y EMP-303) respetando el orden del servidor
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent("EMP-301");
    expect(rows[2]).toHaveTextContent("EMP-303");
    expect(screen.queryByText("EMP-302")).not.toBeInTheDocument();
    expect(screen.queryByText("EMP-304")).not.toBeInTheDocument();

    const totalCard = screen.getByText("Colaboradores en esta vista").parentElement!;
    expect(totalCard).toHaveTextContent("2");
  });

  it("reinicia a la página 1 cuando cambia el texto de búsqueda", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasetEmployees").mockResolvedValueOnce(makeEmployees(60));

    renderEmployeesPage("/datasets/7/employees");

    await screen.findByText("EMP-1001");

    // Avanzar a la página 2
    await user.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(screen.getByText("EMP-1026")).toBeInTheDocument();
    expect(screen.queryByText("EMP-1001")).not.toBeInTheDocument();

    // Buscar un texto que coincide con registros de varias páginas (30 en Sales)
    const searchInput = screen.getByLabelText("Buscar");
    await user.type(searchInput, "Sales");

    // Debe haber regresado a la página 1 mostrando EMP-1001
    expect(screen.getByText("EMP-1001")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Anterior" })).toBeDisabled();
    expect(screen.getByText(/Página/)).toHaveTextContent("Página 1 de 2");
  });

  it("muestra estado sin coincidencias distinto al de carga vacía y permite limpiar la búsqueda", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasetEmployees")
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(makeEmployees(2));

    const { unmount } = renderEmployeesPage("/datasets/7/employees");

    expect(
      await screen.findByText("Esta carga no contiene registros de colaboradores."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No se encontraron empleados que coincidan con la búsqueda"),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Limpiar búsqueda" })).not.toBeInTheDocument();

    unmount();

    renderEmployeesPage("/datasets/7/employees");
    await screen.findByText("EMP-1001");

    const searchInput = screen.getByLabelText("Buscar");
    await user.type(searchInput, "puesto-inexistente");

    expect(
      screen.getByText("No se encontraron empleados que coincidan con la búsqueda"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Esta carga no contiene registros de colaboradores."),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    const totalCard = screen.getByText("Colaboradores en esta vista").parentElement!;
    expect(totalCard).toHaveTextContent("0");

    await user.click(screen.getByRole("button", { name: "Limpiar búsqueda" }));

    expect(searchInput).toHaveValue("");
    expect(screen.getByText("EMP-1001")).toBeInTheDocument();
    expect(screen.getByText("EMP-1002")).toBeInTheDocument();
    expect(totalCard).toHaveTextContent("2");
  });

  it("trata el texto de búsqueda con <script> como texto plano y limita a 100 caracteres", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasetEmployees").mockResolvedValueOnce(makeEmployees(2));

    const { container } = renderEmployeesPage("/datasets/7/employees");
    await screen.findByText("EMP-1001");

    const xssQuery = "<script>window.__searchXss=1</script>";
    const searchInput = screen.getByLabelText("Buscar");
    await user.type(searchInput, xssQuery);

    expect(searchInput).toHaveValue(xssQuery);
    expect(
      screen.getByText("No se encontraron empleados que coincidan con la búsqueda"),
    ).toBeInTheDocument();
    expect(screen.getByText(/No hay resultados para/)).toHaveTextContent(xssQuery);
    expect(container.querySelector("script")).toBeNull();

    // Límite de 100 caracteres (maxLength)
    await user.clear(searchInput);
    await user.type(searchInput, "a".repeat(120));
    expect((searchInput as HTMLInputElement).value).toHaveLength(100);
  });

  it("filtra por departamento, limpia búsqueda con el botón inline y deshabilita exportar riesgo si está pendiente", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasetEmployees")
      .mockResolvedValueOnce([
        {
          employee_id: 501,
          department: "Sales",
          job_role: "Sales Executive",
          probability: 0.55,
          at_risk: true,
        },
        {
          employee_id: 502,
          department: "Human Resources",
          job_role: "HR Specialist",
          probability: 0.42,
          at_risk: true,
        },
      ])
      .mockResolvedValueOnce(makeEmployees(2, true));

    const { unmount } = renderEmployeesPage("/datasets/7/employees");
    await screen.findByText("EMP-501");

    const deptSelect = screen.getByLabelText("Departamento");
    await user.selectOptions(deptSelect, "Human Resources");

    expect(screen.getByText("EMP-502")).toBeInTheDocument();
    expect(screen.queryByText("EMP-501")).not.toBeInTheDocument();

    const searchInput = screen.getByLabelText("Buscar");
    await user.type(searchInput, "502");
    const clearInlineBtn = screen.getByRole("button", { name: "Borrar texto de búsqueda" });
    await user.click(clearInlineBtn);
    expect(searchInput).toHaveValue("");
    expect(screen.getByText("EMP-502")).toBeInTheDocument();

    unmount();

    // Con probabilidad pendiente, el botón de exportar riesgo está deshabilitado
    renderEmployeesPage("/datasets/7/employees");
    await screen.findByText(/El riesgo de renuncia aún no ha sido calculado/i);
    expect(
      screen.getByRole("button", { name: "Exportar reporte de riesgo (CSV)" }),
    ).toBeDisabled();
  });

  it("conserva los filtros y la búsqueda en la URL al entrar al detalle y volver (HU22)", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasetEmployees").mockResolvedValue([
      {
        employee_id: 701,
        department: "Sales",
        job_role: "Sales Executive",
        probability: 0.65,
        at_risk: true,
      },
      {
        employee_id: 702,
        department: "Human Resources",
        job_role: "HR Manager",
        probability: 0.12,
        at_risk: false,
      },
    ]);
    vi.spyOn(api, "getEmployeeRisk").mockResolvedValueOnce({
      employee_id: 701,
      dataset_id: 7,
      probability: 0.65,
      threshold: 0.19,
      at_risk: true,
      model_version: "1",
      factors: [],
    });
    vi.spyOn(api, "listRecommendations").mockResolvedValueOnce([]);

    render(
      <MemoryRouter
        initialEntries={["/datasets/7/employees"]}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Routes>
          <Route path="/datasets/:datasetId/employees" element={<EmployeesPage />} />
          <Route
            path="/datasets/:datasetId/employees/:employeeId"
            element={<EmployeeDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByText("EMP-701");

    await user.selectOptions(screen.getByLabelText("Departamento"), "Sales");
    await user.type(screen.getByLabelText("Buscar"), "701");

    await user.click(screen.getByRole("link", { name: /Ver detalle/i }));
    await screen.findByText("Colaborador EMP-701");

    await user.click(screen.getByRole("link", { name: /Volver a la lista de empleados/i }));

    await screen.findByText("EMP-701");
    expect(screen.getByLabelText("Departamento")).toHaveValue("Sales");
    expect(screen.getByLabelText("Buscar")).toHaveValue("701");
    expect(screen.queryByText("EMP-702")).not.toBeInTheDocument();
  });

  it("muestra columna de confianza (HU14) y envía los filtros activos al exportar risk.csv (HU24)", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasetEmployees").mockResolvedValue([
      {
        employee_id: 202,
        job_role: "Sales Executive",
        department: "Sales",
        probability: 0.78,
        at_risk: true,
        risk_level: "alto",
        confidence: "alta",
      },
      {
        employee_id: 303,
        job_role: "Research Scientist",
        department: "R&D",
        probability: 0.22,
        at_risk: true,
        risk_level: "medio",
        confidence: "baja",
      },
    ]);

    const riskSpy = vi.spyOn(api, "exportRiskCsv").mockResolvedValueOnce({
      blob: new Blob(["employee_id\r\n202\r\n"], { type: "text/csv" }),
      filename: "riesgo_dataset_7.csv",
    });

    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn().mockReturnValue("blob:filtered"),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    try {
      renderEmployeesPage("/datasets/7/employees?risk=alto&dept=Sales&q=202");

      expect(await screen.findByText("EMP-202")).toBeInTheDocument();
      expect(screen.getByText("Alta")).toBeInTheDocument();
      expect(screen.getByText("Prioridad alta")).toBeInTheDocument();

      await user.click(
        screen.getByRole("button", { name: "Exportar reporte de riesgo (CSV)" }),
      );

      await waitFor(() => expect(riskSpy).toHaveBeenCalledTimes(1));
      expect(riskSpy).toHaveBeenCalledWith(
        7,
        expect.objectContaining({
          risk: "alto",
          dept: "Sales",
          q: "202",
          signal: expect.any(AbortSignal),
        }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
