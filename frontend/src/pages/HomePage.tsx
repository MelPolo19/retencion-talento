import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Cpu,
  FileSpreadsheet,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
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
  type DatasetListItem,
  type EmployeeListItem,
  type ModelInfoResponse,
} from "../api";
import {
  Alert,
  AnimatedNumber,
  Badge,
  Button,
  buttonClasses,
  Card,
  EmptyState,
  PageHeader,
  ProbabilityBar,
  Spinner,
  useToast,
} from "../components/ui";
import {
  buildDepartmentChartAriaLabel,
  buildDepartmentRiskSummary,
  buildHistogramAriaLabel,
  buildProbabilityHistogram,
  computeDashboardKpis,
  formatModelVariant,
  formatModelVersion,
  getThresholdBinLabel,
  getTopRiskEmployees,
  hasPendingPredictions,
  sortDatasetsByNewest,
  type DepartmentRiskStat,
  type ProbabilityBin,
} from "../utils/dashboard";
import { formatDateTime, formatPercent1 } from "../utils/format";
import { truncateAxisLabel, useIsCompactScreen } from "../utils/useIsCompactScreen";
import { useTheme } from "../theme/ThemeContext";

const TOP_RISK_LIMIT = 10;
const CHART_FONT_FAMILY = '"Inter Variable", "Inter", system-ui, sans-serif';

function formatDatasetOptionLabel(dataset: DatasetListItem): string {
  return `${dataset.filename} (${dataset.rows} filas · ${formatDateTime(dataset.created_at)})`;
}

interface HistogramTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: ProbabilityBin }>;
  threshold: number | null;
}

function HistogramTooltip({ active, payload, threshold }: HistogramTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const bin = payload[0]?.payload;
  if (!bin) {
    return null;
  }

  return (
    <div className="rounded-xl border border-line/90 bg-surface/95 px-3.5 py-2.5 text-xs shadow-tooltip backdrop-blur-sm">
      <p className="font-semibold text-ink">Tramo {bin.label}</p>
      <p className="mt-1 text-ink">
        Total: <span className="font-semibold tabular-nums">{bin.count}</span>{" "}
        {bin.count === 1 ? "empleado" : "empleados"}
      </p>
      <p className="mt-0.5 text-risk-high">
        Riesgo elevado: <span className="font-semibold tabular-nums">{bin.atRiskCount}</span>
      </p>
      <p className="mt-0.5 text-risk-low">
        Riesgo bajo: <span className="font-semibold tabular-nums">{bin.lowRiskCount}</span>
      </p>
      {bin.containsThreshold && threshold !== null && (
        <p className="mt-1.5 border-t border-line pt-1.5 font-medium text-muted">
          Incluye el umbral del modelo ({formatPercent1(threshold)})
        </p>
      )}
    </div>
  );
}

interface DepartmentTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: DepartmentRiskStat }>;
}

function DepartmentTooltip({ active, payload }: DepartmentTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const stat = payload[0]?.payload;
  if (!stat) {
    return null;
  }

  return (
    <div className="rounded-xl border border-line/90 bg-surface/95 px-3.5 py-2.5 text-xs shadow-tooltip backdrop-blur-sm">
      <p className="font-semibold text-ink">{stat.department}</p>
      <p className="mt-1 text-risk-high">
        Riesgo elevado:{" "}
        <span className="font-semibold tabular-nums">{stat.atRiskCount}</span> de{" "}
        <span className="font-semibold tabular-nums">{stat.total}</span> (
        <span className="font-semibold tabular-nums">{formatPercent1(stat.atRiskRate)}</span>)
      </p>
      <p className="mt-0.5 text-risk-low">
        Riesgo bajo: <span className="font-semibold tabular-nums">{stat.lowRiskCount}</span>
      </p>
    </div>
  );
}

