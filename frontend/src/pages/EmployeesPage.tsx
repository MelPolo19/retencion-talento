import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  api,
  isAbortError,
  isApiError,
  type EmployeeListItem,
  type EmployeeRiskFilter,
  type EmployeeSortOption,
  type PredictionResponse,
} from "../api";
import { EMPLOYEE_SEARCH_MAX_LENGTH, filterEmployees } from "../utils/employeeSearch";
import { formatPercent1 } from "../utils/format";

type RiskFilterSelection = "todos" | EmployeeRiskFilter;

const PAGE_SIZE = 25;

const FILTER_OPTIONS: { value: RiskFilterSelection; label: string }[] = [
  { value: "todos", label: "Todos" },
  { value: "alto", label: "Riesgo elevado" },
  { value: "bajo", label: "Riesgo bajo" },
];

function parsePositiveIntParam(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

type ExportKind = "risk" | "plans";

function triggerBlobDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    document.body.removeChild(link);
    URL.revokeObjectURL(objectUrl);
  }
}

function translateExportError(error: unknown): string {
  if (isApiError(error)) {
    switch (error.status) {
      case 409:
        return "Aún no hay datos para exportar";
      case 404:
        return "No se encontró la carga solicitada para exportar.";
      case 401:
        return "Tu sesión expiró o no es válida. Inicia sesión nuevamente.";
      case 403:
        return "No tienes permisos para exportar este archivo.";
      default:
        return error.detail;
    }
  }
  return "No se pudo descargar el archivo CSV. Inténtalo nuevamente.";
}

