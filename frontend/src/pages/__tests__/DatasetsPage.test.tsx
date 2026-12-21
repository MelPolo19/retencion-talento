import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../../api";
import { MAX_CSV_SIZE_BYTES, validateCsvFile } from "../../utils/csvValidation";
import { DatasetsPage } from "../DatasetsPage";

function renderDatasetsPage() {
  return render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <DatasetsPage />
    </MemoryRouter>,
  );
}

describe("validateCsvFile", () => {
  it("rechaza archivos sin extensión .csv", () => {
    const file = new File(["hola"], "empleados.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const result = validateCsvFile(file);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/\.csv/i);
  });

  it("rechaza archivos vacíos", () => {
    const file = new File([], "vacio.csv", { type: "text/csv" });
    const result = validateCsvFile(file);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/vacío/i);
  });

  it("rechaza archivos mayores a 5 MB", () => {
    const oversized = new File([new Uint8Array(MAX_CSV_SIZE_BYTES + 1)], "grande.csv", {
      type: "text/csv",
    });
    const result = validateCsvFile(oversized);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/5 MB/i);
  });

  it("acepta un archivo .csv válido dentro del límite de tamaño", () => {
    const validFile = new File(["EmployeeNumber\n101"], "empleados.csv", {
      type: "text/csv",
    });
    expect(validateCsvFile(validFile)).toEqual({ valid: true });
  });
});

