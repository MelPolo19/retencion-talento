import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  api,
  ApiError,
  type DatasetListItem,
  type EmployeeListItem,
  type ModelInfoResponse,
} from "../../api";
import { HomePage } from "../HomePage";

vi.mock("recharts", async () => {
  const actual = await vi.importActual<typeof import("recharts")>("recharts");
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => (
      <div style={{ width: 520, height: 288 }}>
        {isValidElement(children)
          ? cloneElement(children as ReactElement<{ width?: number; height?: number }>, {
              width: 520,
              height: 288,
            })
          : children}
      </div>
    ),
  };
});

function renderHomePage() {
  return render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <HomePage />
    </MemoryRouter>,
  );
}

const SAMPLE_DATASETS: DatasetListItem[] = [
  {
    id: 3,
    filename: "nomina_octubre.csv",
    rows: 80,
    created_at: "2026-10-15T09:00:00Z",
  },
  {
    id: 7,
    filename: "nomina_noviembre.csv",
    rows: 12,
    created_at: "2026-11-20T10:00:00Z",
  },
];

const SAMPLE_MODEL_INFO: ModelInfoResponse = {
  version: "1",
  threshold: 0.19,
  variant: "mlp_champion",
  trained_at: "2026-11-17T08:00:00Z",
};

const SAMPLE_EMPLOYEES: EmployeeListItem[] = [
  { employee_id: 1001, job_role: "Sales Executive", department: "Sales", probability: 0.62, at_risk: true },
  { employee_id: 1002, job_role: "Sales Representative", department: "Sales", probability: 0.54, at_risk: true },
  { employee_id: 1003, job_role: "Research Scientist", department: "Research & Development", probability: 0.41, at_risk: true },
  { employee_id: 1004, job_role: "Laboratory Technician", department: "Research & Development", probability: 0.35, at_risk: true },
  { employee_id: 1005, job_role: "Sales Executive", department: "Sales", probability: 0.24, at_risk: true },
  { employee_id: 1006, job_role: "Human Resources", department: "Human Resources", probability: 0.21, at_risk: true },
  { employee_id: 1007, job_role: "Research Scientist", department: "Research & Development", probability: 0.17, at_risk: false },
  { employee_id: 1008, job_role: "Manager", department: "Sales", probability: 0.14, at_risk: false },
  { employee_id: 1009, job_role: "Research Director", department: "Research & Development", probability: 0.11, at_risk: false },
  { employee_id: 1010, job_role: "Laboratory Technician", department: "Research & Development", probability: 0.09, at_risk: false },
  { employee_id: 1011, job_role: "Human Resources", department: "Human Resources", probability: 0.06, at_risk: false },
  { employee_id: 1012, job_role: "Manager", department: "Research & Development", probability: 0.04, at_risk: false },
];

