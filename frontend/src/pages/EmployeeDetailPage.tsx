import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Copy,
  Cpu,
  History,
  Printer,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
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
} from "../api";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Spinner,
  useToast,
  type BadgeVariant,
} from "../components/ui";
import { formatModelVersion } from "../utils/dashboard";
import { formatFactorValue, resolveFactorLabel } from "../utils/factorLabels";
import { formatDateTime, formatPercent1, parsePositiveIntParam } from "../utils/format";
import { truncateAxisLabel, useIsCompactScreen } from "../utils/useIsCompactScreen";
import { useTheme } from "../theme/ThemeContext";

const MAX_SHAP_FACTORS = 5;
const MAX_COMMENT_LENGTH = 1000;
const SENSITIVE_VARIABLES = new Set(["age", "gender", "maritalstatus"]);
const CHART_FONT_FAMILY = '"Inter Variable", "Inter", system-ui, sans-serif';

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

function buildPlanPlainText(
  rec: RecommendationResponse,
  employeeId: number,
  resolveLabel: (rawFactor: string) => string,
): string {
  const lines: string[] = [
    `Plan de retención #${rec.id} — Colaborador EMP-${employeeId}`,
    `Estado: ${statusMeta(rec.status).label} | Nivel de riesgo: ${rec.nivel_riesgo} | Fecha: ${formatDateTime(rec.created_at)}`,
    "",
    "Resumen:",
    rec.resumen,
  ];

  if (rec.acciones.length > 0) {
    lines.push("", "Acciones sugeridas:");
    rec.acciones.forEach((action, idx) => {
      lines.push(
        `${idx + 1}. ${resolveLabel(action.factor)} [Prioridad ${action.prioridad} · Plazo: ${action.plazo}]`,
      );
      lines.push(`   Acción: ${action.accion}`);
      lines.push(`   Justificación: ${action.justificacion}`);
    });
  }

  if (rec.advertencias.length > 0) {
    lines.push("", "Advertencias:");
    rec.advertencias.forEach((warning) => {
      lines.push(`- ${warning}`);
    });
  }

  if (rec.comment) {
    lines.push("", `Comentario registrado: ${rec.comment}`);
  }

  lines.push("", `Trazabilidad: ${rec.llm_model} · ${rec.prompt_version}`);
  return lines.join("\n");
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

function buildSymmetricShapAxis(maxAbsValue: number): {
  domain: [number, number];
  ticks: number[];
} {
  const safeMax = Number.isFinite(maxAbsValue) && maxAbsValue > 0 ? maxAbsValue : 0;
  let step: number;
  if (safeMax <= 15) {
    step = 5;
  } else if (safeMax <= 30) {
    step = 10;
  } else if (safeMax <= 60) {
    step = 20;
  } else if (safeMax <= 75) {
    step = 25;
  } else {
    step = 50;
  }

  const limit = Math.max(step, Math.ceil(safeMax / step) * step);
  const ticks: number[] = [];
  for (let value = -limit; value <= limit; value += step) {
    ticks.push(value);
  }
  return { domain: [-limit, limit], ticks };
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

function statusMeta(status: RecommendationStatus): {
  label: string;
  variant: BadgeVariant;
} {
  switch (status) {
    case "aplicado":
      return { label: "Aplicado", variant: "bajo" };
    case "descartado":
      return { label: "Descartado", variant: "neutro" };
    case "pendiente":
    default:
      return { label: "Pendiente", variant: "medio" };
  }
}

function priorityBadgeVariant(priority: RecommendationPriority): BadgeVariant {
  switch (priority) {
    case "alta":
      return "alto";
    case "media":
      return "medio";
    case "baja":
    default:
      return "neutro";
  }
}

interface RiskProbabilityBarProps {
  probability: number;
  threshold: number;
  atRisk: boolean;
}

function RiskProbabilityBar({
  probability,
  threshold,
  atRisk,
}: RiskProbabilityBarProps) {
  const clampedProb = Math.max(0, Math.min(1, probability));
  const clampedThr = Math.max(0, Math.min(1, threshold));

  return (
    <div className="space-y-2">
      <div
        role="img"
        aria-label={`Probabilidad de renuncia ${formatPercent1(clampedProb)}; umbral ${formatPercent1(clampedThr)}`}
        className="relative h-3 w-full rounded-full bg-line/90"
      >
        <div
          className={[
            "h-full rounded-full transition-all duration-300",
            atRisk
              ? "bg-gradient-to-r from-[#dc2626] to-risk-high"
              : "bg-gradient-to-r from-[#10b981] to-risk-low",
          ].join(" ")}
          style={{ width: `${clampedProb * 100}%` }}
        />
        <span
          aria-hidden="true"
          className="absolute -bottom-1.5 -top-1.5 w-0.5 rounded-full bg-ink shadow-sm"
          style={{ left: `${clampedThr * 100}%` }}
        />
      </div>
      <div
        aria-hidden="true"
        className="flex items-center justify-between text-[11px] tabular-nums text-muted"
      >
        <span>0 %</span>
        <span>50 %</span>
        <span>100 %</span>
      </div>
    </div>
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
    <div className="rounded-xl border border-line/90 bg-surface/95 px-3.5 py-2.5 text-xs shadow-tooltip backdrop-blur-sm">
      <p className="font-semibold text-ink">{datum.factor}</p>
      <p className="mt-1 text-muted">
        Valor actual: <span className="font-medium text-ink">{datum.valorTexto}</span>
      </p>
      <p
        className={[
          "mt-1 font-semibold tabular-nums",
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
  const location = useLocation();
  const datasetId = parsePositiveIntParam(datasetIdParam);
  const employeeId = parsePositiveIntParam(employeeIdParam);
  const paramsValid = datasetId !== null && employeeId !== null;

  const navState =
    location.state && typeof location.state === "object"
      ? (location.state as {
          fromEmployeesSearch?: unknown;
          datasetFilename?: unknown;
          threshold?: unknown;
        })
      : null;
  const fromEmployeesSearch =
    typeof navState?.fromEmployeesSearch === "string" &&
    navState.fromEmployeesSearch.startsWith("?")
      ? navState.fromEmployeesSearch
      : "";
  const backState =
    navState?.datasetFilename || navState?.threshold !== undefined
      ? {
          datasetFilename: navState.datasetFilename,
          threshold: navState.threshold,
        }
      : undefined;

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

  // Estado por recomendación para PATCH (comentario y estado), borrado, filtro y colapso
  const [commentDrafts, setCommentDrafts] = useState<Record<number, string>>({});
  const [commentErrors, setCommentErrors] = useState<Record<number, string>>({});
  const [updatingIds, setUpdatingIds] = useState<Record<number, boolean>>({});
  const [updateErrors, setUpdateErrors] = useState<Record<number, string>>({});
  const [updateSuccess, setUpdateSuccess] = useState<Record<number, string>>({});
  const [copiedPlanId, setCopiedPlanId] = useState<number | null>(null);
  const [copyErrorPlanId, setCopyErrorPlanId] = useState<number | null>(null);
  const [planFilter, setPlanFilter] = useState<"todos" | "activos" | "descartados">("todos");
  const [expandedDiscardedIds, setExpandedDiscardedIds] = useState<Record<number, boolean>>({});
  const [confirmingDeletePlanId, setConfirmingDeletePlanId] = useState<number | null>(null);
  const [deletingPlanIds, setDeletingPlanIds] = useState<Record<number, boolean>>({});
  const [deletePlanErrors, setDeletePlanErrors] = useState<Record<number, string>>({});

  const isCompact = useIsCompactScreen();
  const { isDark } = useTheme();
  const { showToast } = useToast();

  const chartAxisTick = useMemo(
    () => ({
      fill: isDark ? "#94a3b8" : "#475569",
      fontSize: 12,
      fontFamily: CHART_FONT_FAMILY,
    }),
    [isDark],
  );
  const chartAxisLine = useMemo(
    () => ({ stroke: isDark ? "#23314f" : "#e2e8f0", strokeWidth: 1 }),
    [isDark],
  );
  const chartGridStroke = isDark ? "#23314f" : "#e2e8f0";
  const chartCursorFill = isDark ? "#1a2c4e" : "#eff4fb";
  const chartZeroStroke = isDark ? "#94a3b8" : "#475569";
  const shapPosFill = isDark ? "#fb923c" : "#c2410c";
  const shapNegFill = isDark ? "#60a5fa" : "#1d4f91";
  const shapNeutralFill = isDark ? "#94a3b8" : "#475569";

  // Controladores para cancelar peticiones al desmontar o recargar
  const riskAbortRef = useRef<AbortController | null>(null);
  const recsAbortRef = useRef<AbortController | null>(null);
  const generateAbortRef = useRef<AbortController | null>(null);
  const patchAbortsRef = useRef<Map<number, AbortController>>(new Map());
  const deleteAbortsRef = useRef<Map<number, AbortController>>(new Map());
  const copyTimerRef = useRef<number | null>(null);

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
    const deleteAborts = deleteAbortsRef.current;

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
    setPlanFilter("todos");
    setExpandedDiscardedIds({});
    setConfirmingDeletePlanId(null);
    setDeletePlanErrors({});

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
      for (const controller of deleteAborts.values()) {
        controller.abort();
      }
      deleteAborts.clear();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [paramsValid, employeeId, datasetId, loadRisk, loadRecommendations]);

  async function handleCopyPlan(rec: RecommendationResponse) {
    if (employeeId === null) {
      return;
    }
    setCopyErrorPlanId(null);

    const text = buildPlanPlainText(rec, employeeId, resolveActionFactorLabel);
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard unavailable");
      }
      await navigator.clipboard.writeText(text);
      setCopiedPlanId(rec.id);
      showToast("Plan copiado al portapapeles.", "info");
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedPlanId((current) => (current === rec.id ? null : current));
      }, 2500);
    } catch {
      setCopyErrorPlanId(rec.id);
    }
  }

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
      showToast("Plan de retención generado correctamente.", "success");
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
      if (updated.status === "descartado") {
        setExpandedDiscardedIds((prev) => ({ ...prev, [updated.id]: false }));
      }
      const statusMessage =
        updated.status === "aplicado"
          ? "Plan marcado como aplicado."
          : "Plan marcado como descartado.";
      setUpdateSuccess((prev) => ({
        ...prev,
        [updated.id]: statusMessage,
      }));
      showToast(statusMessage, "success");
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

  async function handleDeletePlan(recId: number) {
    if (deletingPlanIds[recId]) {
      return;
    }

    setDeletePlanErrors((prev) => {
      const next = { ...prev };
      delete next[recId];
      return next;
    });

    deleteAbortsRef.current.get(recId)?.abort();
    const controller = new AbortController();
    deleteAbortsRef.current.set(recId, controller);

    setDeletingPlanIds((prev) => ({ ...prev, [recId]: true }));

    try {
      await api.deleteRecommendation(recId, { signal: controller.signal });
      if (controller.signal.aborted) {
        return;
      }
      setRecommendations((prev) => prev.filter((item) => item.id !== recId));
      setConfirmingDeletePlanId((prev) => (prev === recId ? null : prev));
      showToast("Plan de retención eliminado.", "info");
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      const message = isApiError(err)
        ? err.detail
        : "No se pudo eliminar el plan. Inténtalo nuevamente.";
      setDeletePlanErrors((prev) => ({ ...prev, [recId]: message }));
      setConfirmingDeletePlanId((prev) => (prev === recId ? null : prev));
    } finally {
      if (deleteAbortsRef.current.get(recId) === controller) {
        deleteAbortsRef.current.delete(recId);
        setDeletingPlanIds((prev) => ({ ...prev, [recId]: false }));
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
          valorTexto: formatFactorValue(item.variable, item.valor),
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

  const shapAxis = useMemo(() => {
    const maxVal = shapChartData.reduce(
      (acc, item) => Math.max(acc, Math.abs(item.impactoPuntos)),
      0,
    );
    return buildSymmetricShapAxis(maxVal);
  }, [shapChartData]);

  const factorLabelByVariable = useMemo(() => {
    const labels = new Map<string, string>();
    if (!riskDetail) {
      return labels;
    }
    for (const item of riskDetail.factors) {
      const normalizedVariable = item.variable.trim().toLowerCase();
      const label = item.factor.trim();
      if (
        !normalizedVariable ||
        SENSITIVE_VARIABLES.has(normalizedVariable) ||
        !label
      ) {
        continue;
      }
      labels.set(normalizedVariable, label);
    }
    return labels;
  }, [riskDetail]);

  function resolveActionFactorLabel(rawFactor: string): string {
    return resolveFactorLabel(rawFactor, factorLabelByVariable);
  }

  const backToListPath =
    datasetId !== null
      ? `/datasets/${datasetId}/employees${fromEmployeesSearch}`
      : "/datasets";
  const formattedModelVersion = riskDetail
    ? formatModelVersion(riskDetail.model_version)
    : null;

  const activePlansCount = recommendations.filter(
    (rec) => rec.status !== "descartado",
  ).length;
  const discardedPlansCount = recommendations.length - activePlansCount;
  const visibleRecommendations = useMemo(() => {
    if (planFilter === "activos") {
      return recommendations.filter((rec) => rec.status !== "descartado");
    }
    if (planFilter === "descartados") {
      return recommendations.filter((rec) => rec.status === "descartado");
    }
    return recommendations;
  }, [recommendations, planFilter]);

  return (
    <div className="space-y-6">
      <PageHeader
        backTo={backToListPath}
        backLabel="Volver a la lista de empleados"
        backState={backState}
        title={
          employeeId !== null ? `Colaborador EMP-${employeeId}` : "Detalle del colaborador"
        }
        badge={
          riskDetail ? (
            <Badge variant={riskDetail.at_risk ? "alto" : "bajo"}>
              {riskDetail.at_risk ? "Riesgo elevado" : "Riesgo bajo"}
            </Badge>
          ) : undefined
        }
        description={
          datasetId !== null
            ? [
                riskDetail?.department?.trim(),
                riskDetail?.job_role?.trim(),
                `Carga #${datasetId}`,
                formattedModelVersion ? `Modelo ${formattedModelVersion}` : null,
              ]
                .filter(Boolean)
                .join(" · ")
            : undefined
        }
        actions={
          employeeId !== null ? (
            <Link
              to={`/historial?employee_id=${employeeId}`}
              className="inline-flex items-center gap-1.5 rounded-control border border-line bg-surface px-3 py-2 text-xs font-medium text-ink shadow-button transition-all hover:border-brand/35 hover:bg-canvas hover:text-brand dark:hover:border-brand-400/40 dark:hover:text-brand-300"
            >
              <History aria-hidden="true" className="h-4 w-4 text-muted" />
              Ver historial
            </Link>
          ) : undefined
        }
      />

      {/* Carga de riesgo con skeleton estructurado */}
      {riskLoading && (
        <div role="status" aria-live="polite" className="space-y-6">
          <Card className="flex items-center gap-3 text-sm text-muted">
            <Spinner size="sm" className="text-brand dark:text-brand-300" />
            Cargando análisis de riesgo y factores explicativos…
          </Card>
          <div aria-hidden="true" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((idx) => (
              <Card key={idx} padding="md" className="animate-pulse space-y-3 motion-reduce:animate-none">
                <div className="flex items-center justify-between">
                  <div className="h-3.5 w-28 rounded bg-line/80" />
                  <div className="h-9 w-9 rounded-xl bg-line/60" />
                </div>
                <div className="h-8 w-20 rounded bg-line/80" />
                <div className="h-3 w-36 rounded bg-line/60" />
              </Card>
            ))}
          </div>
          <Card aria-hidden="true" padding="md" className="animate-pulse space-y-4 motion-reduce:animate-none">
            <div className="h-4 w-52 rounded bg-line/80" />
            <div className="h-52 w-full rounded-xl bg-line/50" />
          </Card>
        </div>
      )}

      {/* Error de riesgo */}
      {!riskLoading && riskError && (
        <Alert
          variant="error"
          actions={
            paramsValid ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void loadRisk(employeeId, datasetId)}
              >
                Reintentar
              </Button>
            ) : undefined
          }
        >
          {riskError}
        </Alert>
      )}

      {/* Detalle de riesgo + gráfico SHAP */}
      {!riskLoading && !riskError && riskDetail && (
        <>
          {/* Tira de tarjetas ejecutivas estilo Home */}
          <div
            aria-label="Indicadores del colaborador"
            className="stagger-kpi grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            <Card
              as="article"
              padding="md"
              className={[
                "flex flex-col justify-between hover:shadow-card-hover",
                riskDetail.at_risk
                  ? "border-risk-high/20 bg-gradient-to-br from-surface via-surface to-risk-high-soft/45"
                  : "",
              ].join(" ")}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-label text-muted">Probabilidad estimada de renuncia</p>
                <span
                  aria-hidden="true"
                  className={[
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                    riskDetail.at_risk
                      ? "bg-risk-high-soft text-risk-high ring-1 ring-risk-high/15"
                      : "bg-brand-soft text-brand dark:text-brand-300",
                  ].join(" ")}
                >
                  <Activity strokeWidth={1.75} className="h-4 w-4" />
                </span>
              </div>
              <p
                className={[
                  "mt-3 font-sans text-3xl font-semibold tracking-tight tabular-nums",
                  riskDetail.at_risk ? "text-risk-high" : "text-ink",
                ].join(" ")}
              >
                {formatPercent1(riskDetail.probability)}
              </p>
              <p className="mt-2 text-xs text-muted">Estimación individual del modelo</p>
            </Card>

            <Card
              as="article"
              padding="md"
              className="flex flex-col justify-between hover:shadow-card-hover"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-label text-muted">Umbral de alerta</p>
                <span
                  aria-hidden="true"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-canvas text-muted ring-1 ring-line"
                >
                  <SlidersHorizontal strokeWidth={1.75} className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-3 font-sans text-3xl font-semibold tracking-tight tabular-nums text-ink">
                {formatPercent1(riskDetail.threshold)}
              </p>
              <div className="mt-2 space-y-0.5 text-xs tabular-nums text-muted">
                <p>Valor de corte: {riskDetail.threshold.toFixed(2)}</p>
                {typeof riskDetail.high_risk_threshold === "number" && (
                  <p>Prioridad alta: ≥ {riskDetail.high_risk_threshold.toFixed(2)}</p>
                )}
              </div>
            </Card>

            <Card
              as="article"
              padding="md"
              className="flex flex-col justify-between hover:shadow-card-hover"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-label text-muted">Estado</p>
                <span
                  aria-hidden="true"
                  className={[
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                    riskDetail.at_risk
                      ? "bg-risk-high-soft text-risk-high"
                      : "bg-risk-low-soft text-risk-low",
                  ].join(" ")}
                >
                  {riskDetail.at_risk ? (
                    <ShieldAlert strokeWidth={1.75} className="h-4 w-4" />
                  ) : (
                    <ShieldCheck strokeWidth={1.75} className="h-4 w-4" />
                  )}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <Badge variant={riskDetail.at_risk ? "alto" : "bajo"}>
                  {riskDetail.at_risk ? "Riesgo elevado" : "Riesgo bajo"}
                </Badge>
                {riskDetail.at_risk && riskDetail.risk_level === "alto" && (
                  <Badge variant="alto">Prioridad alta</Badge>
                )}
                {riskDetail.at_risk && riskDetail.risk_level === "medio" && (
                  <Badge variant="medio">Prioridad media</Badge>
                )}
                {riskDetail.confidence && (
                  <Badge
                    variant={
                      riskDetail.confidence === "alta"
                        ? "marca"
                        : riskDetail.confidence === "baja"
                          ? "medio"
                          : "neutro"
                    }
                    title="Confianza calculada por margen respecto al umbral (|p - umbral|). Estimación estadística no calibrada."
                  >
                    Confianza {riskDetail.confidence}
                  </Badge>
                )}
              </div>
              <p className="mt-2 text-xs text-muted">
                {riskDetail.at_risk
                  ? "Igual o superior al umbral configurado"
                  : "Por debajo del umbral configurado"}
              </p>
            </Card>

            <Card
              as="article"
              padding="md"
              className="flex flex-col justify-between hover:shadow-card-hover"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-label text-muted">Versión del modelo</p>
                <span
                  aria-hidden="true"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand dark:text-brand-300"
                >
                  <Cpu strokeWidth={1.75} className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-3 font-sans text-3xl font-semibold tracking-tight tabular-nums text-ink">
                {formattedModelVersion}
              </p>
              <p className="mt-2 text-xs tabular-nums text-muted">
                Carga #{riskDetail.dataset_id}
              </p>
            </Card>
          </div>

          {/* Barra sobria de probabilidad frente al umbral */}
          <Card as="section" padding="md" aria-labelledby="risk-summary-heading">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="risk-summary-heading" className="text-section-title text-ink">
                Evaluación de riesgo
              </h3>
              <div className="flex flex-wrap items-center gap-4 text-xs text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={[
                      "inline-block h-2 w-4 rounded-full",
                      riskDetail.at_risk ? "bg-risk-high" : "bg-risk-low",
                    ].join(" ")}
                  />
                  Probabilidad estimada
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="inline-block h-3.5 w-0.5 rounded-full bg-ink"
                  />
                  Umbral de alerta
                </span>
              </div>
            </div>

            <div className="mt-5">
              <RiskProbabilityBar
                probability={riskDetail.probability}
                threshold={riskDetail.threshold}
                atRisk={riskDetail.at_risk}
              />
            </div>

            <p className="mt-3 border-t border-line pt-3 text-xs text-muted">
              La marca oscura sobre la barra señala el umbral de riesgo. Esta estimación es
              estadística y sirve como apoyo para la decisión de RR. HH.
            </p>
          </Card>

          {/* Tarjeta SHAP con Recharts */}
          <Card as="section" padding="md" aria-labelledby="shap-factors-heading">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 id="shap-factors-heading" className="text-section-title text-ink">
                  Factores principales (SHAP)
                </h3>
                <p className="mt-0.5 text-xs text-muted">
                  Contribución de los 5 factores más influyentes en puntos de probabilidad.
                </p>
              </div>

              {/* Leyenda accesible (color + texto) */}
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-shap-pos">
                  <span
                    aria-hidden="true"
                    className="inline-block h-2.5 w-2.5 rounded-[2px] bg-shap-pos"
                  />
                  + Aumenta el riesgo
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-shap-neg">
                  <span
                    aria-hidden="true"
                    className="inline-block h-2.5 w-2.5 rounded-[2px] bg-shap-neg"
                  />
                  − Reduce el riesgo
                </span>
              </div>
            </div>

            {shapChartData.length === 0 ? (
              <p className="mt-5 rounded-control border border-dashed border-line bg-canvas p-4 text-sm text-muted">
                No se encontraron factores explicativos para este colaborador.
              </p>
            ) : (
              <>
                <div
                  className="mt-5 h-64 w-full"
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
                        strokeDasharray="2 3"
                        stroke={chartGridStroke}
                        strokeOpacity={0.85}
                        horizontal={false}
                      />
                      <XAxis
                        type="number"
                        domain={shapAxis.domain}
                        ticks={shapAxis.ticks}
                        tickFormatter={(value: number) =>
                          `${value > 0 ? "+" : ""}${value.toFixed(0)}`
                        }
                        axisLine={chartAxisLine}
                        tickLine={false}
                        tick={chartAxisTick}
                      />
                      <YAxis
                        type="category"
                        dataKey="factor"
                        width={isCompact ? 116 : 170}
                        tickFormatter={
                          isCompact
                            ? (value: string) => truncateAxisLabel(String(value), 15)
                            : undefined
                        }
                        axisLine={false}
                        tickLine={false}
                        tick={chartAxisTick}
                      />
                      <ReferenceLine x={0} stroke={chartZeroStroke} strokeWidth={1.5} />
                      <Tooltip
                        cursor={{ fill: chartCursorFill, opacity: 0.8 }}
                        content={<ShapTooltip />}
                      />
                      <Bar dataKey="impactoPuntos" radius={[5, 5, 5, 5]} barSize={22}>
                        {shapChartData.map((entry) => (
                          <Cell
                            key={entry.variable}
                            fill={
                              entry.neutro
                                ? shapNeutralFill
                                : entry.aumenta
                                  ? shapPosFill
                                  : shapNegFill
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
                  className="mt-4 divide-y divide-line rounded-control border border-line bg-canvas/50"
                >
                  {shapChartData.map((item) => (
                    <li
                      key={item.variable}
                      className="flex flex-col gap-2 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink">{item.factor}</span>
                        <span className="text-muted">Valor: {item.valorTexto}</span>
                        <Badge variant={item.actionable ? "marca" : "neutro"}>
                          {item.actionable ? "Accionable" : "Contexto"}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <span
                          className={[
                            "inline-flex items-center whitespace-nowrap rounded-badge border px-2 py-0.5 text-xs font-medium leading-5",
                            item.neutro
                              ? "border-line bg-surface text-muted"
                              : item.aumenta
                                ? "border-shap-pos/25 bg-risk-high-soft text-shap-pos"
                                : "border-shap-neg/25 bg-brand-soft text-shap-neg",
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
          </Card>

          {/* Sección Plan de retención */}
          <Card as="section" padding="md" aria-labelledby="retention-plan-heading">
            <div className="flex flex-col gap-3 border-b border-line pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 id="retention-plan-heading" className="text-section-title text-ink">
                  Plan de retención
                </h3>
                <p className="mt-0.5 text-sm text-muted">
                  Recomendaciones sugeridas con IA a partir de los factores accionables del
                  colaborador.
                </p>
              </div>

              {riskDetail.at_risk && (
                <Button
                  variant="primary"
                  size="md"
                  loading={generating}
                  onClick={() => void handleGeneratePlan()}
                  className="no-print shrink-0"
                >
                  {generating ? "Generando plan…" : "Generar plan"}
                </Button>
              )}
            </div>

            {!riskDetail.at_risk && (
              <Alert variant="info" role="note" className="mt-4">
                La probabilidad estimada está por debajo del umbral de riesgo (
                {formatPercent1(riskDetail.threshold)}), por lo que no se requiere generar un
                nuevo plan de retención.
              </Alert>
            )}

            {/* Indicador de espera para llamada al LLM (hasta 1 minuto) */}
            {generating && (
              <div
                role="status"
                aria-live="polite"
                className="mt-4 flex items-center gap-3 rounded-control border border-brand/20 bg-brand-soft px-4 py-3 text-sm font-medium text-brand"
              >
                <Spinner size="sm" className="text-brand" />
                <span>Generando plan, puede tardar hasta un minuto</span>
              </div>
            )}

            {generateSuccess && (
              <Alert variant="success" className="mt-4">
                {generateSuccess}
              </Alert>
            )}

            {generateError && (
              <Alert variant="error" className="mt-4">
                {generateError}
              </Alert>
            )}

            {/* Historial de planes generados */}
            <div className="mt-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h4 className="text-base font-semibold text-ink">
                  Planes generados ({recommendations.length})
                </h4>
                {!recsLoading && !recsError && recommendations.length > 0 && (
                  <div className="no-print flex flex-wrap items-center gap-2.5">
                    {discardedPlansCount > 0 && (
                      <div
                        role="group"
                        aria-label="Filtrar planes por estado"
                        className="inline-flex items-center rounded-control border border-line bg-canvas p-0.5 text-xs"
                      >
                        {(
                          [
                            { id: "todos", label: `Todos (${recommendations.length})` },
                            { id: "activos", label: `Activos (${activePlansCount})` },
                            {
                              id: "descartados",
                              label: `Descartados (${discardedPlansCount})`,
                            },
                          ] as const
                        ).map((opt) => {
                          const selected = planFilter === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => setPlanFilter(opt.id)}
                              className={[
                                "rounded-[6px] px-2.5 py-1 font-medium transition-colors",
                                selected
                                  ? "bg-brand text-brand-ink"
                                  : "text-muted hover:text-ink",
                              ].join(" ")}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => window.print()}
                    >
                      <Printer
                        aria-hidden="true"
                        strokeWidth={1.5}
                        className="h-3.5 w-3.5 text-muted"
                      />
                      Imprimir
                    </Button>
                  </div>
                )}
              </div>

              {recsLoading && (
                <div
                  role="status"
                  aria-live="polite"
                  className="mt-3 flex items-center gap-3 rounded-control border border-line bg-canvas px-4 py-5 text-sm text-muted"
                >
                  <Spinner size="sm" className="text-brand" />
                  Cargando planes anteriores…
                </div>
              )}

              {!recsLoading && recsError && (
                <Alert
                  variant="error"
                  className="mt-3"
                  actions={
                    paramsValid ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void loadRecommendations(employeeId, datasetId)}
                      >
                        Reintentar
                      </Button>
                    ) : undefined
                  }
                >
                  {recsError}
                </Alert>
              )}

              {!recsLoading && !recsError && recommendations.length === 0 && (
                <EmptyState
                  icon={
                    <ClipboardList
                      aria-hidden="true"
                      strokeWidth={1.5}
                      className="h-5 w-5"
                    />
                  }
                  title="Aún no hay planes de retención registrados"
                  description={
                    riskDetail.at_risk
                      ? 'Usa el botón "Generar plan" para crear una propuesta basada en los factores accionables.'
                      : "Este colaborador no cuenta con planes previos en esta carga."
                  }
                  className="mt-4"
                />
              )}

              {!recsLoading && !recsError && recommendations.length > 0 && (
                visibleRecommendations.length === 0 ? (
                  <div className="mt-4 rounded-card border border-dashed border-line bg-canvas/50 px-5 py-6 text-center text-sm text-muted">
                    No hay planes en esta categoría.{" "}
                    <button
                      type="button"
                      onClick={() => setPlanFilter("todos")}
                      className="font-medium text-brand hover:underline dark:text-brand-300"
                    >
                      Ver todos los planes
                    </button>
                  </div>
                ) : (
                <div className="mt-4 space-y-5">
                  {visibleRecommendations.map((rec) => {
                    const meta = statusMeta(rec.status);
                    const draft = commentDrafts[rec.id] ?? rec.comment ?? "";
                    const trimmedLen = draft.trim().length;
                    const commentValidationError = commentErrors[rec.id];
                    const isUpdating = Boolean(updatingIds[rec.id]);
                    const isDeleting = Boolean(deletingPlanIds[rec.id]);
                    const isConfirmingDelete = confirmingDeletePlanId === rec.id;
                    const deleteErr = deletePlanErrors[rec.id];
                    const patchError = updateErrors[rec.id];
                    const patchSuccessMsg = updateSuccess[rec.id];
                    const commentInputId = `rec-comment-${rec.id}`;
                    const isDiscardedCollapsed =
                      rec.status === "descartado" && !expandedDiscardedIds[rec.id];

                    if (isDiscardedCollapsed) {
                      return (
                        <Card
                          as="article"
                          padding="sm"
                          key={rec.id}
                          aria-label={`Plan de retención #${rec.id}`}
                          className="border-line/80 bg-canvas/55 opacity-90 transition-opacity hover:opacity-100"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge variant={meta.variant}>{meta.label}</Badge>
                                <Badge
                                  variant={rec.nivel_riesgo === "alto" ? "alto" : "medio"}
                                >
                                  Riesgo {rec.nivel_riesgo}
                                </Badge>
                                <span className="text-xs tabular-nums text-muted">
                                  Generado el {formatDateTime(rec.created_at)}
                                </span>
                              </div>
                              <p className="truncate text-xs text-muted">
                                {rec.comment
                                  ? `Motivo registrado: ${rec.comment}`
                                  : rec.resumen}
                              </p>
                            </div>

                            <div className="no-print flex flex-wrap items-center gap-2">
                              {isConfirmingDelete ? (
                                <div
                                  role="group"
                                  aria-label={`Confirmar eliminación del plan #${rec.id}`}
                                  className="inline-flex flex-wrap items-center gap-2"
                                >
                                  <span className="text-xs font-medium text-risk-high">
                                    ¿Eliminar plan?
                                  </span>
                                  <Button
                                    variant="danger"
                                    size="sm"
                                    loading={isDeleting}
                                    onClick={() => void handleDeletePlan(rec.id)}
                                  >
                                    {isDeleting ? "Eliminando…" : "Confirmar"}
                                  </Button>
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled={isDeleting}
                                    onClick={() => setConfirmingDeletePlanId(null)}
                                  >
                                    Cancelar
                                  </Button>
                                </div>
                              ) : (
                                <>
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() =>
                                      setExpandedDiscardedIds((prev) => ({
                                        ...prev,
                                        [rec.id]: true,
                                      }))
                                    }
                                  >
                                    <ChevronDown
                                      aria-hidden="true"
                                      strokeWidth={1.75}
                                      className="h-3.5 w-3.5 text-muted"
                                    />
                                    Ver plan
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={isDeleting}
                                    aria-label={`Eliminar plan #${rec.id}`}
                                    onClick={() => setConfirmingDeletePlanId(rec.id)}
                                    className="text-muted hover:bg-risk-high-soft hover:text-risk-high"
                                  >
                                    <Trash2
                                      aria-hidden="true"
                                      strokeWidth={1.75}
                                      className="h-3.5 w-3.5"
                                    />
                                    Eliminar
                                  </Button>
                                </>
                              )}
                            </div>
                          </div>

                          {patchSuccessMsg && (
                            <Alert variant="success" className="mt-3 py-2 text-xs">
                              {patchSuccessMsg}
                            </Alert>
                          )}

                          {deleteErr && (
                            <Alert variant="error" className="mt-3 py-2 text-xs">
                              {deleteErr}
                            </Alert>
                          )}
                        </Card>
                      );
                    }

                    return (
                      <Card
                        as="article"
                        padding="none"
                        key={rec.id}
                        aria-label={`Plan de retención #${rec.id}`}
                        className="overflow-hidden border-line/90 bg-surface shadow-card"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/80 bg-gradient-to-r from-brand-50/85 via-canvas/45 to-surface px-5 py-3.5 sm:px-6">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={meta.variant}>{meta.label}</Badge>
                            <Badge
                              variant={rec.nivel_riesgo === "alto" ? "alto" : "medio"}
                            >
                              Riesgo {rec.nivel_riesgo}
                            </Badge>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-xs tabular-nums text-muted">
                              Generado el {formatDateTime(rec.created_at)}
                            </p>
                            {rec.status === "descartado" && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() =>
                                  setExpandedDiscardedIds((prev) => ({
                                    ...prev,
                                    [rec.id]: false,
                                  }))
                                }
                                className="no-print text-muted"
                              >
                                <ChevronUp
                                  aria-hidden="true"
                                  strokeWidth={1.75}
                                  className="h-3.5 w-3.5"
                                />
                                Ocultar
                              </Button>
                            )}
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => void handleCopyPlan(rec)}
                              className="no-print"
                            >
                              {copiedPlanId === rec.id ? (
                                <>
                                  <Check
                                    aria-hidden="true"
                                    strokeWidth={1.75}
                                    className="h-3.5 w-3.5 text-risk-low"
                                  />
                                  Copiado
                                </>
                              ) : (
                                <>
                                  <Copy
                                    aria-hidden="true"
                                    strokeWidth={1.5}
                                    className="h-3.5 w-3.5 text-muted"
                                  />
                                  Copiar plan
                                </>
                              )}
                            </Button>
                            {isConfirmingDelete ? (
                              <div
                                role="group"
                                aria-label={`Confirmar eliminación del plan #${rec.id}`}
                                className="no-print inline-flex flex-wrap items-center gap-1.5"
                              >
                                <span className="text-xs font-medium text-risk-high">
                                  ¿Eliminar?
                                </span>
                                <Button
                                  variant="danger"
                                  size="sm"
                                  loading={isDeleting}
                                  onClick={() => void handleDeletePlan(rec.id)}
                                >
                                  {isDeleting ? "Eliminando…" : "Confirmar"}
                                </Button>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={isDeleting}
                                  onClick={() => setConfirmingDeletePlanId(null)}
                                >
                                  Cancelar
                                </Button>
                              </div>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={isUpdating || isDeleting}
                                aria-label={`Eliminar plan #${rec.id}`}
                                title="Eliminar plan permanentemente"
                                onClick={() => setConfirmingDeletePlanId(rec.id)}
                                className="no-print text-muted hover:bg-risk-high-soft hover:text-risk-high"
                              >
                                <Trash2
                                  aria-hidden="true"
                                  strokeWidth={1.75}
                                  className="h-3.5 w-3.5"
                                />
                                Eliminar
                              </Button>
                            )}
                          </div>
                        </div>

                        <div className="p-5 sm:p-6">
                          {deleteErr && (
                            <Alert variant="error" className="no-print mb-4 py-2 text-xs">
                              {deleteErr}
                            </Alert>
                          )}

                          {copyErrorPlanId === rec.id && (
                            <Alert variant="warning" className="no-print mb-4 py-2 text-xs">
                              No se pudo copiar automáticamente al portapapeles en este navegador.
                            </Alert>
                          )}

                          {/* Resumen */}
                          <p className="text-sm leading-relaxed text-ink">
                            {rec.resumen}
                          </p>

                          {/* Acciones sugeridas */}
                          {rec.acciones.length > 0 && (
                            <div className="mt-5 space-y-2.5">
                              <h5 className="text-label text-muted">Acciones sugeridas</h5>
                              <ul className="space-y-3">
                                {rec.acciones.map((action, index) => (
                                  <li
                                    key={`${rec.id}-${action.factor}-${index}`}
                                    className="flex items-start gap-3.5 rounded-xl border border-line/85 bg-canvas/35 p-4 transition-colors hover:border-brand/25 hover:bg-brand-50/30"
                                  >
                                    <span
                                      aria-hidden="true"
                                      className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold tabular-nums text-brand ring-1 ring-brand/15 dark:text-brand-300 dark:ring-brand-400/25"
                                    >
                                      {index + 1}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-sm font-semibold text-ink">
                                          {resolveActionFactorLabel(action.factor)}
                                        </span>
                                        <Badge variant={priorityBadgeVariant(action.prioridad)}>
                                          Prioridad {action.prioridad}
                                        </Badge>
                                        <span className="rounded-full bg-surface px-2.5 py-0.5 text-xs font-medium text-muted ring-1 ring-line">
                                          Plazo: {action.plazo}
                                        </span>
                                      </div>
                                      <p className="mt-1.5 text-sm text-ink">{action.accion}</p>
                                      <p className="mt-1 text-xs leading-relaxed text-muted">
                                        {action.justificacion}
                                      </p>
                                    </div>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {/* Advertencias */}
                          {rec.advertencias.length > 0 && (
                            <Alert
                              variant="info"
                              role="note"
                              title="Advertencias"
                              className="mt-4"
                            >
                              <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-ink">
                                {rec.advertencias.map((warning, idx) => (
                                  <li key={`${rec.id}-warn-${idx}`}>{warning}</li>
                                ))}
                              </ul>
                            </Alert>
                          )}

                          {/* Comentario guardado (si existe) */}
                          {rec.comment && (
                            <div className="mt-4 rounded-xl border border-brand/20 bg-brand-soft/50 px-4 py-3 text-xs text-ink dark:border-brand-400/25">
                              <span className="font-semibold text-brand dark:text-brand-300">
                                Comentario registrado:{" "}
                              </span>
                              <span>{rec.comment}</span>
                            </div>
                          )}

                          {/* Seguimiento: comentario opcional + botones */}
                          <div className="no-print mt-5 border-t border-line/80 pt-4">
                            <label
                              htmlFor={commentInputId}
                              className="block text-label text-ink"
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
                              className="mt-1.5 block w-full rounded-control border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted/75 shadow-button transition-colors hover:border-brand/40 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
                            />
                            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span
                                className={
                                  trimmedLen > MAX_COMMENT_LENGTH
                                    ? "font-semibold tabular-nums text-risk-high"
                                    : "tabular-nums text-muted"
                                }
                              >
                                {trimmedLen} / {MAX_COMMENT_LENGTH} caracteres
                              </span>
                              <span className="text-muted">
                                Modelo: {rec.llm_model} · {rec.prompt_version}
                              </span>
                            </div>

                            {commentValidationError && (
                              <Alert variant="error" className="mt-2.5 py-2 text-xs">
                                {commentValidationError}
                              </Alert>
                            )}

                            {patchError && (
                              <Alert variant="error" className="mt-2.5 py-2 text-xs">
                                {patchError}
                              </Alert>
                            )}

                            {patchSuccessMsg && (
                              <Alert variant="success" className="mt-2.5 py-2 text-xs">
                                {patchSuccessMsg}
                              </Alert>
                            )}

                            <div className="mt-3 flex flex-wrap items-center gap-2">
                              <Button
                                variant={rec.status === "aplicado" ? "outline" : "primary"}
                                size="sm"
                                aria-pressed={rec.status === "aplicado"}
                                loading={isUpdating}
                                onClick={() => void handleUpdateRecommendation(rec, "aplicado")}
                              >
                                {!isUpdating && rec.status === "aplicado" && (
                                  <Check
                                    aria-hidden="true"
                                    strokeWidth={1.75}
                                    className="h-3.5 w-3.5 text-risk-low"
                                  />
                                )}
                                {isUpdating ? "Guardando…" : "Marcar como aplicado"}
                              </Button>
                              <Button
                                variant={rec.status === "descartado" ? "outline" : "secondary"}
                                size="sm"
                                aria-pressed={rec.status === "descartado"}
                                disabled={isUpdating}
                                title="Marca el plan como no aplicado conservándolo en el historial para trazabilidad"
                                onClick={() =>
                                  void handleUpdateRecommendation(rec, "descartado")
                                }
                              >
                                {rec.status === "descartado" && (
                                  <Check
                                    aria-hidden="true"
                                    strokeWidth={1.75}
                                    className="h-3.5 w-3.5"
                                  />
                                )}
                                Descartar
                              </Button>
                            </div>
                          </div>
                        </div>
                      </Card>
                    );
                  })}
                </div>
                )
              )}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