export function EmployeesPage() {
  const { datasetId: datasetIdParam } = useParams<{ datasetId: string }>();
  const datasetId = parsePositiveIntParam(datasetIdParam);

  const [riskFilter, setRiskFilter] = useState<RiskFilterSelection>("todos");
  const [sortOrder, setSortOrder] = useState<EmployeeSortOption>("-probability");
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);

  const [employees, setEmployees] = useState<EmployeeListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [predicting, setPredicting] = useState(false);
  const [predictError, setPredictError] = useState<string | null>(null);
  const [predictionSummary, setPredictionSummary] = useState<PredictionResponse | null>(null);

  const [exportingRisk, setExportingRisk] = useState(false);
  const [exportingPlans, setExportingPlans] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const listAbortRef = useRef<AbortController | null>(null);
  const predictAbortRef = useRef<AbortController | null>(null);
  const exportRiskAbortRef = useRef<AbortController | null>(null);
  const exportPlansAbortRef = useRef<AbortController | null>(null);

  const fetchEmployees = useCallback(
    async (
      targetDatasetId: number,
      filter: RiskFilterSelection,
      sort: EmployeeSortOption,
    ) => {
      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;

      setLoading(true);
      setError(null);

      try {
        const items = await api.listDatasetEmployees(
          targetDatasetId,
          {
            risk: filter === "todos" ? undefined : filter,
            sort,
          },
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) {
          setEmployees(items);
        }
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) {
          return;
        }
        if (isApiError(err)) {
          setError(err.detail);
        } else {
          setError("No se pudo cargar la lista de empleados. Inténtalo nuevamente.");
        }
      } finally {
        if (listAbortRef.current === controller) {
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (datasetId === null) {
      setLoading(false);
      setEmployees([]);
      setError("El identificador de la carga no es válido.");
      return;
    }

    void fetchEmployees(datasetId, riskFilter, sortOrder);

    return () => {
      listAbortRef.current?.abort();
    };
  }, [datasetId, riskFilter, sortOrder, fetchEmployees]);

  useEffect(() => {
    setSearchQuery("");
    setCurrentPage(1);
  }, [datasetId]);

  useEffect(() => {
    return () => {
      predictAbortRef.current?.abort();
      exportRiskAbortRef.current?.abort();
      exportPlansAbortRef.current?.abort();
    };
  }, []);

  function handleFilterChange(nextFilter: RiskFilterSelection) {
    setRiskFilter(nextFilter);
    setCurrentPage(1);
  }

  function handleSortChange(nextSort: EmployeeSortOption) {
    setSortOrder(nextSort);
    setCurrentPage(1);
  }

  function handleSearchChange(nextValue: string) {
    setSearchQuery(nextValue.slice(0, EMPLOYEE_SEARCH_MAX_LENGTH));
    setCurrentPage(1);
  }

  function handleClearSearch() {
    setSearchQuery("");
    setCurrentPage(1);
  }

  async function handleCalculateRisk() {
    if (datasetId === null || predicting) {
      return;
    }

    predictAbortRef.current?.abort();
    const controller = new AbortController();
    predictAbortRef.current = controller;

    setPredicting(true);
    setPredictError(null);

    try {
      const result = await api.predictDataset(datasetId, { signal: controller.signal });
      if (controller.signal.aborted) {
        return;
      }
      setPredictionSummary(result);
      setCurrentPage(1);
      await fetchEmployees(datasetId, riskFilter, sortOrder);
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

  async function handleExport(kind: ExportKind) {
    if (datasetId === null) {
      return;
    }
    const isRisk = kind === "risk";
    if (isRisk ? exportingRisk : exportingPlans) {
      return;
    }

    const abortRef = isRisk ? exportRiskAbortRef : exportPlansAbortRef;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (isRisk) {
      setExportingRisk(true);
    } else {
      setExportingPlans(true);
    }
    setExportError(null);

    try {
      const result = isRisk
        ? await api.exportRiskCsv(datasetId, { signal: controller.signal })
        : await api.exportPlansCsv(datasetId, { signal: controller.signal });

      if (controller.signal.aborted) {
        return;
      }

      const fallbackName = isRisk
        ? `riesgo_dataset_${datasetId}.csv`
        : `planes_dataset_${datasetId}.csv`;
      triggerBlobDownload(result.blob, result.filename ?? fallbackName);
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      setExportError(translateExportError(err));
    } finally {
      if (abortRef.current === controller) {
        if (isRisk) {
          setExportingRisk(false);
        } else {
          setExportingPlans(false);
        }
      }
    }
  }

  const hasPendingRisk = employees.some((item) => item.probability === null);
  const trimmedSearch = searchQuery.trim();
  const filteredEmployees = useMemo(
    () => filterEmployees(employees, searchQuery),
    [employees, searchQuery],
  );
  const totalItems = filteredEmployees.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * PAGE_SIZE;
  const visibleEmployees = filteredEmployees.slice(startIndex, startIndex + PAGE_SIZE);
  const firstShown = totalItems === 0 ? 0 : startIndex + 1;
  const lastShown = Math.min(startIndex + PAGE_SIZE, totalItems);

  const highRiskCount = filteredEmployees.filter((item) => item.at_risk === true).length;
  const lowRiskCount = filteredEmployees.filter((item) => item.at_risk === false).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            to="/datasets"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand hover:text-brand-hover hover:underline"
          >
            <span aria-hidden="true">←</span>
            Volver a cargas CSV
          </Link>
          <h2 className="mt-2 text-2xl font-semibold text-ink">
            {datasetId !== null
              ? `Empleados de la carga #${datasetId}`
              : "Lista de empleados"}
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Consulta la probabilidad estimada de renuncia por colaborador, filtra por nivel de
            riesgo y accede al detalle explicativo y plan de retención.
          </p>
        </div>

        {datasetId !== null && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExport("risk")}
              disabled={exportingRisk}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-brand bg-surface px-3.5 py-2 text-sm font-semibold text-brand transition-colors hover:bg-brand-soft disabled:cursor-not-allowed disabled:opacity-60"
            >
              {exportingRisk ? (
                <>
                  <span
                    aria-hidden="true"
                    className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand border-t-transparent"
                  />
                  Descargando…
                </>
              ) : (
                "Exportar reporte de riesgo (CSV)"
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleExport("plans")}
              disabled={exportingPlans}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-line bg-surface px-3.5 py-2 text-sm font-semibold text-ink transition-colors hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-60"
            >
              {exportingPlans ? (
                <>
                  <span
                    aria-hidden="true"
                    className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-ink border-t-transparent"
                  />
                  Descargando…
                </>
              ) : (
                "Exportar planes (CSV)"
              )}
            </button>
          </div>
        )}
      </div>

      {exportError && (
        <div
          role="alert"
          className="rounded-card border border-risk-high/30 bg-risk-high-soft px-4 py-3 text-sm font-medium text-risk-high"
        >
          {exportError}
        </div>
      )}

      {/* Aviso cuando aún no se calculó el riesgo */}
      {!loading && !error && hasPendingRisk && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col gap-3 rounded-card border border-risk-mid/35 bg-risk-mid-soft p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="text-sm font-semibold text-risk-mid">
              El riesgo de renuncia aún no ha sido calculado para esta carga
            </p>
            <p className="mt-0.5 text-sm text-ink">
              Ejecuta el cálculo de riesgo para obtener probabilidades, etiquetas de riesgo y
              habilitar el análisis individual.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleCalculateRisk()}
            disabled={predicting}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-brand-ink transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {predicting ? (
              <>
                <span
                  aria-hidden="true"
                  className="h-4 w-4 animate-spin rounded-full border-2 border-brand-ink border-t-transparent"
                />
                Calculando riesgo…
              </>
            ) : (
              "Calcular riesgo"
            )}
          </button>
        </div>
      )}

      {predictError && (
        <div
          role="alert"
          className="rounded-card border border-risk-high/30 bg-risk-high-soft px-4 py-3 text-sm font-medium text-risk-high"
        >
          {predictError}
        </div>
      )}

      {predictionSummary && !hasPendingRisk && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-card border border-risk-low/30 bg-risk-low-soft/70 px-4 py-3 text-sm text-ink"
        >
          <span className="font-semibold text-risk-low">Riesgo calculado correctamente:</span>{" "}
          {predictionSummary.at_risk} de {predictionSummary.employees} empleados con riesgo
          elevado (umbral {formatPercent1(predictionSummary.threshold)}, modelo{" "}
          {predictionSummary.model_version.startsWith("v")
            ? predictionSummary.model_version
            : `v${predictionSummary.model_version}`}
          ).
        </div>
      )}

      {/* Indicadores rápidos de la consulta actual */}
      {!loading && !error && employees.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-card border border-line bg-surface p-4 shadow-sm">
            <p className="text-xs font-medium text-muted">Colaboradores en esta vista</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-ink">{totalItems}</p>
          </div>
          <div className="rounded-card border border-line bg-surface p-4 shadow-sm">
            <p className="text-xs font-medium text-muted">Riesgo elevado</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-risk-high">
              {hasPendingRisk ? "—" : highRiskCount}
            </p>
          </div>
          <div className="rounded-card border border-line bg-surface p-4 shadow-sm">
            <p className="text-xs font-medium text-muted">Riesgo bajo</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-risk-low">
              {hasPendingRisk ? "—" : lowRiskCount}
            </p>
          </div>
        </div>
      )}

      <section
        aria-labelledby="employees-table-heading"
        className="rounded-card border border-line bg-surface p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-col gap-4 border-b border-line pb-4">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h3 id="employees-table-heading" className="text-lg font-semibold text-ink">
                Listado de colaboradores
              </h3>
              <p className="text-xs text-muted">
                Filtros de riesgo y orden aplicados desde el servidor; búsqueda instantánea en la
                lista cargada.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {/* Filtro de riesgo */}
              <div
                role="group"
                aria-label="Filtrar por nivel de riesgo"
                className="flex flex-wrap items-center gap-1.5"
              >
                {FILTER_OPTIONS.map((option) => {
                  const active = riskFilter === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={active}
                      disabled={loading || datasetId === null}
                      onClick={() => handleFilterChange(option.value)}
                      className={[
                        "rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                        active
                          ? "border-brand bg-brand text-brand-ink"
                          : "border-line bg-surface text-ink hover:bg-canvas",
                      ].join(" ")}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>

              {/* Ordenamiento */}
              <div className="flex items-center gap-2">
                <label
                  htmlFor="employees-sort-select"
                  className="text-xs font-semibold uppercase tracking-wide text-muted"
                >
                  Ordenar
                </label>
                <select
                  id="employees-sort-select"
                  value={sortOrder}
                  disabled={loading || datasetId === null}
                  onChange={(event) =>
                    handleSortChange(event.target.value as EmployeeSortOption)
                  }
                  className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink transition-colors hover:border-brand/50 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <option value="-probability">Mayor probabilidad primero</option>
                  <option value="probability">Menor probabilidad primero</option>
                </select>
              </div>
            </div>
          </div>

          {/* Búsqueda en cliente */}
          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
            <label
              htmlFor="employees-search-input"
              className="text-xs font-semibold uppercase tracking-wide text-muted"
            >
              Buscar
            </label>
            <input
              id="employees-search-input"
              type="text"
              value={searchQuery}
              maxLength={EMPLOYEE_SEARCH_MAX_LENGTH}
              disabled={loading || datasetId === null}
              placeholder="Número, departamento o puesto"
              onChange={(event) => handleSearchChange(event.target.value)}
              className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink placeholder:text-muted transition-colors focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:cursor-not-allowed disabled:opacity-60 sm:max-w-sm"
            />
          </div>
        </div>

        {/* Estado de carga */}
        {loading && (
          <div
            role="status"
            aria-live="polite"
            className="mt-6 flex items-center gap-3 rounded-lg border border-line bg-canvas px-4 py-6 text-sm text-muted"
          >
            <span
              aria-hidden="true"
              className="h-4 w-4 animate-spin rounded-full border-2 border-brand border-t-transparent"
            />
            Cargando lista de empleados…
          </div>
        )}

        {/* Estado de error */}
        {!loading && error && (
          <div
            role="alert"
            className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-risk-high/30 bg-risk-high-soft px-4 py-4 text-sm text-risk-high"
          >
            <span className="font-medium">{error}</span>
            {datasetId !== null && (
              <button
                type="button"
                onClick={() => void fetchEmployees(datasetId, riskFilter, sortOrder)}
                className="rounded-lg bg-surface px-3 py-1.5 text-xs font-semibold text-risk-high ring-1 ring-risk-high/30 hover:bg-canvas"
              >
                Reintentar
              </button>
            )}
          </div>
        )}

        {/* Estado vacío */}
        {!loading && !error && employees.length === 0 && (
          <div className="mt-6 rounded-lg border border-dashed border-line bg-canvas px-4 py-8 text-center">
            <p className="text-sm font-semibold text-ink">No se encontraron empleados</p>
            <p className="mt-1 text-sm text-muted">
              {riskFilter !== "todos"
                ? "No hay colaboradores que coincidan con el filtro de riesgo seleccionado."
                : "Esta carga no contiene registros de colaboradores."}
            </p>
            {riskFilter !== "todos" && (
              <button
                type="button"
                onClick={() => handleFilterChange("todos")}
                className="mt-4 rounded-lg border border-brand bg-surface px-3.5 py-2 text-sm font-semibold text-brand hover:bg-brand-soft"
              >
                Ver todos los empleados
              </button>
            )}
          </div>
        )}

        {/* Estado sin coincidencias de búsqueda */}
        {!loading && !error && employees.length > 0 && filteredEmployees.length === 0 && (
          <div className="mt-6 rounded-lg border border-dashed border-line bg-canvas px-4 py-8 text-center">
            <p className="text-sm font-semibold text-ink">
              No se encontraron empleados que coincidan con la búsqueda
            </p>
            <p className="mt-1 text-sm text-muted">
              No hay resultados para «{trimmedSearch}»
              {riskFilter !== "todos" ? " con el filtro de riesgo seleccionado" : ""}.
            </p>
            <button
              type="button"
              onClick={handleClearSearch}
              className="mt-4 rounded-lg border border-brand bg-surface px-3.5 py-2 text-sm font-semibold text-brand hover:bg-brand-soft"
            >
              Limpiar búsqueda
            </button>
          </div>
        )}

        {/* Tabla de empleados */}
        {!loading && !error && filteredEmployees.length > 0 && (
          <>
            {predictionSummary && (
              <p className="mt-4 rounded-lg border border-line bg-canvas px-3.5 py-2 text-xs text-muted">
                Umbral de riesgo del modelo:{" "}
                <span className="font-semibold tabular-nums text-ink">
                  {formatPercent1(predictionSummary.threshold)}
                </span>
                . Se marca Riesgo elevado cuando la probabilidad es igual o mayor al umbral.
              </p>
            )}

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
                  {visibleEmployees.map((employee) => {
                    const hasProbability = employee.probability !== null;
                    const probValue = employee.probability ?? 0;
                    const clampedPct = Math.max(0, Math.min(100, probValue * 100));
                    const isHighRisk = employee.at_risk === true;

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
                          {hasProbability ? (
                            <div className="flex items-center gap-2.5">
                              <span className="w-14 font-semibold tabular-nums text-ink">
                                {formatPercent1(probValue)}
                              </span>
                              <div
                                aria-hidden="true"
                                className="h-2 w-24 overflow-hidden rounded-full bg-line"
                              >
                                <div
                                  className={[
                                    "h-full rounded-full",
                                    isHighRisk ? "bg-risk-high" : "bg-risk-low",
                                  ].join(" ")}
                                  style={{ width: `${clampedPct}%` }}
                                />
                              </div>
                            </div>
                          ) : (
                            <span className="text-xs text-muted">Sin calcular</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3">
                          {employee.at_risk === null ? (
                            <span className="inline-block rounded-full bg-canvas px-2.5 py-0.5 text-xs font-semibold text-muted">
                              Sin calcular
                            </span>
                          ) : isHighRisk ? (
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
                          {hasProbability && datasetId !== null ? (
                            <Link
                              to={`/datasets/${datasetId}/employees/${employee.employee_id}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-brand bg-surface px-3 py-1.5 text-xs font-semibold text-brand transition-colors hover:bg-brand-soft"
                            >
                              Ver detalle
                              <span aria-hidden="true">→</span>
                            </Link>
                          ) : (
                            <span className="text-xs text-muted">Pendiente</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Paginación en cliente (25 filas por página) */}
            <nav
              aria-label="Paginación de empleados"
              className="mt-4 flex flex-col items-center justify-between gap-3 border-t border-line pt-4 sm:flex-row"
            >
              <p className="text-xs text-muted">
                Mostrando <span className="font-semibold text-ink">{firstShown}</span>–
                <span className="font-semibold text-ink">{lastShown}</span> de{" "}
                <span className="font-semibold text-ink">{totalItems}</span> empleados · Página{" "}
                <span className="font-semibold text-ink">{safePage}</span> de{" "}
                <span className="font-semibold text-ink">{totalPages}</span>
              </p>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                  className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
                  className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Siguiente
                </button>
              </div>
            </nav>
          </>
        )}
      </section>
    </div>
  );
}