describe("HomePage (Panel de riesgo)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("selecciona la carga más reciente, muestra las tarjetas con valores correctos, gráficos accesibles y tabla de los 10 de mayor riesgo", async () => {
    const listDatasetsSpy = vi
      .spyOn(api, "listDatasets")
      .mockResolvedValueOnce(SAMPLE_DATASETS);
    const listEmployeesSpy = vi
      .spyOn(api, "listDatasetEmployees")
      .mockResolvedValueOnce(SAMPLE_EMPLOYEES);
    const modelInfoSpy = vi
      .spyOn(api, "getModelInfo")
      .mockResolvedValueOnce(SAMPLE_MODEL_INFO);

    renderHomePage();

    // Espera a que carguen los indicadores
    const kpiRegion = await screen.findByLabelText("Indicadores principales");

    expect(listDatasetsSpy).toHaveBeenCalledWith(
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    // Selecciona por defecto el dataset más reciente (id 7, no id 3)
    expect(listEmployeesSpy).toHaveBeenCalledWith(
      7,
      { sort: "-probability" },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(modelInfoSpy).toHaveBeenCalledWith(
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    const datasetSelect = screen.getByLabelText("Carga analizada") as HTMLSelectElement;
    expect(datasetSelect.value).toBe("7");

    // Tarjetas de indicadores: total=12, en riesgo=6 (50.0 %), umbral=19.0 %, versión=v1
    expect(within(kpiRegion).getByText("Total de empleados")).toBeInTheDocument();
    expect(within(kpiRegion).getByText("12")).toBeInTheDocument();
    expect(within(kpiRegion).getByText("Empleados en riesgo")).toBeInTheDocument();
    expect(within(kpiRegion).getByText("6")).toBeInTheDocument();
    expect(within(kpiRegion).getByText("(50.0 %)")).toBeInTheDocument();
    expect(within(kpiRegion).getByText("Umbral del modelo")).toBeInTheDocument();
    expect(within(kpiRegion).getByText("19.0 %")).toBeInTheDocument();
    expect(within(kpiRegion).getByText("Versión del modelo")).toBeInTheDocument();
    expect(within(kpiRegion).getByText("v1")).toBeInTheDocument();

    // No aparece texto obsoleto de "Próxima etapa"
    expect(screen.queryByText(/Próxima etapa/i)).not.toBeInTheDocument();

    // Gráficos con aria-label con resumen textual
    const chartImages = screen.getAllByRole("img");
    expect(chartImages).toHaveLength(2);
    expect(chartImages[0].getAttribute("aria-label")).toContain("12 colaboradores");
    expect(chartImages[0].getAttribute("aria-label")).toContain("19.0 %");
    expect(chartImages[1].getAttribute("aria-label")).toContain("Sales: 3 de 4 (75.0 %)");

    // Resumen textual por departamento
    const deptSummary = screen.getByLabelText("Resumen por departamento");
    expect(within(deptSummary).getByText("75.0 %")).toBeInTheDocument();

    // Tabla "Mayor riesgo": solo los 10 primeros (1 encabezado + 10 filas)
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(11);
    expect(within(table).getByText("EMP-1001")).toBeInTheDocument();
    expect(within(table).getByText("EMP-1010")).toBeInTheDocument();
    expect(within(table).queryByText("EMP-1011")).not.toBeInTheDocument();
    expect(within(table).getAllByText("Riesgo elevado").length).toBe(6);
    expect(within(table).getAllByText("Riesgo bajo").length).toBe(4);

    // Enlace al detalle y enlace "Ver todos"
    const detailLinks = within(table).getAllByRole("link", { name: /Ver detalle/i });
    expect(detailLinks[0]).toHaveAttribute("href", "/datasets/7/employees/1001");

    const seeAllLink = screen.getByRole("link", { name: /Ver todos/i });
    expect(seeAllLink).toHaveAttribute("href", "/datasets/7/employees");
  });

  it("permite cambiar la carga en el selector y vuelve a consultar la API", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasets").mockResolvedValueOnce(SAMPLE_DATASETS);
    const listEmployeesSpy = vi
      .spyOn(api, "listDatasetEmployees")
      .mockResolvedValueOnce(SAMPLE_EMPLOYEES)
      .mockResolvedValueOnce([
        {
          employee_id: 2001,
          job_role: "Manager",
          department: "Sales",
          probability: 0.31,
          at_risk: true,
        },
      ]);
    vi.spyOn(api, "getModelInfo").mockResolvedValue(SAMPLE_MODEL_INFO);

    renderHomePage();
    await screen.findByText("EMP-1001");

    await user.selectOptions(screen.getByLabelText("Carga analizada"), "3");

    await waitFor(() => {
      expect(listEmployeesSpy).toHaveBeenLastCalledWith(
        3,
        { sort: "-probability" },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
    expect(await screen.findByText("EMP-2001")).toBeInTheDocument();
  });

  it("muestra aviso con enlace a /datasets cuando no existen cargas", async () => {
    vi.spyOn(api, "listDatasets").mockResolvedValueOnce([]);
    const listEmployeesSpy = vi.spyOn(api, "listDatasetEmployees");

    renderHomePage();

    expect(
      await screen.findByText(/No hay cargas de datos registradas todavía/i),
    ).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Ir a cargas CSV/i });
    expect(link).toHaveAttribute("href", "/datasets");
    expect(listEmployeesSpy).not.toHaveBeenCalled();
  });

  it("muestra aviso con enlace a /datasets cuando probability es null", async () => {
    vi.spyOn(api, "listDatasets").mockResolvedValueOnce([SAMPLE_DATASETS[1]]);
    vi.spyOn(api, "listDatasetEmployees").mockResolvedValueOnce([
      {
        employee_id: 3001,
        job_role: "Sales Executive",
        department: "Sales",
        probability: null,
        at_risk: null,
      },
      {
        employee_id: 3002,
        job_role: "Research Scientist",
        department: "Research & Development",
        probability: null,
        at_risk: null,
      },
    ]);
    vi.spyOn(api, "getModelInfo").mockResolvedValueOnce(SAMPLE_MODEL_INFO);

    renderHomePage();

    expect(
      await screen.findByText(/El riesgo de renuncia aún no ha sido calculado para esta carga/i),
    ).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Calcular riesgo en cargas CSV/i });
    expect(link).toHaveAttribute("href", "/datasets");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("muestra error con reintento y cancela peticiones con AbortController al desmontar", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasets")
      .mockRejectedValueOnce(new ApiError(500, "Error al consultar cargas."))
      .mockResolvedValueOnce([SAMPLE_DATASETS[1]]);

    let employeesSignal: AbortSignal | undefined;
    let modelSignal: AbortSignal | undefined;

    vi.spyOn(api, "listDatasetEmployees").mockImplementationOnce(
      (_id, _params, options) =>
        new Promise((_resolve, reject) => {
          employeesSignal = options?.signal;
          options?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    vi.spyOn(api, "getModelInfo").mockImplementationOnce(
      (options) =>
        new Promise((_resolve, reject) => {
          modelSignal = options?.signal;
          options?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    const { unmount } = renderHomePage();

    expect(await screen.findByRole("alert")).toHaveTextContent("Error al consultar cargas.");
    await user.click(screen.getByRole("button", { name: "Reintentar" }));

    await waitFor(() => {
      expect(employeesSignal).toBeDefined();
      expect(modelSignal).toBeDefined();
    });

    expect(employeesSignal?.aborted).toBe(false);
    expect(modelSignal?.aborted).toBe(false);

    unmount();

    expect(employeesSignal?.aborted).toBe(true);
    expect(modelSignal?.aborted).toBe(true);
  });

  it("renderiza texto de la API como texto plano sin inyectar HTML", async () => {
    const xssDept = '<script>window.__xss=1</script>';
    const xssRole = '<img src=x onerror="window.__xss=2">';

    vi.spyOn(api, "listDatasets").mockResolvedValueOnce([SAMPLE_DATASETS[1]]);
    vi.spyOn(api, "listDatasetEmployees").mockResolvedValueOnce([
      {
        employee_id: 4001,
        job_role: xssRole,
        department: xssDept,
        probability: 0.45,
        at_risk: true,
      },
    ]);
    vi.spyOn(api, "getModelInfo").mockResolvedValueOnce(SAMPLE_MODEL_INFO);

    const { container } = renderHomePage();

    expect(await screen.findByText(xssRole)).toBeInTheDocument();
    expect(screen.getAllByText(xssDept).length).toBeGreaterThanOrEqual(1);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  it("muestra etiqueta legible para sin_sensibles, enlaza departamentos filtrados y permite calcular riesgo directo", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasets").mockResolvedValueOnce([SAMPLE_DATASETS[1]]);
    vi.spyOn(api, "listDatasetEmployees")
      .mockResolvedValueOnce([
        {
          employee_id: 3001,
          job_role: "Sales Executive",
          department: "Sales",
          probability: null,
          at_risk: null,
        },
      ])
      .mockResolvedValueOnce(SAMPLE_EMPLOYEES);
    vi.spyOn(api, "getModelInfo").mockResolvedValue({
      ...SAMPLE_MODEL_INFO,
      variant: "sin_sensibles",
    });
    const predictSpy = vi.spyOn(api, "predictDataset").mockResolvedValueOnce({
      dataset_id: 7,
      employees: 12,
      at_risk: 6,
      model_version: "1",
      threshold: 0.19,
    });

    renderHomePage();

    const calcBtn = await screen.findByRole("button", { name: "Calcular riesgo ahora" });
    await user.click(calcBtn);

    await waitFor(() => {
      expect(predictSpy).toHaveBeenCalledWith(
        7,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    expect(await screen.findByText("Sin variables sensibles")).toBeInTheDocument();

    const deptSummary = screen.getByLabelText("Resumen por departamento");
    const salesLink = within(deptSummary).getByRole("link", { name: /Sales/i });
    expect(salesLink).toHaveAttribute(
      "href",
      "/datasets/7/employees?risk=alto&dept=Sales",
    );
  });
});
