import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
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
  buildDepartmentChartAriaLabel,
  buildDepartmentRiskSummary,
  buildHistogramAriaLabel,
  buildProbabilityHistogram,
  computeDashboardKpis,
  formatModelVersion,
  getThresholdBinLabel,
  getTopRiskEmployees,
  hasPendingPredictions,
  sortDatasetsByNewest,
  type DepartmentRiskStat,
  type ProbabilityBin,
} from "../utils/dashboard";
import { formatDateTime, formatPercent1 } from "../utils/format";

const TOP_RISK_LIMIT = 10;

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
    <div className="rounded-lg border border-line bg-surface p-3 text-xs shadow-md">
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
        <p className="mt-1 border-t border-line pt-1 font-medium text-muted">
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
    <div className="rounded-lg border border-line bg-surface p-3 text-xs shadow-md">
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

  const datasetsAbortRef = useRef<AbortController | null>(null);
  const dashboardAbortRef = useRef<AbortController | null>(null);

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
    };
  }, [selectedDatasetId, loadDashboardData]);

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

  const departmentChartHeight = Math.max(220, departmentStats.length * 48 + 32);

  return (
    <section aria-labelledby="home-heading" className="space-y-6">
      {/* Encabezado y selector de carga */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="home-heading" className="text-2xl font-semibold text-ink">
            Panel de riesgo de renuncia
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Resumen general de la distribución de riesgo, áreas con mayor concentración de casos
            y colaboradores prioritarios por carga analizada.
          </p>
        </div>

        {!datasetsLoading && !datasetsError && datasets.length > 0 && (
          <div className="flex flex-col gap-1 sm:min-w-[280px]">
            <label
              htmlFor="dashboard-dataset-select"
              className="text-xs font-semibold uppercase tracking-wide text-muted"
            >
              Carga analizada
            </label>
            <select
              id="dashboard-dataset-select"
              value={selectedDatasetId ?? ""}
              onChange={(event) => {
                const nextId = Number(event.target.value);
                if (Number.isSafeInteger(nextId) && nextId > 0) {
                  setSelectedDatasetId(nextId);
                }
              }}
              className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink shadow-sm transition-colors hover:border-brand/50"
            >
              {datasets.map((dataset) => (
                <option key={dataset.id} value={dataset.id}>
                  {dataset.filename} ({dataset.rows} filas ·{" "}
                  {formatDateTime(dataset.created_at)})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Estado de carga inicial de datasets */}
      {datasetsLoading && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 rounded-card border border-line bg-surface px-5 py-6 text-sm text-muted shadow-sm"
        >
          <span
            aria-hidden="true"
            className="h-4 w-4 animate-spin rounded-full border-2 border-brand border-t-transparent"
          />
          Cargando cargas de datos disponibles…
        </div>
      )}

      {/* Error al cargar lista de datasets */}
      {!datasetsLoading && datasetsError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-risk-high/30 bg-risk-high-soft px-5 py-4 text-sm text-risk-high"
        >
          <span className="font-medium">{datasetsError}</span>
          <button
            type="button"
            onClick={() => void loadDatasets()}
            className="rounded-lg bg-surface px-3.5 py-1.5 text-xs font-semibold text-risk-high ring-1 ring-risk-high/30 hover:bg-canvas"
          >
            Reintentar
          </button>
        </div>
      )}

      {/* Estado vacío: sin cargas registradas */}
      {!datasetsLoading && !datasetsError && datasets.length === 0 && (
        <div className="rounded-card border border-dashed border-line bg-surface px-6 py-10 text-center shadow-sm">
          <h3 className="text-base font-semibold text-ink">
            No hay cargas de datos registradas todavía
          </h3>
          <p className="mx-auto mt-2 max-w-lg text-sm text-muted">
            Para visualizar el panel de riesgo, primero sube un archivo CSV de colaboradores y
            ejecuta el cálculo de riesgo.
          </p>
          <div className="mt-5">
            <Link
              to="/datasets"
              className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-brand-ink transition-colors hover:bg-brand-hover"
            >
              Ir a cargas CSV
              <span aria-hidden="true">→</span>
            </Link>
          </div>
        </div>
      )}

      {/* Estado de carga de empleados e información del modelo */}
      {!datasetsLoading && !datasetsError && selectedDatasetId !== null && dashboardLoading && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 rounded-card border border-line bg-surface px-5 py-6 text-sm text-muted shadow-sm"
        >
          <span
            aria-hidden="true"
            className="h-4 w-4 animate-spin rounded-full border-2 border-brand border-t-transparent"
          />
          Cargando indicadores del panel de riesgo…
        </div>
      )}

      {/* Error al cargar datos del panel */}
      {!datasetsLoading &&
        !datasetsError &&
        selectedDatasetId !== null &&
        !dashboardLoading &&
        dashboardError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-risk-high/30 bg-risk-high-soft px-5 py-4 text-sm text-risk-high"
          >
            <span className="font-medium">{dashboardError}</span>
            <button
              type="button"
              onClick={() => void loadDashboardData(selectedDatasetId)}
              className="rounded-lg bg-surface px-3.5 py-1.5 text-xs font-semibold text-risk-high ring-1 ring-risk-high/30 hover:bg-canvas"
            >
              Reintentar
            </button>
          </div>
        )}

      {/* Carga seleccionada sin registros de empleados */}
      {!datasetsLoading &&
        !datasetsError &&
        selectedDatasetId !== null &&
        !dashboardLoading &&
        !dashboardError &&
        employees.length === 0 && (
          <div className="rounded-card border border-dashed border-line bg-surface px-6 py-10 text-center shadow-sm">
            <h3 className="text-base font-semibold text-ink">
              Esta carga no contiene colaboradores registrados
            </h3>
            <p className="mx-auto mt-2 max-w-lg text-sm text-muted">
              Selecciona otra carga en el selector superior o sube un nuevo archivo CSV para
              analizar el riesgo de renuncia.
            </p>
            <div className="mt-5">
              <Link
                to="/datasets"
                className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-brand-ink transition-colors hover:bg-brand-hover"
              >
                Ir a cargas CSV
                <span aria-hidden="true">→</span>
              </Link>
            </div>
          </div>
        )}

      {/* Aviso cuando aún no se ejecutó predict (probability es null) */}
      {!datasetsLoading &&
        !datasetsError &&
        selectedDatasetId !== null &&
        !dashboardLoading &&
        !dashboardError &&
        employees.length > 0 &&
        pendingRisk && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-card border border-risk-mid/35 bg-risk-mid-soft p-6 shadow-sm"
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-base font-semibold text-risk-mid">
                  El riesgo de renuncia aún no ha sido calculado para esta carga
                </h3>
                <p className="mt-1 max-w-2xl text-sm text-ink">
                  {selectedDataset ? `La carga "${selectedDataset.filename}"` : "Esta carga"}{" "}
                  tiene {employees.length}{" "}
                  {employees.length === 1 ? "empleado registrado" : "empleados registrados"}, pero
                  todavía no se ha ejecutado el modelo predictivo. Ve a la sección de cargas CSV
                  para calcular el riesgo.
                </p>
              </div>
              <Link
                to="/datasets"
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-brand-ink transition-colors hover:bg-brand-hover"
              >
                Calcular riesgo en cargas CSV
                <span aria-hidden="true">→</span>
              </Link>
            </div>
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
              className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
            >
              <article className="rounded-card border border-line bg-surface p-5 shadow-sm">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Total de empleados
                </p>
                <p className="mt-2 text-3xl font-bold tabular-nums text-ink">
                  {kpis.totalEmployees}
                </p>
                <p className="mt-1 text-xs text-muted">
                  Colaboradores evaluados en la carga
                </p>
              </article>

              <article className="rounded-card border border-line bg-surface p-5 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                    Empleados en riesgo
                  </p>
                  <span className="rounded-full bg-risk-high-soft px-2 py-0.5 text-[11px] font-semibold text-risk-high">
                    Riesgo elevado
                  </span>
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <p className="text-3xl font-bold tabular-nums text-risk-high">
                    {kpis.atRiskCount}
                  </p>
                  <span className="text-sm font-semibold tabular-nums text-ink">
                    ({formatPercent1(kpis.atRiskRate)})
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted">
                  Riesgo bajo: {kpis.lowRiskCount} colaboradores
                </p>
              </article>

              <article className="rounded-card border border-line bg-surface p-5 shadow-sm">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Umbral del modelo
                </p>
                <p className="mt-2 text-3xl font-bold tabular-nums text-ink">
                  {kpis.threshold !== null ? formatPercent1(kpis.threshold) : "—"}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {kpis.threshold !== null
                    ? `Valor de corte: ${kpis.threshold.toFixed(2)}`
                    : "Umbral no disponible"}
                </p>
              </article>

              <article className="rounded-card border border-line bg-surface p-5 shadow-sm">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Versión del modelo
                </p>
                <p className="mt-2 text-3xl font-bold text-brand">
                  {formatModelVersion(kpis.modelVersion)}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {modelInfo?.variant ? modelInfo.variant : "Modelo predictivo activo"}
                </p>
              </article>
            </div>

            {/* Gráficos Recharts */}
            <div className="grid gap-6 lg:grid-cols-2">
              {/* Gráfico 1: Distribución de probabilidades en tramos de 5 puntos porcentuales */}
              <section
                aria-labelledby="histogram-heading"
                className="rounded-card border border-line bg-surface p-5 shadow-sm sm:p-6"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 id="histogram-heading" className="text-lg font-semibold text-ink">
                      Distribución de probabilidades
                    </h3>
                    <p className="text-xs text-muted">
                      Cantidad de colaboradores por tramo de 5 puntos porcentuales.
                    </p>
                  </div>

                  {/* Leyenda accesible (color + texto) */}
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-risk-high">
                      <span
                        aria-hidden="true"
                        className="inline-block h-2.5 w-2.5 rounded-sm bg-risk-high"
                      />
                      Riesgo elevado
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-medium text-risk-low">
                      <span
                        aria-hidden="true"
                        className="inline-block h-2.5 w-2.5 rounded-sm bg-risk-low"
                      />
                      Riesgo bajo
                    </span>
                  </div>
                </div>

                <div
                  className="mt-4 h-72 w-full"
                  role="img"
                  aria-label={histogramAriaLabel}
                >
                  <ResponsiveContainer width="100%" height={288}>
                    <BarChart
                      data={histogramBins}
                      margin={{ top: 24, right: 16, left: 0, bottom: 28 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke="#dde4e8"
                        vertical={false}
                      />
                      <XAxis
                        dataKey="label"
                        angle={-40}
                        textAnchor="end"
                        interval={1}
                        height={56}
                        tick={{ fill: "#5b6b74", fontSize: 11 }}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fill: "#5b6b74", fontSize: 12 }}
                      />
                      <Tooltip content={<HistogramTooltip threshold={kpis.threshold} />} />
                      <Bar
                        dataKey="lowRiskCount"
                        stackId="prob"
                        name="Riesgo bajo"
                        fill="#1f7a56"
                      />
                      <Bar
                        dataKey="atRiskCount"
                        stackId="prob"
                        name="Riesgo elevado"
                        fill="#b4420f"
                        radius={[3, 3, 0, 0]}
                      />
                      {thresholdBinLabel !== null && kpis.threshold !== null && (
                        <ReferenceLine
                          x={thresholdBinLabel}
                          stroke="#14232b"
                          strokeDasharray="4 4"
                          strokeWidth={2}
                          label={{
                            value: `Umbral ${formatPercent1(kpis.threshold)}`,
                            position: "top",
                            fill: "#14232b",
                            fontSize: 11,
                            fontWeight: 600,
                          }}
                        />
                      )}
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <p className="mt-3 text-xs text-muted">
                  {kpis.threshold !== null
                    ? `La línea punteada señala el tramo del umbral (${formatPercent1(kpis.threshold)}). Se clasifican como Riesgo elevado quienes igualan o superan dicho corte.`
                    : "Distribución de probabilidades estimadas en tramos de 5 puntos porcentuales."}
                </p>
              </section>

              {/* Gráfico 2: Empleados en riesgo por departamento */}
              <section
                aria-labelledby="department-chart-heading"
                className="rounded-card border border-line bg-surface p-5 shadow-sm sm:p-6"
              >
                <div>
                  <h3 id="department-chart-heading" className="text-lg font-semibold text-ink">
                    Riesgo elevado por departamento
                  </h3>
                  <p className="text-xs text-muted">
                    Cantidad de colaboradores con riesgo elevado y proporción sobre el total de
                    cada departamento.
                  </p>
                </div>

                <div
                  className="mt-4 w-full"
                  style={{ height: departmentChartHeight }}
                  role="img"
                  aria-label={departmentAriaLabel}
                >
                  <ResponsiveContainer width="100%" height={departmentChartHeight}>
                    <BarChart
                      data={departmentStats}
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
                        allowDecimals={false}
                        tick={{ fill: "#5b6b74", fontSize: 12 }}
                      />
                      <YAxis
                        type="category"
                        dataKey="department"
                        width={150}
                        tick={{ fill: "#14232b", fontSize: 12 }}
                      />
                      <Tooltip content={<DepartmentTooltip />} />
                      <Bar
                        dataKey="atRiskCount"
                        name="Riesgo elevado"
                        fill="#b4420f"
                        radius={[0, 4, 4, 0]}
                        barSize={22}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                {/* Resumen textual accesible con cantidad y porcentaje por departamento */}
                <ul
                  aria-label="Resumen por departamento"
                  className="mt-4 divide-y divide-line rounded-lg border border-line bg-canvas/50"
                >
                  {departmentStats.map((stat) => (
                    <li
                      key={stat.department}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs"
                    >
                      <span className="font-semibold text-ink">{stat.department}</span>
                      <span className="tabular-nums text-muted">
                        <span className="font-semibold text-risk-high">
                          {stat.atRiskCount}
                        </span>{" "}
                        en riesgo elevado de {stat.total} (
                        <span className="font-semibold text-ink">
                          {formatPercent1(stat.atRiskRate)}
                        </span>
                        )
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>

            {/* Tabla "Mayor riesgo" (top 10) */}
            <section
              aria-labelledby="top-risk-heading"
              className="rounded-card border border-line bg-surface p-5 shadow-sm sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
                <div>
                  <h3 id="top-risk-heading" className="text-lg font-semibold text-ink">
                    Mayor riesgo
                  </h3>
                  <p className="text-xs text-muted">
                    Los {topRiskEmployees.length} colaboradores con mayor probabilidad estimada
                    de renuncia en esta carga.
                  </p>
                </div>

                <Link
                  to={`/datasets/${selectedDatasetId}/employees`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-brand bg-surface px-3.5 py-2 text-sm font-semibold text-brand transition-colors hover:bg-brand-soft"
                >
                  Ver todos
                  <span aria-hidden="true">→</span>
                </Link>
              </div>

              <div className="mt-4 overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-line text-xs uppercase tracking-wide text-muted">
                      <th scope="col" className="px-3 py-2.5 font-semibold">
                        Colaborador
                      </th>
                      <th scope="col" className="px-3 py-2.5 font-semibold">
                        Departamento
                      </th>
                      <th scope="col" className="px-3 py-2.5 font-semibold">
                        Puesto
                      </th>
                      <th scope="col" className="px-3 py-2.5 font-semibold">
                        Probabilidad
                      </th>
                      <th scope="col" className="px-3 py-2.5 font-semibold">
                        Riesgo
                      </th>
                      <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                        Acción
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {topRiskEmployees.map((employee) => {
                      const probValue = employee.probability ?? 0;
                      const clampedPct = Math.max(0, Math.min(100, probValue * 100));
                      const isHighRisk = employee.at_risk === true;
                      const thresholdPct =
                        kpis.threshold !== null
                          ? Math.max(0, Math.min(100, kpis.threshold * 100))
                          : null;

                      return (
                        <tr
                          key={employee.employee_id}
                          className="border-b border-line transition-colors last:border-b-0 hover:bg-brand-soft/40"
                        >
                          <td className="whitespace-nowrap px-3 py-3 font-semibold tabular-nums text-ink">
                            EMP-{employee.employee_id}
                          </td>
                          <td className="px-3 py-3 text-ink">{employee.department}</td>
                          <td className="px-3 py-3 text-ink">{employee.job_role}</td>
                          <td className="whitespace-nowrap px-3 py-3">
                            <div className="flex items-center gap-2.5">
                              <span className="w-14 font-semibold tabular-nums text-ink">
                                {formatPercent1(probValue)}
                              </span>
                              <div
                                aria-hidden="true"
                                className="relative h-2 w-24 rounded-full bg-line"
                              >
                                <div
                                  className={[
                                    "h-full rounded-full",
                                    isHighRisk ? "bg-risk-high" : "bg-risk-low",
                                  ].join(" ")}
                                  style={{ width: `${clampedPct}%` }}
                                />
                                {thresholdPct !== null && (
                                  <span
                                    className="absolute -top-0.5 -bottom-0.5 w-0.5 bg-ink/70"
                                    style={{ left: `${thresholdPct}%` }}
                                  />
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            {isHighRisk ? (
                              <span className="inline-block rounded-full bg-risk-high-soft px-2.5 py-0.5 text-xs font-semibold text-risk-high">
                                Riesgo elevado
                              </span>
                            ) : (
                              <span className="inline-block rounded-full bg-risk-low-soft px-2.5 py-0.5 text-xs font-semibold text-risk-low">
                                Riesgo bajo
                              </span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-right">
                            <Link
                              to={`/datasets/${selectedDatasetId}/employees/${employee.employee_id}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-brand bg-surface px-3 py-1.5 text-xs font-semibold text-brand transition-colors hover:bg-brand-soft"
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
            </section>
          </>
        )}
    </section>
  );
}
