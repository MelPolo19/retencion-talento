import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  api,
  isAbortError,
  isApiError,
  type EmployeeRiskDetailResponse,
  type RecommendationPriority,
  type RecommendationResponse,
  type RecommendationStatus,
  type RiskFactor,
} from "../api";
import { formatDateTime, formatPercent1 } from "../utils/format";

const MAX_SHAP_FACTORS = 5;
const MAX_COMMENT_LENGTH = 1000;
const SENSITIVE_VARIABLES = new Set(["age", "gender", "maritalstatus"]);

interface ShapChartDatum {
  factor: string;
  variable: string;
  valorTexto: string;
  impactoPuntos: number;
  aumenta: boolean;
  neutro: boolean;
  direccionTexto: string;
  actionable: boolean;
}

function parsePositiveIntParam(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function formatFactorValue(value: RiskFactor["valor"]): string {
  if (value === null) {
    return "Sin dato";
  }
  if (typeof value === "boolean") {
    return value ? "Sí" : "No";
  }
  return String(value);
}

function formatSignedPoints(points: number): string {
  if (points > 0) {
    return `+${points.toFixed(1)} pts`;
  }
  if (points < 0) {
    return `−${Math.abs(points).toFixed(1)} pts`;
  }
  return "0.0 pts";
}

function translateGenerateError(error: unknown): string {
  if (isApiError(error)) {
    switch (error.status) {
      case 409:
        return "No se puede generar un plan porque este empleado no está en riesgo (no supera el umbral configurado).";
      case 422:
        return "No se puede generar un plan porque no hay factores accionables sobre los que RR. HH. pueda intervenir.";
      case 502:
        return "El generador de planes falló al producir una recomendación válida. Puedes reintentar la generación.";
      case 503:
        return "El servicio de IA no está disponible en este momento. Intenta nuevamente más tarde.";
      default:
        return error.detail;
    }
  }
  return "No se pudo generar el plan de retención. Inténtalo nuevamente.";
}

function statusMeta(status: RecommendationStatus): { label: string; badgeClass: string } {
  switch (status) {
    case "aplicado":
      return {
        label: "Aplicado",
        badgeClass: "bg-risk-low-soft text-risk-low",
      };
    case "descartado":
      return {
        label: "Descartado",
        badgeClass: "bg-canvas text-muted border border-line",
      };
    case "pendiente":
    default:
      return {
        label: "Pendiente",
        badgeClass: "bg-risk-mid-soft text-risk-mid",
      };
  }
}

function priorityBadgeClass(priority: RecommendationPriority): string {
  switch (priority) {
    case "alta":
      return "bg-risk-high-soft text-risk-high";
    case "media":
      return "bg-risk-mid-soft text-risk-mid";
    case "baja":
    default:
      return "bg-risk-low-soft text-risk-low";
  }
}

interface RiskGaugeProps {
  probability: number;
  threshold: number;
  atRisk: boolean;
}

function RiskGauge({ probability, threshold, atRisk }: RiskGaugeProps) {
  const clampedProb = Math.max(0, Math.min(1, probability));
  const clampedThr = Math.max(0, Math.min(1, threshold));
  const arcLength = Math.PI * 90;
  const angle = Math.PI - Math.PI * clampedThr;
  const x1 = 100 + 74 * Math.cos(angle);
  const y1 = 100 - 74 * Math.sin(angle);
  const x2 = 100 + 90 * Math.cos(angle);
  const y2 = 100 - 90 * Math.sin(angle);
  const strokeColor = atRisk ? "#b4420f" : "#1f7a56";

  return (
    <svg
      viewBox="0 0 200 112"
      role="img"
      aria-label={`Probabilidad de renuncia ${formatPercent1(clampedProb)}; umbral ${formatPercent1(clampedThr)}`}
      className="h-auto w-44 shrink-0"
    >
      <path
        d="M10 100 A90 90 0 0 1 190 100"
        fill="none"
        stroke="#e3e9ec"
        strokeWidth="16"
      />
      <path
        d="M10 100 A90 90 0 0 1 190 100"
        fill="none"
        stroke={strokeColor}
        strokeWidth="16"
        strokeDasharray={`${arcLength * clampedProb} ${arcLength}`}
      />
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#14232b" strokeWidth="2.5" />
    </svg>
  );
}

interface ShapTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: ShapChartDatum }>;
}