describe("DatasetsPage", () => {
  beforeEach(() => {
    vi.spyOn(api, "listDatasets").mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("valida en cliente extensión y tamaño máximo de 5 MB sin llamar a la API", async () => {
    const uploadSpy = vi.spyOn(api, "uploadDataset");
    renderDatasetsPage();

    await waitFor(() => {
      expect(screen.getByText(/No hay cargas registradas todavía/i)).toBeInTheDocument();
    });

    const input = screen.getByLabelText(/Archivo CSV de colaboradores/i);

    // 1. Extensión no permitida (.txt)
    const badExtFile = new File(["contenido"], "empleados.txt", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [badExtFile] } });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Solo se permiten archivos con extensión .csv.",
    );
    expect(screen.getByRole("button", { name: "Subir archivo CSV" })).toBeDisabled();

    // 2. Tamaño superior a 5 MB
    const bigFile = new File([new Uint8Array(MAX_CSV_SIZE_BYTES + 10)], "grande.csv", {
      type: "text/csv",
    });
    fireEvent.change(input, { target: { files: [bigFile] } });

    expect(screen.getByRole("alert")).toHaveTextContent(/5 MB/i);
    expect(screen.getByRole("button", { name: "Subir archivo CSV" })).toBeDisabled();
    expect(uploadSpy).not.toHaveBeenCalled();
  });

  it("muestra la tabla de errores (máx. 20) cuando el backend responde 400", async () => {
    const user = userEvent.setup();
    const errors = Array.from({ length: 25 }, (_, i) => ({
      row: i + 2,
      column: "OverTime",
      message: `valor inválido en fila ${i + 2}`,
    }));

    vi.spyOn(api, "uploadDataset").mockRejectedValueOnce(
      new ApiError(400, "El archivo CSV contiene errores de validación.", errors),
    );

    renderDatasetsPage();
    await waitFor(() => {
      expect(screen.getByText(/No hay cargas registradas todavía/i)).toBeInTheDocument();
    });

    const input = screen.getByLabelText(/Archivo CSV de colaboradores/i);
    const validFile = new File(["EmployeeNumber,OverTime\n1,X"], "errores.csv", {
      type: "text/csv",
    });
    fireEvent.change(input, { target: { files: [validFile] } });

    await user.click(screen.getByRole("button", { name: "Subir archivo CSV" }));

    expect(
      await screen.findByText("El archivo CSV contiene errores de validación."),
    ).toBeInTheDocument();

    const rows = screen.getAllByRole("row");
    // 1 fila de encabezado + 20 filas de error máximo
    expect(rows).toHaveLength(21);
    expect(screen.getByText("valor inválido en fila 2")).toBeInTheDocument();
    expect(screen.queryByText("valor inválido en fila 22")).not.toBeInTheDocument();
  });

  it("muestra el resultado de la subida y permite ejecutar Calcular riesgo", async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api, "listDatasets");
    listSpy
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 7,
          filename: "nomina_nov.csv",
          rows: 120,
          created_at: "2026-11-20T10:00:00Z",
        },
      ]);

    vi.spyOn(api, "uploadDataset").mockResolvedValueOnce({
      id: 7,
      filename: "nomina_nov.csv",
      rows: 120,
      created_at: "2026-11-20T10:00:00Z",
      warnings: ["Se ignoraron columnas sensibles del archivo"],
    });

    vi.spyOn(api, "predictDataset").mockResolvedValueOnce({
      dataset_id: 7,
      employees: 120,
      at_risk: 31,
      model_version: "1",
      threshold: 0.19,
    });

    renderDatasetsPage();
    await waitFor(() => {
      expect(screen.getByText(/No hay cargas registradas todavía/i)).toBeInTheDocument();
    });

    const input = screen.getByLabelText(/Archivo CSV de colaboradores/i);
    const csvFile = new File(["EmployeeNumber\n101"], "nomina_nov.csv", {
      type: "text/csv",
    });
    fireEvent.change(input, { target: { files: [csvFile] } });

    await user.click(screen.getByRole("button", { name: "Subir archivo CSV" }));

    expect(
      await screen.findByText(/Archivo cargado correctamente: nomina_nov\.csv/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Se ignoraron columnas sensibles del archivo"),
    ).toBeInTheDocument();

    const employeesLink = await screen.findByRole("link", { name: "Ver empleados" });
    expect(employeesLink).toHaveAttribute("href", "/datasets/7/employees");

    const predictButton = await screen.findByRole("button", { name: "Calcular riesgo" });
    await user.click(predictButton);

    expect(await screen.findByText("31")).toBeInTheDocument();
    expect(screen.getByText("v1")).toBeInTheDocument();
    expect(screen.getByText(/0\.19/)).toBeInTheDocument();
    expect(api.predictDataset).toHaveBeenCalledWith(7);
  });

  it("acepta y valida archivos mediante arrastrar y soltar (drag & drop) y ofrece acciones rápidas tras subir", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasets")
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 9,
          filename: "equipo_q4.csv",
          rows: 45,
          created_at: "2026-12-01T10:00:00Z",
        },
      ]);
    vi.spyOn(api, "uploadDataset").mockResolvedValueOnce({
      id: 9,
      filename: "equipo_q4.csv",
      rows: 45,
      created_at: "2026-12-01T10:00:00Z",
      warnings: [],
    });
    const predictSpy = vi.spyOn(api, "predictDataset").mockResolvedValueOnce({
      dataset_id: 9,
      employees: 45,
      at_risk: 10,
      model_version: "1",
      threshold: 0.19,
    });

    renderDatasetsPage();
    await waitFor(() => {
      expect(screen.getByText(/No hay cargas registradas todavía/i)).toBeInTheDocument();
    });

    const dropzone = screen.getByTestId("csv-dropzone");

    // Rechaza archivo inválido soltado
    const invalidFile = new File(["x"], "notas.pdf", { type: "application/pdf" });
    fireEvent.drop(dropzone, { dataTransfer: { files: [invalidFile] } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Solo se permiten archivos con extensión .csv.",
    );

    // Acepta CSV válido soltado
    const validFile = new File(["EmployeeNumber\n101"], "equipo_q4.csv", {
      type: "text/csv",
    });
    fireEvent.drop(dropzone, { dataTransfer: { files: [validFile] } });
    expect(screen.getByText("equipo_q4.csv")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Subir archivo CSV" }));

    expect(
      await screen.findByText(/Archivo cargado correctamente: equipo_q4\.csv/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Ver lista de empleados/i }),
    ).toHaveAttribute("href", "/datasets/9/employees");

    await user.click(screen.getByRole("button", { name: "Calcular riesgo ahora" }));
    await waitFor(() => expect(predictSpy).toHaveBeenCalledWith(9));
  });

  it("permite eliminar una carga tras confirmación inline y cancela sin llamar a la API", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasets").mockResolvedValueOnce([
      {
        id: 11,
        filename: "prueba_vieja.csv",
        rows: 15,
        created_at: "2026-11-10T09:00:00Z",
      },
      {
        id: 12,
        filename: "vigente.csv",
        rows: 50,
        created_at: "2026-12-01T10:00:00Z",
      },
    ]);
    const deleteSpy = vi.spyOn(api, "deleteDataset").mockResolvedValueOnce(undefined);

    renderDatasetsPage();
    await screen.findByText("prueba_vieja.csv");

    await user.click(
      screen.getByRole("button", { name: "Eliminar carga prueba_vieja.csv" }),
    );
    expect(screen.getByText(/¿Eliminar carga y sus planes\?/i)).toBeInTheDocument();

    // Cancelar no llama a la API
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(deleteSpy).not.toHaveBeenCalled();

    // Confirmar elimina la carga de la lista
    await user.click(
      screen.getByRole("button", { name: "Eliminar carga prueba_vieja.csv" }),
    );
    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() => expect(deleteSpy).toHaveBeenCalledWith(11));
    await waitFor(() => {
      expect(screen.queryByText("prueba_vieja.csv")).not.toBeInTheDocument();
    });
    expect(screen.getByText("vigente.csv")).toBeInTheDocument();
  });

  it("muestra estado Evaluada/Pendiente con conteo en riesgo y permite descargar la plantilla CSV sin columnas sensibles", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasets").mockResolvedValueOnce([
      {
        id: 20,
        filename: "evaluada.csv",
        rows: 50,
        created_at: "2026-12-02T10:00:00Z",
        predicted: true,
        at_risk_count: 14,
      },
      {
        id: 21,
        filename: "pendiente.csv",
        rows: 30,
        created_at: "2026-12-01T10:00:00Z",
        predicted: false,
        at_risk_count: null,
      },
    ]);

    const createObjectUrlMock = vi.fn().mockReturnValue("blob:template");
    const revokeObjectUrlMock = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: createObjectUrlMock,
      revokeObjectURL: revokeObjectUrlMock,
    });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    try {
      renderDatasetsPage();
      await screen.findByText("evaluada.csv");

      expect(screen.getByText("Evaluada")).toBeInTheDocument();
      expect(screen.getByText("14 en riesgo")).toBeInTheDocument();
      expect(screen.getByText("Pendiente")).toBeInTheDocument();

      await user.click(
        screen.getByRole("button", { name: "Descargar plantilla CSV" }),
      );
      expect(createObjectUrlMock).toHaveBeenCalledTimes(1);
      const blob = createObjectUrlMock.mock.calls[0][0] as Blob;
      const text = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.readAsText(blob);
      });
      expect(text).toContain("EmployeeNumber");
      expect(text).toContain("OverTime");
      expect(text).not.toContain("Age");
      expect(text).not.toContain("Gender");
      expect(text).not.toContain("MaritalStatus");
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectUrlMock).toHaveBeenCalledWith("blob:template");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("permite sincronizar empleados sobre una carga existente conservando historial (HU08)", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listDatasets")
      .mockResolvedValueOnce([
        {
          id: 9,
          filename: "base.csv",
          rows: 10,
          created_at: "2026-12-01T10:00:00Z",
          predicted: true,
          at_risk_count: 3,
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 9,
          filename: "base.csv",
          rows: 12,
          created_at: "2026-12-01T10:00:00Z",
          predicted: true,
          at_risk_count: 3,
        },
      ]);

    const syncSpy = vi.spyOn(api, "syncDataset").mockResolvedValueOnce({
      dataset_id: 9,
      filename: "base.csv",
      total_rows: 12,
      created: 2,
      updated: 4,
      unchanged_existing: 6,
      warnings: [],
    });

    renderDatasetsPage();
    await screen.findByText("base.csv");

    await user.click(
      screen.getByRole("button", { name: "Sincronizar carga base.csv" }),
    );
    expect(
      screen.getByText(/Sincronizar carga #9 \(base\.csv\)/i),
    ).toBeInTheDocument();

    const input = screen.getByLabelText(/Archivo CSV de colaboradores/i);
    const syncFile = new File(["EmployeeNumber\n1001"], "novedades.csv", {
      type: "text/csv",
    });
    fireEvent.change(input, { target: { files: [syncFile] } });

    await user.click(screen.getByRole("button", { name: "Sincronizar empleados" }));

    await waitFor(() => {
      expect(syncSpy).toHaveBeenCalledWith(9, syncFile);
    });
    expect(
      await screen.findByText(/Sincronización completada sobre base\.csv/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/12 filas/i)).toBeInTheDocument();
  });
});
