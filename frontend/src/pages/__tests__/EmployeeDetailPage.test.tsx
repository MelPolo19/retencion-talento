import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  api,
  ApiError,
  type EmployeeRiskDetailResponse,
  type RecommendationResponse,
} from "../../api";
import { EmployeeDetailPage } from "../EmployeeDetailPage";

vi.mock("recharts", async () => {
  const actual = await vi.importActual<typeof import("recharts")>("recharts");
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => (
      <div style={{ width: 500, height: 256 }}>
        {isValidElement(children)
          ? cloneElement(children as ReactElement<{ width?: number; height?: number }>, {
              width: 500,
              height: 256,
            })
          : children}
      </div>
    ),
  };
});

function renderEmployeeDetailPage(initialEntry = "/datasets/7/employees/1052") {
  return render(
    <MemoryRouter
      initialEntries={[initialEntry]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route
          path="/datasets/:datasetId/employees/:employeeId"
          element={<EmployeeDetailPage />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

const SAMPLE_RISK_DETAIL: EmployeeRiskDetailResponse = {
  employee_id: 1052,
  dataset_id: 7,
  probability: 0.41,
  threshold: 0.19,
  at_risk: true,
  model_version: "1",
  factors: [
    {
      factor: "Horas extra",
      variable: "OverTime",
      valor: "Yes",
      impacto: 0.1432,
      direccion: "aumenta el riesgo",
      actionable: true,
    },
    {
      factor: "Ingreso mensual",
      variable: "MonthlyIncome",
      valor: 2800,
      impacto: 0.081,
      direccion: "aumenta el riesgo",
      actionable: true,
    },
    {
      factor: "Años de experiencia",
      variable: "TotalWorkingYears",
      valor: 3,
      impacto: 0.06,
      direccion: "aumenta el riesgo",
      actionable: false,
    },
    {
      factor: "Satisfacción laboral",
      variable: "JobSatisfaction",
      valor: 2,
      impacto: 0.044,
      direccion: "aumenta el riesgo",
      actionable: true,
    },
    {
      factor: "Opciones de acciones",
      variable: "StockOptionLevel",
      valor: 2,
      impacto: -0.02,
      direccion: "reduce el riesgo",
      actionable: true,
    },
  ],
};

const SAMPLE_RECOMMENDATION: RecommendationResponse = {
  id: 33,
  employee_id: 1052,
  dataset_id: 7,
  status: "pendiente",
  comment: null,
  prompt_version: "plan_retencion_v1",
  llm_model: "gemini-3.1-flash-lite",
  created_at: "2026-11-20T12:00:00Z",
  resumen: "El colaborador presenta un riesgo elevado impulsado por horas extra.",
  nivel_riesgo: "alto",
  acciones: [
    {
      factor: "OverTime",
      accion: "Revisar la carga de trabajo y reducir las horas extra.",
      prioridad: "alta",
      plazo: "30 dias",
      justificacion: "Las horas extra son el principal factor de riesgo.",
    },
  ],
  advertencias: ["Es una estimación estadística; la decisión final es de RR. HH."],
};

describe("EmployeeDetailPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("muestra probabilidad, umbral, estado en riesgo y los 5 factores SHAP con diferenciación textual", async () => {
    vi.spyOn(api, "getEmployeeRisk").mockResolvedValueOnce(SAMPLE_RISK_DETAIL);
    vi.spyOn(api, "listRecommendations").mockResolvedValueOnce([]);

    renderEmployeeDetailPage();

    expect(await screen.findByText("41.0 %")).toBeInTheDocument();
    expect(screen.getByText(/19\.0 %/)).toBeInTheDocument();
    expect(screen.getAllByText("Riesgo elevado").length).toBeGreaterThanOrEqual(2);

    expect(screen.getAllByText("Horas extra").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Opciones de acciones").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Aumenta el riesgo").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Reduce el riesgo").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("+14.3 pts")).toBeInTheDocument();
    expect(screen.getByText("−2.0 pts")).toBeInTheDocument();
  });

  it.each([
    {
      status: 409,
      detail: "El empleado no supera el umbral de riesgo",
      expectedMessage:
        "No se puede generar un plan porque este empleado no está en riesgo (no supera el umbral configurado).",
    },
    {
      status: 422,
      detail: "Sin factores sobre los que se pueda actuar",
      expectedMessage:
        "No se puede generar un plan porque no hay factores accionables sobre los que RR. HH. pueda intervenir.",
    },
    {
      status: 502,
      detail: "No se pudo generar un plan válido",
      expectedMessage:
        "El generador de planes falló al producir una recomendación válida. Puedes reintentar la generación.",
    },
    {
      status: 503,
      detail: "Servicio de IA no disponible",
      expectedMessage:
        "El servicio de IA no está disponible en este momento. Intenta nuevamente más tarde.",
    },
  ])(
    "traduce el error HTTP $status al generar plan y mantiene habilitado el botón para reintentar",
    async ({ status, detail, expectedMessage }) => {
      const user = userEvent.setup();
      vi.spyOn(api, "getEmployeeRisk").mockResolvedValueOnce(SAMPLE_RISK_DETAIL);
      vi.spyOn(api, "listRecommendations").mockResolvedValueOnce([]);
      const createSpy = vi
        .spyOn(api, "createRecommendation")
        .mockRejectedValueOnce(new ApiError(status, detail))
        .mockResolvedValueOnce(SAMPLE_RECOMMENDATION);

      renderEmployeeDetailPage();

      const generateBtn = await screen.findByRole("button", { name: "Generar plan" });
      await user.click(generateBtn);

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(expectedMessage);
      expect(generateBtn).toBeEnabled();
      expect(generateBtn).toHaveTextContent("Generar plan");

      // Permite reintentar directamente tras el error
      await user.click(generateBtn);
      expect(createSpy).toHaveBeenCalledTimes(2);
      expect(
        await screen.findByText("Plan de retención generado correctamente."),
      ).toBeInTheDocument();
    },
  );

  it("deshabilita el botón Generar plan mientras está en curso y muestra el indicador de espera", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getEmployeeRisk").mockResolvedValueOnce(SAMPLE_RISK_DETAIL);
    vi.spyOn(api, "listRecommendations").mockResolvedValueOnce([]);

    let resolveCreate!: (value: RecommendationResponse) => void;
    const createSpy = vi.spyOn(api, "createRecommendation").mockImplementationOnce(
      () =>
        new Promise<RecommendationResponse>((resolve) => {
          resolveCreate = resolve;
        }),
    );

    renderEmployeeDetailPage();

    const generateBtn = await screen.findByRole("button", { name: "Generar plan" });
    await user.click(generateBtn);

    expect(generateBtn).toBeDisabled();
    expect(
      screen.getByText("Generando plan, puede tardar hasta un minuto"),
    ).toBeInTheDocument();

    // Un segundo intento mientras genera no dispara otra petición
    await user.click(generateBtn);
    expect(createSpy).toHaveBeenCalledTimes(1);

    resolveCreate(SAMPLE_RECOMMENDATION);

    expect(
      await screen.findByText("Plan de retención generado correctamente."),
    ).toBeInTheDocument();
    expect(screen.getByText(SAMPLE_RECOMMENDATION.resumen)).toBeInTheDocument();
    expect(
      screen.queryByText("Generando plan, puede tardar hasta un minuto"),
    ).not.toBeInTheDocument();
  });

  it("envía PATCH con comentario y estado (aplicado y descartado) y valida límite de 1000 caracteres antes de enviar", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getEmployeeRisk").mockResolvedValueOnce(SAMPLE_RISK_DETAIL);
    vi.spyOn(api, "listRecommendations").mockResolvedValueOnce([SAMPLE_RECOMMENDATION]);

    const patchSpy = vi
      .spyOn(api, "updateRecommendation")
      .mockResolvedValueOnce({
        ...SAMPLE_RECOMMENDATION,
        status: "aplicado",
        comment: "Se acordó reducir horas extra con gerencia.",
      })
      .mockResolvedValueOnce({
        ...SAMPLE_RECOMMENDATION,
        status: "descartado",
        comment: "Descartado por cambio de área.",
      });

    renderEmployeeDetailPage();

    const commentBox = await screen.findByLabelText(/Comentario opcional/i);

    // 1. Validación de >1000 caracteres antes de enviar
    fireEvent.change(commentBox, { target: { value: "a".repeat(1001) } });
    await user.click(screen.getByRole("button", { name: "Marcar como aplicado" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /no puede superar los 1000 caracteres/i,
    );
    expect(patchSpy).not.toHaveBeenCalled();

    // 2. PATCH válido como aplicado con comentario
    fireEvent.change(commentBox, {
      target: { value: "  Se acordó reducir horas extra con gerencia.  " },
    });
    await user.click(screen.getByRole("button", { name: "Marcar como aplicado" }));

    await waitFor(() => {
      expect(patchSpy).toHaveBeenNthCalledWith(
        1,
        33,
        {
          status: "aplicado",
          comment: "Se acordó reducir horas extra con gerencia.",
        },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
    expect(await screen.findByText("Plan marcado como aplicado.")).toBeInTheDocument();
    expect(screen.getByText("Aplicado")).toBeInTheDocument();

    // 3. PATCH válido como descartado
    fireEvent.change(commentBox, {
      target: { value: "Descartado por cambio de área." },
    });
    await user.click(screen.getByRole("button", { name: "Descartar" }));

    await waitFor(() => {
      expect(patchSpy).toHaveBeenNthCalledWith(
        2,
        33,
        {
          status: "descartado",
          comment: "Descartado por cambio de área.",
        },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
    expect(await screen.findByText("Plan marcado como descartado.")).toBeInTheDocument();
    expect(screen.getByText("Descartado")).toBeInTheDocument();
  });

  it("muestra <script> y <img onerror> del LLM como texto plano y nunca expone raw_response ni input_snapshot", async () => {
    const scriptPayload = '<script>alert("xss")</script>';
    const imgPayload = '<img src=x onerror="alert(1)">';

    const recommendationWithExtraInternalFields = {
      ...SAMPLE_RECOMMENDATION,
      resumen: `Resumen seguro: ${scriptPayload}`,
      acciones: [
        {
          factor: "OverTime",
          accion: `Acción sugerida: ${imgPayload}`,
          prioridad: "alta" as const,
          plazo: "30 dias" as const,
          justificacion: `Justificación: ${scriptPayload}`,
        },
      ],
      advertencias: [`Aviso: ${imgPayload}`],
      comment: `Nota: ${scriptPayload}`,
      raw_response: "CONTENIDO_INTERNO_RAW_RESPONSE_NO_MOSTRAR",
      input_snapshot: { secret_internal_snapshot: "NO_MOSTRAR_SNAPSHOT" },
    } as RecommendationResponse;

    vi.spyOn(api, "getEmployeeRisk").mockResolvedValueOnce(SAMPLE_RISK_DETAIL);
    vi.spyOn(api, "listRecommendations").mockResolvedValueOnce([
      recommendationWithExtraInternalFields,
    ]);

    const { container } = renderEmployeeDetailPage();

    expect(
      await screen.findByText(`Resumen seguro: ${scriptPayload}`),
    ).toBeInTheDocument();
    expect(screen.getByText(`Acción sugerida: ${imgPayload}`)).toBeInTheDocument();
    expect(screen.getByText(`Justificación: ${scriptPayload}`)).toBeInTheDocument();
    expect(screen.getByText(`Aviso: ${imgPayload}`)).toBeInTheDocument();
    expect(
      screen.getAllByText(`Nota: ${scriptPayload}`).length,
    ).toBeGreaterThanOrEqual(1);

    // Ningún nodo HTML inyectado
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();

    // Nunca renderiza raw_response ni input_snapshot
    expect(
      screen.queryByText(/CONTENIDO_INTERNO_RAW_RESPONSE_NO_MOSTRAR/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/NO_MOSTRAR_SNAPSHOT/i)).not.toBeInTheDocument();
  });

  it("aborta peticiones en vuelo al desmontar e ignora AbortError sin mostrar error", async () => {
    let riskSignal: AbortSignal | undefined;
    let recsSignal: AbortSignal | undefined;

    vi.spyOn(api, "getEmployeeRisk").mockImplementationOnce(
      (_empId, _dsId, options) =>
        new Promise((_resolve, reject) => {
          riskSignal = options?.signal;
          options?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    vi.spyOn(api, "listRecommendations").mockImplementationOnce(
      (_empId, _dsId, options) =>
        new Promise((_resolve, reject) => {
          recsSignal = options?.signal;
          options?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    const errSpy = vi.spyOn(console, "error");
    const { unmount } = renderEmployeeDetailPage();

    expect(riskSignal?.aborted).toBe(false);
    expect(recsSignal?.aborted).toBe(false);

    unmount();

    expect(riskSignal?.aborted).toBe(true);
    expect(recsSignal?.aborted).toBe(true);
    expect(errSpy).not.toHaveBeenCalled();
  });

  it("muestra la etiqueta en español del factor SHAP en las acciones del plan y usa el código técnico como respaldo si no existe", async () => {
    const recommendationWithMappedAndFallback: RecommendationResponse = {
      ...SAMPLE_RECOMMENDATION,
      acciones: [
        {
          factor: "OverTime",
          accion: "Revisar la carga de trabajo y reducir las horas extra.",
          prioridad: "alta",
          plazo: "30 dias",
          justificacion: "Las horas extra son el principal factor de riesgo.",
        },
        {
          factor: "YearsWithCurrManager",
          accion: "Programar reuniones periódicas de seguimiento con la jefatura.",
          prioridad: "media",
          plazo: "60 dias",
          justificacion: "Fortalece la alineación con el líder directo.",
        },
      ],
    };

    vi.spyOn(api, "getEmployeeRisk").mockResolvedValueOnce(SAMPLE_RISK_DETAIL);
    vi.spyOn(api, "listRecommendations").mockResolvedValueOnce([
      recommendationWithMappedAndFallback,
    ]);

    renderEmployeeDetailPage();

    const planArticle = await screen.findByRole("article", {
      name: "Plan de retención #33",
    });

    expect(within(planArticle).getByText("Horas extra")).toBeInTheDocument();
    expect(within(planArticle).queryByText("OverTime")).not.toBeInTheDocument();
    expect(within(planArticle).getByText("YearsWithCurrManager")).toBeInTheDocument();
  });

  it("resuelve el factor del plan en orden: SHAP del empleado, diccionario de accionables y código técnico", async () => {
    const riskWithCustomShapLabel: EmployeeRiskDetailResponse = {
      ...SAMPLE_RISK_DETAIL,
      factors: [
        {
          factor: "Horas extra (etiqueta SHAP)",
          variable: "OverTime",
          valor: "Yes",
          impacto: 0.1432,
          direccion: "aumenta el riesgo",
          actionable: true,
        },
      ],
    };

    const recommendationWithPriorityCases: RecommendationResponse = {
      ...SAMPLE_RECOMMENDATION,
      acciones: [
        {
          factor: "OverTime",
          accion: "Redistribuir turnos y limitar horas extra.",
          prioridad: "alta",
          plazo: "30 dias",
          justificacion: "Principal impulsor en SHAP.",
        },
        {
          factor: "WorkLifeBalance",
          accion: "Revisar flexibilidad horaria con la jefatura.",
          prioridad: "media",
          plazo: "60 dias",
          justificacion: "Variable accionable ausente en el top SHAP.",
        },
        {
          factor: "CustomUnknownCode",
          accion: "Dar seguimiento cualitativo en reunión uno a uno.",
          prioridad: "baja",
          plazo: "90 dias",
          justificacion: "Código técnico sin traducción registrada.",
        },
      ],
    };

    vi.spyOn(api, "getEmployeeRisk").mockResolvedValueOnce(riskWithCustomShapLabel);
    vi.spyOn(api, "listRecommendations").mockResolvedValueOnce([
      recommendationWithPriorityCases,
    ]);

    renderEmployeeDetailPage();

    const planArticle = await screen.findByRole("article", {
      name: "Plan de retención #33",
    });

    // 1) Etiqueta SHAP del empleado por encima del diccionario
    expect(within(planArticle).getByText("Horas extra (etiqueta SHAP)")).toBeInTheDocument();
    expect(within(planArticle).queryByText("OverTime")).not.toBeInTheDocument();
    // 2) Diccionario cuando la variable accionable no está en los factores SHAP
    expect(within(planArticle).getByText("Equilibrio vida-trabajo")).toBeInTheDocument();
    expect(within(planArticle).queryByText("WorkLifeBalance")).not.toBeInTheDocument();
    // 3) Código técnico como último respaldo
    expect(within(planArticle).getByText("CustomUnknownCode")).toBeInTheDocument();
  });

  it("traduce valores SHAP al español, permite copiar el plan e imprimir", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getEmployeeRisk").mockResolvedValueOnce(SAMPLE_RISK_DETAIL);
    vi.spyOn(api, "listRecommendations").mockResolvedValueOnce([SAMPLE_RECOMMENDATION]);

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});

    renderEmployeeDetailPage();

    const shapList = await screen.findByRole("list", {
      name: "Detalle textual de factores SHAP",
    });
    expect(within(shapList).getByText("Valor: Sí")).toBeInTheDocument();
    expect(within(shapList).getByText("Valor: 2 / 4 (Media)")).toBeInTheDocument();
    expect(within(shapList).getByText("Valor: Nivel 2")).toBeInTheDocument();
    expect(within(shapList).getByText("Valor: 3 años")).toBeInTheDocument();

    // Sin paréntesis sobrantes en el valor de corte
    expect(screen.getByText("Valor de corte: 0.19")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copiar plan" }));
    await waitFor(() => expect(writeTextMock).toHaveBeenCalledTimes(1));
    const copiedText = writeTextMock.mock.calls[0][0] as string;
    expect(copiedText).toContain("EMP-1052");
    expect(copiedText).toContain("Horas extra");
    expect(await screen.findByRole("button", { name: "Copiado" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Imprimir" }));
    expect(printSpy).toHaveBeenCalledTimes(1);
  });

  it("colapsa planes descartados por defecto, permite filtrarlos/expandirlos y eliminar un plan tras confirmación", async () => {
    const user = userEvent.setup();
    const discardedPlan: RecommendationResponse = {
      ...SAMPLE_RECOMMENDATION,
      id: 40,
      status: "descartado",
      comment: "Aumento ya programado en enero.",
      resumen: "Resumen del plan descartado.",
    };
    const activePlan: RecommendationResponse = {
      ...SAMPLE_RECOMMENDATION,
      id: 41,
      status: "pendiente",
      resumen: "Resumen del plan activo.",
    };

    vi.spyOn(api, "getEmployeeRisk").mockResolvedValueOnce(SAMPLE_RISK_DETAIL);
    vi.spyOn(api, "listRecommendations").mockResolvedValueOnce([activePlan, discardedPlan]);
    const deleteSpy = vi.spyOn(api, "deleteRecommendation").mockResolvedValueOnce(undefined);

    renderEmployeeDetailPage();

    expect(await screen.findByText("Resumen del plan activo.")).toBeInTheDocument();
    // El plan descartado aparece colapsado mostrando su motivo y ocultando sus acciones
    expect(
      screen.getByText("Motivo registrado: Aumento ya programado en enero."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Resumen del plan descartado.")).not.toBeInTheDocument();

    // Expandir plan descartado
    await user.click(screen.getByRole("button", { name: "Ver plan" }));
    expect(screen.getByText("Resumen del plan descartado.")).toBeInTheDocument();

    // Filtro por Activos oculta el descartado
    await user.click(screen.getByRole("button", { name: "Activos (1)" }));
    expect(screen.getByText("Resumen del plan activo.")).toBeInTheDocument();
    expect(screen.queryByText("Resumen del plan descartado.")).not.toBeInTheDocument();

    // Volver a Descartados y eliminarlo con confirmación inline
    await user.click(screen.getByRole("button", { name: "Descartados (1)" }));
    await user.click(screen.getByRole("button", { name: "Eliminar plan #40" }));
    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith(
        40,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
    expect(screen.queryByText("Resumen del plan descartado.")).not.toBeInTheDocument();
  });

  it("muestra departamento y puesto en el encabezado cuando los devuelve la API", async () => {
    vi.spyOn(api, "getEmployeeRisk").mockResolvedValueOnce({
      ...SAMPLE_RISK_DETAIL,
      department: "Sales",
      job_role: "Sales Executive",
    });
    vi.spyOn(api, "listRecommendations").mockResolvedValueOnce([]);

    renderEmployeeDetailPage();

    expect(
      await screen.findByText(/Sales · Sales Executive · Carga #7 · Modelo v1/),
    ).toBeInTheDocument();
  });
});