function ShapTooltip({ active, payload }: ShapTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const datum = payload[0]?.payload;
  if (!datum) {
    return null;
  }

  return (
    <div className="rounded-lg border border-line bg-surface p-3 text-xs shadow-md">
      <p className="font-semibold text-ink">{datum.factor}</p>
      <p className="mt-1 text-muted">
        Valor actual: <span className="font-medium text-ink">{datum.valorTexto}</span>
      </p>
      <p
        className={[
          "mt-1 font-semibold",
          datum.neutro
            ? "text-muted"
            : datum.aumenta
              ? "text-shap-pos"
              : "text-shap-neg",
        ].join(" ")}
      >
        {datum.direccionTexto} ({formatSignedPoints(datum.impactoPuntos)})
      </p>
      <p className="mt-1 text-muted">
        Tipo: {datum.actionable ? "Accionable" : "Solo contexto"}
      </p>
    </div>
  );
}

export function EmployeeDetailPage() {
  const { datasetId: datasetIdParam, employeeId: employeeIdParam } = useParams<{
    datasetId: string;
    employeeId: string;
  }>();
  const datasetId = parsePositiveIntParam(datasetIdParam);
  const employeeId = parsePositiveIntParam(employeeIdParam);
  const paramsValid = datasetId !== null && employeeId !== null;

  // Estado del riesgo y factores SHAP
  const [riskDetail, setRiskDetail] = useState<EmployeeRiskDetailResponse | null>(null);
  const [riskLoading, setRiskLoading] = useState(true);
  const [riskError, setRiskError] = useState<string | null>(null);

  // Estado del historial de planes de retención
  const [recommendations, setRecommendations] = useState<RecommendationResponse[]>([]);
  const [recsLoading, setRecsLoading] = useState(true);
  const [recsError, setRecsError] = useState<string | null>(null);

  // Estado de generación de un nuevo plan (LLM)
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [generateSuccess, setGenerateSuccess] = useState<string | null>(null);

  // Estado por recomendación para PATCH (comentario y estado)
  const [commentDrafts, setCommentDrafts] = useState<Record<number, string>>({});
  const [commentErrors, setCommentErrors] = useState<Record<number, string>>({});
  const [updatingIds, setUpdatingIds] = useState<Record<number, boolean>>({});
  const [updateErrors, setUpdateErrors] = useState<Record<number, string>>({});
  const [updateSuccess, setUpdateSuccess] = useState<Record<number, string>>({});

  // Controladores para cancelar peticiones al desmontar o recargar
  const riskAbortRef = useRef<AbortController | null>(null);
  const recsAbortRef = useRef<AbortController | null>(null);
  const generateAbortRef = useRef<AbortController | null>(null);
  const patchAbortsRef = useRef<Map<number, AbortController>>(new Map());

  const loadRisk = useCallback(async (empId: number, dsId: number) => {
    riskAbortRef.current?.abort();
    const controller = new AbortController();
    riskAbortRef.current = controller;

    setRiskLoading(true);
    setRiskError(null);

    try {
      const detail = await api.getEmployeeRisk(empId, dsId, {
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setRiskDetail(detail);
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      if (isApiError(err)) {
        setRiskError(err.detail);
      } else {
        setRiskError("No se pudo cargar el detalle de riesgo del empleado.");
      }
    } finally {
      if (riskAbortRef.current === controller) {
        setRiskLoading(false);
      }
    }
  }, []);

  const loadRecommendations = useCallback(async (empId: number, dsId: number) => {
    recsAbortRef.current?.abort();
    const controller = new AbortController();
    recsAbortRef.current = controller;

    setRecsLoading(true);
    setRecsError(null);

    try {
      const items = await api.listRecommendations(empId, dsId, {
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setRecommendations(items);
        setCommentDrafts((prev) => {
          const next = { ...prev };
          for (const rec of items) {
            if (!(rec.id in next)) {
              next[rec.id] = rec.comment ?? "";
            }
          }
          return next;
        });
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      if (isApiError(err)) {
        setRecsError(err.detail);
      } else {
        setRecsError("No se pudo cargar el historial de planes de retención.");
      }
    } finally {
      if (recsAbortRef.current === controller) {
        setRecsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const patchAborts = patchAbortsRef.current;

    if (!paramsValid) {
      setRiskLoading(false);
      setRecsLoading(false);
      setRiskDetail(null);
      setRecommendations([]);
      setRiskError("Los parámetros de carga o empleado no son válidos.");
      return;
    }

    setGenerateError(null);
    setGenerateSuccess(null);
    setCommentDrafts({});
    setCommentErrors({});
    setUpdateErrors({});
    setUpdateSuccess({});

    void loadRisk(employeeId, datasetId);
    void loadRecommendations(employeeId, datasetId);

    return () => {
      riskAbortRef.current?.abort();
      recsAbortRef.current?.abort();
      generateAbortRef.current?.abort();
      for (const controller of patchAborts.values()) {
        controller.abort();
      }
      patchAborts.clear();
    };
  }, [paramsValid, employeeId, datasetId, loadRisk, loadRecommendations]);

  async function handleGeneratePlan() {
    if (!paramsValid || generating) {
      return;
    }

    generateAbortRef.current?.abort();
    const controller = new AbortController();
    generateAbortRef.current = controller;

    setGenerating(true);
    setGenerateError(null);
    setGenerateSuccess(null);

    try {
      const created = await api.createRecommendation(employeeId, datasetId, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        return;
      }

      setRecommendations((prev) => [
        created,
        ...prev.filter((item) => item.id !== created.id),
      ]);
      setCommentDrafts((prev) => ({
        ...prev,
        [created.id]: created.comment ?? "",
      }));
      setGenerateSuccess("Plan de retención generado correctamente.");
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      setGenerateError(translateGenerateError(err));
    } finally {
      if (generateAbortRef.current === controller) {
        setGenerating(false);
      }
    }
  }

  function handleCommentChange(recId: number, value: string) {
    setCommentDrafts((prev) => ({ ...prev, [recId]: value }));
    setCommentErrors((prev) => {
      if (!(recId in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[recId];
      return next;
    });
    setUpdateSuccess((prev) => {
      if (!(recId in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[recId];
      return next;
    });
  }

  async function handleUpdateRecommendation(
    rec: RecommendationResponse,
    nextStatus: "aplicado" | "descartado",
  ) {
    if (updatingIds[rec.id]) {
      return;
    }

    const rawDraft = commentDrafts[rec.id] ?? rec.comment ?? "";
    const trimmed = rawDraft.trim();

    if (trimmed.length > MAX_COMMENT_LENGTH) {
      setCommentErrors((prev) => ({
        ...prev,
        [rec.id]: `El comentario no puede superar los ${MAX_COMMENT_LENGTH} caracteres (actual: ${trimmed.length}).`,
      }));
      return;
    }

    setCommentErrors((prev) => {
      const next = { ...prev };
      delete next[rec.id];
      return next;
    });
    setUpdateErrors((prev) => {
      const next = { ...prev };
      delete next[rec.id];
      return next;
    });
    setUpdateSuccess((prev) => {
      const next = { ...prev };
      delete next[rec.id];
      return next;
    });

    patchAbortsRef.current.get(rec.id)?.abort();
    const controller = new AbortController();
    patchAbortsRef.current.set(rec.id, controller);

    setUpdatingIds((prev) => ({ ...prev, [rec.id]: true }));

    try {
      const payload =
        trimmed.length > 0
          ? { status: nextStatus, comment: trimmed }
          : rec.comment !== null
            ? { status: nextStatus, comment: null }
            : { status: nextStatus };

      const updated = await api.updateRecommendation(rec.id, payload, {
        signal: controller.signal,
      });

      if (controller.signal.aborted) {
        return;
      }

      setRecommendations((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      setCommentDrafts((prev) => ({
        ...prev,
        [updated.id]: updated.comment ?? "",
      }));
      setUpdateSuccess((prev) => ({
        ...prev,
        [updated.id]:
          updated.status === "aplicado"
            ? "Plan marcado como aplicado."
            : "Plan marcado como descartado.",
      }));
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      const message = isApiError(err)
        ? err.detail
        : "No se pudo actualizar el estado del plan. Inténtalo nuevamente.";
      setUpdateErrors((prev) => ({ ...prev, [rec.id]: message }));
    } finally {
      if (patchAbortsRef.current.get(rec.id) === controller) {
        patchAbortsRef.current.delete(rec.id);
        setUpdatingIds((prev) => ({ ...prev, [rec.id]: false }));
      }
    }
  }

  const shapChartData = useMemo<ShapChartDatum[]>(() => {
    if (!riskDetail) {
      return [];
    }
    return riskDetail.factors
      .filter((item) => !SENSITIVE_VARIABLES.has(item.variable.trim().toLowerCase()))
      .slice(0, MAX_SHAP_FACTORS)
      .map((item) => {
        const impactoPuntos = Number((item.impacto * 100).toFixed(1));
        const aumenta = item.impacto > 0;
        const neutro = item.impacto === 0;
        return {
          factor: item.factor,
          variable: item.variable,
          valorTexto: formatFactorValue(item.valor),
          impactoPuntos,
          aumenta,
          neutro,
          direccionTexto: neutro
            ? "Efecto neutro"
            : aumenta
              ? "Aumenta el riesgo"
              : "Reduce el riesgo",
          actionable: item.actionable,
        };
      });
  }, [riskDetail]);

  const maxAbsImpact = useMemo(() => {
    const maxVal = shapChartData.reduce(
      (acc, item) => Math.max(acc, Math.abs(item.impactoPuntos)),
      0,
    );
    return Math.max(5, Math.ceil(maxVal + 2));
  }, [shapChartData]);

  const backToListPath =
    datasetId !== null ? `/datasets/${datasetId}/employees` : "/datasets";

  return (
    <div className="space-y-6">
      <div>
        <Link
          to={backToListPath}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand hover:text-brand-hover hover:underline"
        >
          <span aria-hidden="true">←</span>
          Volver a la lista de empleados
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h2 className="text-2xl font-semibold text-ink">
            {employeeId !== null ? `Colaborador EMP-${employeeId}` : "Detalle del colaborador"}
          </h2>
          {riskDetail && (
            <span
              className={[
                "inline-block rounded-full px-3 py-1 text-xs font-semibold",
                riskDetail.at_risk
                  ? "bg-risk-high-soft text-risk-high"
                  : "bg-risk-low-soft text-risk-low",
              ].join(" ")}
            >
              {riskDetail.at_risk ? "Riesgo elevado" : "Riesgo bajo"}
            </span>
          )}
        </div>
        {datasetId !== null && (
          <p className="mt-1 text-sm text-muted">
            Carga #{datasetId}
            {riskDetail
              ? ` · Modelo ${
                  riskDetail.model_version.startsWith("v")
                    ? riskDetail.model_version
                    : `v${riskDetail.model_version}`
                }`
              : ""}
          </p>
        )}
      </div>

      {/* Carga de riesgo */}
      {riskLoading && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 rounded-card border border-line bg-surface px-5 py-6 text-sm text-muted shadow-sm"
        >
          <span
            aria-hidden="true"
            className="h-4 w-4 animate-spin rounded-full border-2 border-brand border-t-transparent"
          />
          Cargando análisis de riesgo y factores explicativos…
        </div>
      )}

      {/* Error de riesgo */}
      {!riskLoading && riskError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-risk-high/30 bg-risk-high-soft px-5 py-4 text-sm text-risk-high"
        >
          <span className="font-medium">{riskError}</span>
          {paramsValid && (
            <button
              type="button"
              onClick={() => void loadRisk(employeeId, datasetId)}
              className="rounded-lg bg-surface px-3 py-1.5 text-xs font-semibold text-risk-high ring-1 ring-risk-high/30 hover:bg-canvas"
            >
              Reintentar
            </button>
          )}
        </div>
      )}

      {/* Detalle de riesgo + gráfico SHAP */}
      {!riskLoading && !riskError && riskDetail && (
        <>
          <div className="grid gap-6 lg:grid-cols-5">
            {/* Tarjeta resumen de probabilidad y umbral */}
            <section
              aria-labelledby="risk-summary-heading"
              className="rounded-card border border-line bg-surface p-6 shadow-sm lg:col-span-2"
            >
              <h3 id="risk-summary-heading" className="text-lg font-semibold text-ink">
                Evaluación de riesgo
              </h3>

              <div className="mt-4 flex flex-wrap items-center gap-5">
                <RiskGauge
                  probability={riskDetail.probability}
                  threshold={riskDetail.threshold}
                  atRisk={riskDetail.at_risk}
                />
                <div>
                  <p className="text-3xl font-bold tabular-nums text-ink">
                    {formatPercent1(riskDetail.probability)}
                  </p>
                  <p className="text-xs text-muted">Probabilidad estimada de renuncia</p>
                </div>
              </div>

              <dl className="mt-5 grid grid-cols-2 gap-3 rounded-lg border border-line bg-canvas p-3.5 text-sm">
                <div>
                  <dt className="text-xs text-muted">Umbral de alerta</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-ink">
                    {formatPercent1(riskDetail.threshold)}{" "}
                    <span className="text-xs font-normal text-muted">
                      ({riskDetail.threshold.toFixed(2)})
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Estado</dt>
                  <dd
                    className={[
                      "mt-0.5 font-semibold",
                      riskDetail.at_risk ? "text-risk-high" : "text-risk-low",
                    ].join(" ")}
                  >
                    {riskDetail.at_risk ? "Riesgo elevado" : "Riesgo bajo"}
                  </dd>
                </div>
              </dl>

              <p className="mt-4 text-xs text-muted">
                La línea oscura sobre el arco marca el umbral de riesgo. Esta estimación es
                estadística y sirve como apoyo para la decisión de RR. HH.
              </p>
            </section>

            {/* Tarjeta SHAP con Recharts */}
            <section
              aria-labelledby="shap-factors-heading"
              className="rounded-card border border-line bg-surface p-6 shadow-sm lg:col-span-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 id="shap-factors-heading" className="text-lg font-semibold text-ink">
                    Factores principales (SHAP)
                  </h3>
                  <p className="text-xs text-muted">
                    Contribución de los 5 factores más influyentes en puntos de probabilidad.
                  </p>
                </div>

                {/* Leyenda accesible (color + texto) */}
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-medium text-shap-pos">
                    <span
                      aria-hidden="true"
                      className="inline-block h-2.5 w-2.5 rounded-sm bg-shap-pos"
                    />
                    + Aumenta el riesgo
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-shap-neg">
                    <span
                      aria-hidden="true"
                      className="inline-block h-2.5 w-2.5 rounded-sm bg-shap-neg"
                    />
                    − Reduce el riesgo
                  </span>
                </div>
              </div>

              {shapChartData.length === 0 ? (
                <p className="mt-6 rounded-lg border border-dashed border-line bg-canvas p-4 text-sm text-muted">
                  No se encontraron factores explicativos para este colaborador.
                </p>
              ) : (
                <>
                  <div
                    className="mt-4 h-64 w-full"
                    role="img"
                    aria-label="Gráfico de barras horizontales con el impacto SHAP de los 5 factores principales"
                  >
                    <ResponsiveContainer width="100%" height={256}>
                      <BarChart
                        data={shapChartData}
                        layout="vertical"
                        margin={{ top: 8, right: 24, left: 8, bottom: 8 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="#dde4e8"
                          horizontal={false}
                        />
                        <XAxis
                          type="number"
                          domain={[-maxAbsImpact, maxAbsImpact]}
                          tickFormatter={(value: number) =>
                            `${value > 0 ? "+" : ""}${value.toFixed(0)}`
                          }
                          tick={{ fill: "#5b6b74", fontSize: 12 }}
                        />
                        <YAxis
                          type="category"
                          dataKey="factor"
                          width={165}
                          tick={{ fill: "#14232b", fontSize: 12 }}
                        />
                        <ReferenceLine x={0} stroke="#5b6b74" strokeWidth={1.5} />
                        <Tooltip content={<ShapTooltip />} />
                        <Bar dataKey="impactoPuntos" radius={[4, 4, 4, 4]} barSize={20}>
                          {shapChartData.map((entry) => (
                            <Cell
                              key={entry.variable}
                              fill={
                                entry.neutro
                                  ? "#5b6b74"
                                  : entry.aumenta
                                    ? "#c2501d"
                                    : "#1f7a8c"
                              }
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  {/* Detalle textual accesible para no depender solo del color */}
                  <ul
                    aria-label="Detalle textual de factores SHAP"
                    className="mt-4 divide-y divide-line rounded-lg border border-line bg-canvas/50"
                  >
                    {shapChartData.map((item) => (
                      <li
                        key={item.variable}
                        className="flex flex-col gap-1.5 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-ink">{item.factor}</span>
                          <span className="text-muted">Valor: {item.valorTexto}</span>
                          <span
                            className={[
                              "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                              item.actionable
                                ? "bg-brand-soft text-brand"
                                : "bg-surface text-muted border border-line",
                            ].join(" ")}
                          >
                            {item.actionable ? "Accionable" : "Contexto"}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={[
                              "rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                              item.neutro
                                ? "bg-surface text-muted"
                                : item.aumenta
                                  ? "bg-risk-high-soft text-shap-pos"
                                  : "bg-brand-soft text-shap-neg",
                            ].join(" ")}
                          >
                            {item.direccionTexto}
                          </span>
                          <span
                            className={[
                              "min-w-[68px] text-right font-semibold tabular-nums",
                              item.neutro
                                ? "text-muted"
                                : item.aumenta
                                  ? "text-shap-pos"
                                  : "text-shap-neg",
                            ].join(" ")}
                          >
                            {formatSignedPoints(item.impactoPuntos)}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </div>

          {/* Sección Plan de retención */}
          <section
            aria-labelledby="retention-plan-heading"
            className="rounded-card border border-line bg-surface p-6 shadow-sm"
          >
            <div className="flex flex-col gap-3 border-b border-line pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 id="retention-plan-heading" className="text-lg font-semibold text-ink">
                  Plan de retención
                </h3>
                <p className="text-sm text-muted">
                  Recomendaciones sugeridas con IA a partir de los factores accionables del
                  colaborador.
                </p>
              </div>

              {riskDetail.at_risk && (
                <button
                  type="button"
                  onClick={() => void handleGeneratePlan()}
                  disabled={generating}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-brand-ink transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {generating ? (
                    <>
                      <span
                        aria-hidden="true"
                        className="h-4 w-4 animate-spin rounded-full border-2 border-brand-ink border-t-transparent"
                      />
                      Generando plan…
                    </>
                  ) : (
                    "Generar plan"
                  )}
                </button>
              )}
            </div>

            {!riskDetail.at_risk && (
              <div className="mt-4 rounded-lg border border-risk-low/30 bg-risk-low-soft/60 px-4 py-3 text-sm text-ink">
                La probabilidad estimada está por debajo del umbral de riesgo (
                {formatPercent1(riskDetail.threshold)}), por lo que no se requiere generar un
                nuevo plan de retención.
              </div>
            )}

            {/* Indicador de espera para llamada al LLM (hasta 1 minuto) */}
            {generating && (
              <div
                role="status"
                aria-live="polite"
                className="mt-4 flex items-center gap-3 rounded-lg border border-brand/30 bg-brand-soft/70 px-4 py-3.5 text-sm font-medium text-brand"
              >
                <span
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-brand border-t-transparent"
                />
                <span>Generando plan, puede tardar hasta un minuto</span>
              </div>
            )}

            {generateSuccess && (
              <div
                role="status"
                aria-live="polite"
                className="mt-4 rounded-lg border border-risk-low/30 bg-risk-low-soft/70 px-4 py-3 text-sm font-medium text-risk-low"
              >
                {generateSuccess}
              </div>
            )}

            {generateError && (
              <div
                role="alert"
                className="mt-4 rounded-lg border border-risk-high/30 bg-risk-high-soft px-4 py-3.5 text-sm font-medium text-risk-high"
              >
                {generateError}
              </div>
            )}

            {/* Historial de planes generados */}
            <div className="mt-6">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-base font-semibold text-ink">
                  Planes generados ({recommendations.length})
                </h4>
              </div>

              {recsLoading && (
                <div
                  role="status"
                  aria-live="polite"
                  className="mt-3 flex items-center gap-3 rounded-lg border border-line bg-canvas px-4 py-5 text-sm text-muted"
                >
                  <span
                    aria-hidden="true"
                    className="h-4 w-4 animate-spin rounded-full border-2 border-brand border-t-transparent"
                  />
                  Cargando planes anteriores…
                </div>
              )}

              {!recsLoading && recsError && (
                <div
                  role="alert"
                  className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-risk-high/30 bg-risk-high-soft px-4 py-3.5 text-sm text-risk-high"
                >
                  <span className="font-medium">{recsError}</span>
                  {paramsValid && (
                    <button
                      type="button"
                      onClick={() => void loadRecommendations(employeeId, datasetId)}
                      className="rounded-lg bg-surface px-3 py-1.5 text-xs font-semibold text-risk-high ring-1 ring-risk-high/30 hover:bg-canvas"
                    >
                      Reintentar
                    </button>
                  )}
                </div>
              )}

              {!recsLoading && !recsError && recommendations.length === 0 && (
                <div className="mt-3 rounded-lg border border-dashed border-line bg-canvas px-4 py-6 text-center">
                  <p className="text-sm font-semibold text-ink">
                    Aún no hay planes de retención registrados
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {riskDetail.at_risk
                      ? 'Usa el botón "Generar plan" para crear una propuesta basada en los factores accionables.'
                      : "Este colaborador no cuenta con planes previos en esta carga."}
                  </p>
                </div>
              )}

              {!recsLoading && !recsError && recommendations.length > 0 && (
                <div className="mt-4 space-y-5">
                  {recommendations.map((rec) => {
                    const meta = statusMeta(rec.status);
                    const draft = commentDrafts[rec.id] ?? rec.comment ?? "";
                    const trimmedLen = draft.trim().length;
                    const commentValidationError = commentErrors[rec.id];
                    const isUpdating = Boolean(updatingIds[rec.id]);
                    const patchError = updateErrors[rec.id];
                    const patchSuccessMsg = updateSuccess[rec.id];
                    const commentInputId = `rec-comment-${rec.id}`;

                    return (
                      <article
                        key={rec.id}
                        aria-label={`Plan de retención #${rec.id}`}
                        className="rounded-card border border-line border-l-4 border-l-brand bg-canvas/40 p-5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={[
                                "inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold",
                                meta.badgeClass,
                              ].join(" ")}
                            >
                              {meta.label}
                            </span>
                            <span
                              className={[
                                "inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold",
                                rec.nivel_riesgo === "alto"
                                  ? "bg-risk-high-soft text-risk-high"
                                  : "bg-risk-mid-soft text-risk-mid",
                              ].join(" ")}
                            >
                              Riesgo {rec.nivel_riesgo}
                            </span>
                          </div>
                          <p className="text-xs text-muted">
                            Generado el {formatDateTime(rec.created_at)}
                          </p>
                        </div>

                        {/* Resumen */}
                        <p className="mt-3 text-sm leading-relaxed text-ink">{rec.resumen}</p>

                        {/* Acciones sugeridas */}
                        {rec.acciones.length > 0 && (
                          <div className="mt-4 space-y-3">
                            <h5 className="text-xs font-semibold uppercase tracking-wide text-muted">
                              Acciones sugeridas
                            </h5>
                            <ul className="space-y-2.5">
                              {rec.acciones.map((action, index) => (
                                <li
                                  key={`${rec.id}-${action.factor}-${index}`}
                                  className="rounded-lg border border-line bg-surface p-3.5"
                                >
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-semibold text-ink">
                                      {action.factor}
                                    </span>
                                    <span
                                      className={[
                                        "rounded-full px-2 py-0.5 text-xs font-semibold",
                                        priorityBadgeClass(action.prioridad),
                                      ].join(" ")}
                                    >
                                      Prioridad {action.prioridad}
                                    </span>
                                    <span className="text-xs text-muted">
                                      Plazo: {action.plazo}
                                    </span>
                                  </div>
                                  <p className="mt-1.5 text-sm text-ink">{action.accion}</p>
                                  <p className="mt-1 text-xs text-muted">
                                    {action.justificacion}
                                  </p>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {/* Advertencias */}
                        {rec.advertencias.length > 0 && (
                          <div className="mt-4 rounded-lg border border-line bg-surface/80 p-3">
                            <p className="text-xs font-semibold text-muted">Advertencias</p>
                            <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted">
                              {rec.advertencias.map((warning, idx) => (
                                <li key={`${rec.id}-warn-${idx}`}>{warning}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {/* Comentario guardado (si existe) */}
                        {rec.comment && (
                          <div className="mt-3 rounded-lg border border-brand/20 bg-brand-soft/40 px-3.5 py-2.5 text-xs text-ink">
                            <span className="font-semibold text-brand">
                              Comentario registrado:{" "}
                            </span>
                            <span>{rec.comment}</span>
                          </div>
                        )}

                        {/* Seguimiento: comentario opcional + botones */}
                        <div className="mt-4 border-t border-line pt-4">
                          <label
                            htmlFor={commentInputId}
                            className="block text-xs font-semibold text-ink"
                          >
                            Comentario opcional (máximo {MAX_COMMENT_LENGTH} caracteres)
                          </label>
                          <textarea
                            id={commentInputId}
                            rows={2}
                            value={draft}
                            disabled={isUpdating}
                            onChange={(event) =>
                              handleCommentChange(rec.id, event.target.value)
                            }
                            placeholder="Anota observaciones sobre la aplicación o descarte del plan…"
                            className="mt-1.5 block w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted/70 disabled:cursor-not-allowed disabled:opacity-60"
                          />
                          <div className="mt-1 flex items-center justify-between gap-2 text-xs">
                            <span
                              className={
                                trimmedLen > MAX_COMMENT_LENGTH
                                  ? "font-semibold text-risk-high"
                                  : "text-muted"
                              }
                            >
                              {trimmedLen} / {MAX_COMMENT_LENGTH} caracteres
                            </span>
                            <span className="text-muted">
                              Modelo: {rec.llm_model} · {rec.prompt_version}
                            </span>
                          </div>

                          {commentValidationError && (
                            <p
                              role="alert"
                              className="mt-2 rounded-lg border border-risk-high/30 bg-risk-high-soft px-3 py-2 text-xs font-medium text-risk-high"
                            >
                              {commentValidationError}
                            </p>
                          )}

                          {patchError && (
                            <p
                              role="alert"
                              className="mt-2 rounded-lg border border-risk-high/30 bg-risk-high-soft px-3 py-2 text-xs font-medium text-risk-high"
                            >
                              {patchError}
                            </p>
                          )}

                          {patchSuccessMsg && (
                            <p
                              role="status"
                              aria-live="polite"
                              className="mt-2 rounded-lg border border-risk-low/30 bg-risk-low-soft/70 px-3 py-2 text-xs font-medium text-risk-low"
                            >
                              {patchSuccessMsg}
                            </p>
                          )}

                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={isUpdating}
                              onClick={() => void handleUpdateRecommendation(rec, "aplicado")}
                              className="inline-flex items-center justify-center rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-brand-ink transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              {isUpdating ? "Guardando…" : "Marcar como aplicado"}
                            </button>
                            <button
                              type="button"
                              disabled={isUpdating}
                              onClick={() =>
                                void handleUpdateRecommendation(rec, "descartado")
                              }
                              className="inline-flex items-center justify-center rounded-lg border border-line bg-surface px-3.5 py-2 text-xs font-semibold text-ink transition-colors hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              Descartar
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