export function HomePage() {
  // Estado de la lista de cargas (GET /datasets)
  const [datasets, setDatasets] = useState<DatasetListItem[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<number | null>(null);
  const [datasetsLoading, setDatasetsLoading] = useState(true);
  const [datasetsError, setDatasetsError] = useState<string | null>(null);

  // Estado de los datos del panel para la carga seleccionada
  const [employees, setEmployees] = useState<EmployeeListItem[]>([]);
  const [modelInfo, setModelInfo] = useState<ModelInfoResponse | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [predicting, setPredicting] = useState(false);
  const [predictError, setPredictError] = useState<string | null>(null);

  const datasetsAbortRef = useRef<AbortController | null>(null);
  const dashboardAbortRef = useRef<AbortController | null>(null);
  const predictAbortRef = useRef<AbortController | null>(null);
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
  const chartRefLineStroke = isDark ? "#94a3b8" : "#475569";
  const chartRefLabelFill = isDark ? "#f1f5f9" : "#0f172a";

  const loadDatasets = useCallback(async () => {
    datasetsAbortRef.current?.abort();
    const controller = new AbortController();
    datasetsAbortRef.current = controller;

    setDatasetsLoading(true);
    setDatasetsError(null);

    try {
      const items = await api.listDatasets({ signal: controller.signal });
      if (controller.signal.aborted) {
        return;
      }

      const sorted = sortDatasetsByNewest(items);
      setDatasets(sorted);
      setSelectedDatasetId((currentId) => {
        if (sorted.length === 0) {
          return null;
        }
        if (currentId !== null && sorted.some((dataset) => dataset.id === currentId)) {
          return currentId;
        }
        return sorted[0].id;
      });
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      if (isApiError(err)) {
        setDatasetsError(err.detail);
      } else {
        setDatasetsError("No se pudieron cargar las cargas registradas. Inténtalo nuevamente.");
      }
    } finally {
      if (datasetsAbortRef.current === controller) {
        setDatasetsLoading(false);
      }
    }
  }, []);

  const loadDashboardData = useCallback(async (datasetId: number) => {
    dashboardAbortRef.current?.abort();
    const controller = new AbortController();
    dashboardAbortRef.current = controller;

    setDashboardLoading(true);
    setDashboardError(null);

    try {
      const [employeeItems, info] = await Promise.all([
        api.listDatasetEmployees(
          datasetId,
          { sort: "-probability" },
          { signal: controller.signal },
        ),
        api.getModelInfo({ signal: controller.signal }),
      ]);

      if (controller.signal.aborted) {
        return;
      }

      setEmployees(employeeItems);
      setModelInfo(info);
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      if (isApiError(err)) {
        setDashboardError(err.detail);
      } else {
        setDashboardError(
          "No se pudieron cargar los indicadores del panel de riesgo. Inténtalo nuevamente.",
        );
      }
    } finally {
      if (dashboardAbortRef.current === controller) {
        setDashboardLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadDatasets();
    return () => {
      datasetsAbortRef.current?.abort();
    };
  }, [loadDatasets]);

  useEffect(() => {
    predictAbortRef.current?.abort();
    setPredicting(false);
    setPredictError(null);

    if (selectedDatasetId === null) {
      dashboardAbortRef.current?.abort();
      setEmployees([]);
      setModelInfo(null);
      setDashboardLoading(false);
      setDashboardError(null);
      return;
    }

    void loadDashboardData(selectedDatasetId);
    return () => {
      dashboardAbortRef.current?.abort();
      predictAbortRef.current?.abort();
    };
  }, [selectedDatasetId, loadDashboardData]);

  async function handleCalculateRisk() {
    if (selectedDatasetId === null || predicting) {
      return;
    }

    predictAbortRef.current?.abort();
    const controller = new AbortController();
    predictAbortRef.current = controller;

    setPredicting(true);
    setPredictError(null);

    try {
      await api.predictDataset(selectedDatasetId, { signal: controller.signal });
      if (controller.signal.aborted) {
        return;
      }
      showToast("Cálculo de riesgo completado.", "success");
      await loadDashboardData(selectedDatasetId);
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      if (isApiError(err)) {
        setPredictError(err.detail);
      } else {
        setPredictError("No se pudo calcular el riesgo de esta carga. Inténtalo nuevamente.");
      }
    } finally {
      if (predictAbortRef.current === controller) {
        setPredicting(false);
      }
    }
  }

  // Cálculos puros memoizados desde utils/dashboard.ts
  const pendingRisk = useMemo(() => hasPendingPredictions(employees), [employees]);

  const kpis = useMemo(
    () => computeDashboardKpis(employees, modelInfo),
    [employees, modelInfo],
  );

  const histogramBins = useMemo(
    () => buildProbabilityHistogram(employees, modelInfo?.threshold ?? null),
    [employees, modelInfo],
  );

  const thresholdBinLabel = useMemo(
    () => getThresholdBinLabel(histogramBins),
    [histogramBins],
  );

  const departmentStats = useMemo(
    () => buildDepartmentRiskSummary(employees),
    [employees],
  );

  const topRiskEmployees = useMemo(
    () => getTopRiskEmployees(employees, TOP_RISK_LIMIT),
    [employees],
  );

  const histogramAriaLabel = useMemo(
    () => buildHistogramAriaLabel(histogramBins, kpis.threshold, kpis.evaluatedEmployees),
    [histogramBins, kpis.threshold, kpis.evaluatedEmployees],
  );

  const departmentAriaLabel = useMemo(
    () => buildDepartmentChartAriaLabel(departmentStats),
    [departmentStats],
  );

  const selectedDataset = useMemo(
    () => datasets.find((dataset) => dataset.id === selectedDatasetId) ?? null,
    [datasets, selectedDatasetId],
  );

  const selectedDatasetLabel = selectedDataset
    ? formatDatasetOptionLabel(selectedDataset)
    : undefined;

  const departmentChartHeight = Math.max(240, departmentStats.length * 48 + 32);

  return (
    <section aria-labelledby="home-heading" className="space-y-6">
      {/* Encabezado y selector de carga */}
      <PageHeader
        headingId="home-heading"
        title="Panel de riesgo de renuncia"
        description="Resumen general de la distribución de riesgo, áreas con mayor concentración de casos y colaboradores prioritarios por carga analizada."
        actions={
          !datasetsLoading && !datasetsError && datasets.length > 0 ? (
            <div className="flex w-full min-w-0 flex-col gap-1 sm:w-72 md:w-80">
              <label
                htmlFor="dashboard-dataset-select"
                className="text-label text-muted"
              >
                Carga analizada
              </label>
              <select
                id="dashboard-dataset-select"
                title={selectedDatasetLabel}
                value={selectedDatasetId ?? ""}
                onChange={(event) => {
                  const nextId = Number(event.target.value);
                  if (Number.isSafeInteger(nextId) && nextId > 0) {
                    setSelectedDatasetId(nextId);
                  }
                }}
                className="w-full min-w-0 truncate rounded-control border border-line bg-surface px-3 py-2 text-sm text-ink transition-colors hover:border-brand/50 focus:border-brand"
              >
                {datasets.map((dataset) => {
                  const optionLabel = formatDatasetOptionLabel(dataset);
                  return (
                    <option key={dataset.id} value={dataset.id} title={optionLabel}>
                      {optionLabel}
                    </option>
                  );
                })}
              </select>
            </div>
          ) : undefined
        }
      />

      {/* Estado de carga inicial de datasets */}
      {datasetsLoading && (
        <Card
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 text-sm text-muted"
        >
          <Spinner size="sm" className="text-brand" />
          Cargando cargas de datos disponibles…
        </Card>
      )}

      {/* Error al cargar lista de datasets */}
      {!datasetsLoading && datasetsError && (
        <Alert
          variant="error"
          actions={
            <Button variant="secondary" size="sm" onClick={() => void loadDatasets()}>
              Reintentar
            </Button>
          }
        >
          {datasetsError}
        </Alert>
      )}

      {/* Estado vacío: sin cargas registradas */}
      {!datasetsLoading && !datasetsError && datasets.length === 0 && (
        <EmptyState
          icon={<FileSpreadsheet aria-hidden="true" strokeWidth={1.5} className="h-5 w-5" />}
          title="No hay cargas de datos registradas todavía"
          description="Para visualizar el panel de riesgo, primero sube un archivo CSV de colaboradores y ejecuta el cálculo de riesgo."
          action={
            <Link to="/datasets" className={buttonClasses({ variant: "primary", size: "md" })}>
              Ir a cargas CSV
              <span aria-hidden="true">→</span>
            </Link>
          }
        />
      )}

      {/* Estado de carga de empleados e información del modelo (skeleton estructurado) */}
      {!datasetsLoading && !datasetsError && selectedDatasetId !== null && dashboardLoading && (
        <div role="status" aria-live="polite" className="space-y-6">
          <Card className="flex items-center gap-3 text-sm text-muted">
            <Spinner size="sm" className="text-brand dark:text-brand-300" />
            Cargando indicadores del panel de riesgo…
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
          <div aria-hidden="true" className="grid gap-6 lg:grid-cols-2">
            {[0, 1].map((idx) => (
              <Card key={idx} padding="md" className="animate-pulse space-y-4 motion-reduce:animate-none">
                <div className="h-4 w-48 rounded bg-line/80" />
                <div className="h-56 w-full rounded-xl bg-line/50" />
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Error al cargar datos del panel */}
      {!datasetsLoading &&
        !datasetsError &&
        selectedDatasetId !== null &&
        !dashboardLoading &&
        dashboardError && (
          <Alert
            variant="error"
            actions={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void loadDashboardData(selectedDatasetId)}
              >
                Reintentar
              </Button>
            }
          >
            {dashboardError}
          </Alert>
        )}

      {/* Carga seleccionada sin registros de empleados */}
      {!datasetsLoading &&
        !datasetsError &&
        selectedDatasetId !== null &&
        !dashboardLoading &&
        !dashboardError &&
        employees.length === 0 && (
          <EmptyState
            icon={<Users aria-hidden="true" strokeWidth={1.5} className="h-5 w-5" />}
            title="Esta carga no contiene colaboradores registrados"
            description="Selecciona otra carga en el selector superior o sube un nuevo archivo CSV para analizar el riesgo de renuncia."
            action={
              <Link to="/datasets" className={buttonClasses({ variant: "primary", size: "md" })}>
                Ir a cargas CSV
                <span aria-hidden="true">→</span>
              </Link>
            }
          />
        )}

      {/* Aviso cuando aún no se ejecutó predict (probability es null) */}
      {!datasetsLoading &&
        !datasetsError &&
        selectedDatasetId !== null &&
        !dashboardLoading &&
        !dashboardError &&
        employees.length > 0 &&
        pendingRisk && (
          <div className="space-y-3">
            <Alert
              variant="warning"
              title="El riesgo de renuncia aún no ha sido calculado para esta carga"
              className="items-center p-5"
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    size="md"
                    loading={predicting}
                    onClick={() => void handleCalculateRisk()}
                  >
                    {predicting ? "Calculando riesgo…" : "Calcular riesgo ahora"}
                  </Button>
                  <Link
                    to="/datasets"
                    className={buttonClasses({ variant: "secondary", size: "md" })}
                  >
                    Calcular riesgo en cargas CSV
                    <span aria-hidden="true">→</span>
                  </Link>
                </div>
              }
            >
              {selectedDataset ? `La carga "${selectedDataset.filename}"` : "Esta carga"} tiene{" "}
              {employees.length}{" "}
              {employees.length === 1 ? "empleado registrado" : "empleados registrados"}, pero
              todavía no se ha ejecutado el modelo predictivo. Puedes calcular el riesgo ahora
              mismo o gestionarlo desde la sección de cargas CSV.
            </Alert>
            {predictError && <Alert variant="error">{predictError}</Alert>}
          </div>
        )}

      {/* Panel completo cuando existen predicciones */}
      {!datasetsLoading &&
        !datasetsError &&
        selectedDatasetId !== null &&
        !dashboardLoading &&
        !dashboardError &&
        employees.length > 0 &&
        !pendingRisk && (
          <>
            {/* Tarjetas de indicadores */}
            <div
              aria-label="Indicadores principales"
              className="stagger-kpi grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
            >
              <Card
                as="article"
                padding="md"
                className="flex flex-col justify-between hover:shadow-card-hover"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-label text-muted">Total de empleados</p>
                  <span
                    aria-hidden="true"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand dark:text-brand-300"
                  >
                    <Users strokeWidth={1.75} className="h-4 w-4" />
                  </span>
                </div>
                <p className="mt-3 font-sans text-3xl font-semibold tracking-tight tabular-nums text-ink">
                  <AnimatedNumber value={kpis.totalEmployees} />
                </p>
                <p className="mt-2 text-xs text-muted">
                  Colaboradores evaluados en la carga
                </p>
              </Card>

              <Card
                as="article"
                padding="md"
                className="flex flex-col justify-between border-risk-high/20 bg-gradient-to-br from-surface via-surface to-risk-high-soft/45 hover:shadow-card-hover"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-label text-muted">Empleados en riesgo</p>
                  <span
                    aria-hidden="true"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-risk-high-soft text-risk-high ring-1 ring-risk-high/15"
                  >
                    <AlertTriangle strokeWidth={1.75} className="h-4 w-4" />
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-baseline gap-1.5">
                    <p className="font-sans text-3xl font-semibold tracking-tight tabular-nums text-risk-high">
                      <AnimatedNumber value={kpis.atRiskCount} />
                    </p>
                    <span className="text-sm font-medium tabular-nums text-muted">
                      (
                      <AnimatedNumber
                        value={kpis.atRiskRate}
                        format={formatPercent1}
                      />
                      )
                    </span>
                  </div>
                  <Badge variant="alto">Riesgo elevado</Badge>
                </div>
                <div className="mt-2.5 space-y-1.5">
                  <div
                    aria-hidden="true"
                    className="h-1.5 w-full overflow-hidden rounded-full bg-risk-high/15"
                  >
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#dc2626] to-risk-high transition-all duration-300"
                      style={{
                        width: `${Math.max(0, Math.min(100, kpis.atRiskRate * 100))}%`,
                      }}
                    />
                  </div>
                  <p className="text-xs text-muted">
                    Riesgo bajo: {kpis.lowRiskCount} colaboradores
                  </p>
                </div>
              </Card>

              <Card
                as="article"
                padding="md"
                className="flex flex-col justify-between hover:shadow-card-hover"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-label text-muted">Umbral del modelo</p>
                  <span
                    aria-hidden="true"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-canvas text-muted ring-1 ring-line"
                  >
                    <SlidersHorizontal strokeWidth={1.75} className="h-4 w-4" />
                  </span>
                </div>
                <p className="mt-3 font-sans text-3xl font-semibold tracking-tight tabular-nums text-ink">
                  {kpis.threshold !== null ? formatPercent1(kpis.threshold) : "—"}
                </p>
                <p className="mt-2 text-xs text-muted">
                  {kpis.threshold !== null
                    ? `Valor de corte: ${kpis.threshold.toFixed(2)}`
                    : "Umbral no disponible"}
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
                  {formatModelVersion(kpis.modelVersion)}
                </p>
                <p className="mt-2 text-xs text-muted">
                  {formatModelVariant(modelInfo?.variant)}
                </p>
              </Card>
            </div>

            {/* Gráficos Recharts */}
            <div className="grid gap-6 lg:grid-cols-2">
              {/* Gráfico 1: Distribución de probabilidades en tramos de 5 puntos porcentuales */}
              <Card
                as="section"
                padding="md"
                aria-labelledby="histogram-heading"
                className="flex h-full flex-col"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 id="histogram-heading" className="text-section-title text-ink">
                      Distribución de probabilidades
                    </h3>
                    <p className="mt-0.5 text-xs text-muted">
                      Cantidad de colaboradores por tramo de 5 puntos porcentuales.
                    </p>
                  </div>

                  {/* Leyenda accesible (color + texto) */}
                  <div className="flex flex-wrap items-center gap-4 text-xs text-muted">
                    <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                      <span
                        aria-hidden="true"
                        className="inline-block h-2.5 w-2.5 rounded-[2px] bg-risk-high"
                      />
                      Riesgo elevado
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                      <span
                        aria-hidden="true"
                        className="inline-block h-2.5 w-2.5 rounded-[2px] bg-risk-low"
                      />
                      Riesgo bajo
                    </span>
                  </div>
                </div>

                <div
                  className="mt-5 h-72 w-full flex-1"
                  role="img"
                  aria-label={histogramAriaLabel}
                >
                  <ResponsiveContainer width="100%" height={288}>
                    <BarChart
                      data={histogramBins}
                      margin={{ top: 24, right: 16, left: 0, bottom: 28 }}
                    >
                      <defs>
                        <linearGradient id="homeLowRiskGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#10b981" stopOpacity={0.92} />
                          <stop offset="100%" stopColor="#067647" stopOpacity={0.95} />
                        </linearGradient>
                        <linearGradient id="homeHighRiskGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#dc2626" stopOpacity={0.92} />
                          <stop offset="100%" stopColor="#b42318" stopOpacity={0.96} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid
                        strokeDasharray="2 3"
                        stroke={chartGridStroke}
                        strokeOpacity={0.85}
                        vertical={false}
                      />
                      <XAxis
                        dataKey="label"
                        angle={-40}
                        textAnchor="end"
                        interval={1}
                        height={62}
                        axisLine={chartAxisLine}
                        tickLine={false}
                        tick={chartAxisTick}
                      />
                      <YAxis
                        allowDecimals={false}
                        axisLine={false}
                        tickLine={false}
                        tick={chartAxisTick}
                      />
                      <Tooltip
                        cursor={{ fill: chartCursorFill, opacity: 0.8 }}
                        content={<HistogramTooltip threshold={kpis.threshold} />}
                      />
                      <Bar
                        dataKey="lowRiskCount"
                        stackId="prob"
                        name="Riesgo bajo"
                        fill="url(#homeLowRiskGrad)"
                        radius={[3, 3, 0, 0]}
                      />
                      <Bar
                        dataKey="atRiskCount"
                        stackId="prob"
                        name="Riesgo elevado"
                        fill="url(#homeHighRiskGrad)"
                        radius={[4, 4, 0, 0]}
                      />
                      {thresholdBinLabel !== null && kpis.threshold !== null && (
                        <ReferenceLine
                          x={thresholdBinLabel}
                          stroke={chartRefLineStroke}
                          strokeDasharray="4 4"
                          strokeWidth={1.5}
                          label={{
                            value: `Umbral ${formatPercent1(kpis.threshold)}`,
                            position: "top",
                            fill: chartRefLabelFill,
                            fontSize: 12,
                            fontWeight: 500,
                            fontFamily: CHART_FONT_FAMILY,
                          }}
                        />
                      )}
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <p className="mt-4 border-t border-line pt-3 text-xs text-muted">
                  {kpis.threshold !== null
                    ? `La línea punteada señala el tramo del umbral (${formatPercent1(kpis.threshold)}). Se clasifican como Riesgo elevado quienes igualan o superan dicho corte.`
                    : "Distribución de probabilidades estimadas en tramos de 5 puntos porcentuales."}
                </p>
              </Card>

              {/* Gráfico 2: Empleados en riesgo por departamento */}
              <Card
                as="section"
                padding="md"
                aria-labelledby="department-chart-heading"
                className="flex h-full flex-col"
              >
                <div>
                  <h3 id="department-chart-heading" className="text-section-title text-ink">
                    Riesgo elevado por departamento
                  </h3>
                  <p className="mt-0.5 text-xs text-muted">
                    Cantidad de colaboradores con riesgo elevado y proporción sobre el total de
                    cada departamento.
                  </p>
                </div>

                <div
                  className="mt-5 w-full flex-1"
                  style={{ minHeight: departmentChartHeight }}
                  role="img"
                  aria-label={departmentAriaLabel}
                >
                  <ResponsiveContainer width="100%" height={departmentChartHeight}>
                    <BarChart
                      data={departmentStats}
                      layout="vertical"
                      margin={{ top: 8, right: 24, left: 8, bottom: 8 }}
                    >
                      <defs>
                        <linearGradient id="homeDeptRiskGrad" x1="0" y1="0" x2="1" y2="0">
                          <stop offset="0%" stopColor="#b42318" stopOpacity={0.92} />
                          <stop offset="100%" stopColor="#e11d48" stopOpacity={0.88} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid
                        strokeDasharray="2 3"
                        stroke={chartGridStroke}
                        strokeOpacity={0.85}
                        horizontal={false}
                      />
                      <XAxis
                        type="number"
                        allowDecimals={false}
                        axisLine={chartAxisLine}
                        tickLine={false}
                        tick={chartAxisTick}
                      />
                      <YAxis
                        type="category"
                        dataKey="department"
                        width={isCompact ? 112 : 150}
                        tickFormatter={
                          isCompact
                            ? (value: string) => truncateAxisLabel(String(value), 14)
                            : undefined
                        }
                        axisLine={false}
                        tickLine={false}
                        tick={chartAxisTick}
                      />
                      <Tooltip
                        cursor={{ fill: chartCursorFill, opacity: 0.8 }}
                        content={<DepartmentTooltip />}
                      />
                      <Bar
                        dataKey="atRiskCount"
                        name="Riesgo elevado"
                        fill="url(#homeDeptRiskGrad)"
                        radius={[0, 6, 6, 0]}
                        barSize={22}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                {/* Resumen textual accesible con enlace directo al departamento filtrado */}
                <ul
                  aria-label="Resumen por departamento"
                  className="mt-4 divide-y divide-line rounded-control border border-line bg-canvas/50"
                >
                  {departmentStats.map((stat) => {
                    const deptParams = new URLSearchParams();
                    if (stat.atRiskCount > 0) {
                      deptParams.set("risk", "alto");
                    }
                    deptParams.set("dept", stat.department);
                    const deptHref = `/datasets/${selectedDatasetId}/employees?${deptParams.toString()}`;

                    return (
                      <li key={stat.department}>
                        <Link
                          to={deptHref}
                          state={{
                            datasetFilename: selectedDataset?.filename,
                            threshold: kpis.threshold,
                          }}
                          className="group flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs transition-colors hover:bg-brand-soft/45"
                        >
                          <span className="font-medium text-ink group-hover:text-brand dark:group-hover:text-brand-300">
                            {stat.department}
                          </span>
                          <span className="inline-flex items-center gap-2 tabular-nums text-muted">
                            <span>
                              <span className="font-semibold text-risk-high">
                                {stat.atRiskCount}
                              </span>{" "}
                              en riesgo elevado de {stat.total} (
                              <span className="font-semibold text-ink">
                                {formatPercent1(stat.atRiskRate)}
                              </span>
                              )
                            </span>
                            <span
                              aria-hidden="true"
                              className="text-brand opacity-70 transition-transform group-hover:translate-x-0.5 group-hover:opacity-100 dark:text-brand-300"
                            >
                              →
                            </span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </div>

            {/* Tabla "Mayor riesgo" (top 10) */}
            <Card
              as="section"
              padding="none"
              aria-labelledby="top-risk-heading"
              className="overflow-hidden"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
                <div>
                  <h3 id="top-risk-heading" className="text-section-title text-ink">
                    Mayor riesgo
                  </h3>
                  <p className="mt-0.5 text-xs text-muted">
                    Los {topRiskEmployees.length} colaboradores con mayor probabilidad estimada
                    de renuncia en esta carga.
                  </p>
                </div>

                <Link
                  to={`/datasets/${selectedDatasetId}/employees`}
                  state={{
                    datasetFilename: selectedDataset?.filename,
                    threshold: kpis.threshold,
                  }}
                  className={buttonClasses({ variant: "secondary", size: "sm" })}
                >
                  Ver todos
                  <span aria-hidden="true">→</span>
                </Link>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="sticky top-0 z-10 bg-canvas">
                    <tr className="border-b border-line text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                      <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium sm:px-5">
                        Colaborador
                      </th>
                      <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium sm:px-5">
                        Departamento
                      </th>
                      <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium sm:px-5">
                        Puesto
                      </th>
                      <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium sm:px-5">
                        Probabilidad
                      </th>
                      <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium sm:px-5">
                        Riesgo
                      </th>
                      <th
                        scope="col"
                        className="whitespace-nowrap px-4 py-3 text-right font-medium sm:px-5"
                      >
                        Acción
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {topRiskEmployees.map((employee) => {
                      const probValue = employee.probability ?? 0;
                      const isHighRisk = employee.at_risk === true;

                      return (
                        <tr
                          key={employee.employee_id}
                          className="transition-colors hover:bg-canvas/70"
                        >
                          <td className="whitespace-nowrap px-4 py-3.5 font-semibold tabular-nums text-ink sm:px-5">
                            EMP-{employee.employee_id}
                          </td>
                          <td className="px-4 py-3.5 text-ink sm:px-5">{employee.department}</td>
                          <td className="px-4 py-3.5 text-ink sm:px-5">{employee.job_role}</td>
                          <td className="whitespace-nowrap px-4 py-3.5 sm:px-5">
                            <ProbabilityBar
                              probability={probValue}
                              isHighRisk={isHighRisk}
                              threshold={kpis.threshold}
                            />
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 sm:px-5">
                            {isHighRisk ? (
                              <Badge variant="alto">Riesgo elevado</Badge>
                            ) : (
                              <Badge variant="bajo">Riesgo bajo</Badge>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 text-right sm:px-5">
                            <Link
                              to={`/datasets/${selectedDatasetId}/employees/${employee.employee_id}`}
                              className={buttonClasses({
                                variant: "link",
                                size: "sm",
                              })}
                            >
                              Ver detalle
                              <span aria-hidden="true">→</span>
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}
    </section>
  );
}
