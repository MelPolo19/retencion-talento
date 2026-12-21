import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { AlertTriangle, Download, Search, ShieldCheck, Users, X } from "lucide-react";
import {
  api,
  isAbortError,
  isApiError,
  type EmployeeListItem,
  type EmployeeRiskFilter,
  type EmployeeSortOption,
  type PredictionResponse,
} from "../api";
import {
  Alert,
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
import { formatModelVersion } from "../utils/dashboard";
import { EMPLOYEE_SEARCH_MAX_LENGTH, filterEmployees } from "../utils/employeeSearch";
import { formatPercent1, parsePositiveIntParam } from "../utils/format";

const SKELETON_ROWS = [0, 1, 2, 3, 4] as const;

type RiskFilterSelection = "todos" | EmployeeRiskFilter;

const PAGE_SIZE = 25;

const FILTER_OPTIONS: { value: RiskFilterSelection; label: string }[] = [
  { value: "todos", label: "Todos" },
  { value: "alto", label: "Riesgo elevado" },
  { value: "bajo", label: "Riesgo bajo" },
];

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

interface EmployeesLocationState {
  datasetFilename?: unknown;
  threshold?: unknown;
}

function parseRiskParam(raw: string | null): RiskFilterSelection {
  if (raw === "alto" || raw === "bajo") {
    return raw;
  }
  return "todos";
}

function parseSortParam(raw: string | null): EmployeeSortOption {
  if (raw === "probability" || raw === "-probability") {
    return raw;
  }
  return "-probability";
}

function parsePageParam(raw: string | null): number {
  if (!raw || !/^\d+$/.test(raw)) {
    return 1;
  }
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : 1;
}

export function EmployeesPage() {
  const { datasetId: datasetIdParam } = useParams<{ datasetId: string }>();
  const datasetId = parsePositiveIntParam(datasetIdParam);
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();

  const navState = (location.state ?? null) as EmployeesLocationState | null;
  const datasetFilename =
    typeof navState?.datasetFilename === "string" && navState.datasetFilename.trim().length > 0
      ? navState.datasetFilename.trim()
      : null;
  const stateThreshold =
    typeof navState?.threshold === "number" && Number.isFinite(navState.threshold)
      ? navState.threshold
      : null;

  const riskFilter = parseRiskParam(searchParams.get("risk"));
  const sortOrder = parseSortParam(searchParams.get("sort"));
  const departmentFilter = (searchParams.get("dept") ?? "").trim();
  const searchQuery = (searchParams.get("q") ?? "").slice(0, EMPLOYEE_SEARCH_MAX_LENGTH);
  const currentPage = parsePageParam(searchParams.get("page"));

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

  const updateUrlParams = useCallback(
    (mutate: (next: URLSearchParams) => void) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          mutate(next);
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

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
    return () => {
      predictAbortRef.current?.abort();
      exportRiskAbortRef.current?.abort();
      exportPlansAbortRef.current?.abort();
    };
  }, []);

  function handleFilterChange(nextFilter: RiskFilterSelection) {
    updateUrlParams((next) => {
      if (nextFilter === "todos") {
        next.delete("risk");
      } else {
        next.set("risk", nextFilter);
      }
      next.delete("page");
    });
  }

  function handleSortChange(nextSort: EmployeeSortOption) {
    updateUrlParams((next) => {
      if (nextSort === "-probability") {
        next.delete("sort");
      } else {
        next.set("sort", nextSort);
      }
      next.delete("page");
    });
  }

  function handleDepartmentChange(nextDept: string) {
    const trimmed = nextDept.trim();
    updateUrlParams((next) => {
      if (!trimmed) {
        next.delete("dept");
      } else {
        next.set("dept", trimmed);
      }
      next.delete("page");
    });
  }

  function handleSearchChange(nextValue: string) {
    const clamped = nextValue.slice(0, EMPLOYEE_SEARCH_MAX_LENGTH);
    updateUrlParams((next) => {
      if (clamped.length === 0) {
        next.delete("q");
      } else {
        next.set("q", clamped);
      }
      next.delete("page");
    });
  }

  function handleClearSearch() {
    updateUrlParams((next) => {
      next.delete("q");
      next.delete("page");
    });
  }

  function handleClearClientFilters() {
    updateUrlParams((next) => {
      next.delete("q");
      next.delete("dept");
      next.delete("page");
    });
  }

  function handlePageChange(nextPage: number) {
    updateUrlParams((next) => {
      if (nextPage <= 1) {
        next.delete("page");
      } else {
        next.set("page", String(nextPage));
      }
    });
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
      showToast(
        `Riesgo calculado: ${result.at_risk} de ${result.employees} en riesgo elevado.`,
        "success",
      );
      handlePageChange(1);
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
        ? await api.exportRiskCsv(datasetId, {
            signal: controller.signal,
            ...(riskFilter !== "todos" ? { risk: riskFilter } : {}),
            ...(departmentFilter ? { dept: departmentFilter } : {}),
            ...(searchQuery.trim() ? { q: searchQuery.trim() } : {}),
          })
        : await api.exportPlansCsv(datasetId, { signal: controller.signal });

      if (controller.signal.aborted) {
        return;
      }

      const fallbackName = isRisk
        ? `riesgo_dataset_${datasetId}.csv`
        : `planes_dataset_${datasetId}.csv`;
      triggerBlobDownload(result.blob, result.filename ?? fallbackName);
      showToast(
        isRisk ? "Reporte de riesgo CSV descargado." : "Planes de retención CSV descargados.",
        "success",
      );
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
  const effectiveThreshold = predictionSummary?.threshold ?? stateThreshold;

  const departmentOptions = useMemo(() => {
    const unique = new Set<string>();
    for (const emp of employees) {
      const dept = emp.department.trim();
      if (dept) {
        unique.add(dept);
      }
    }
    if (departmentFilter) {
      unique.add(departmentFilter);
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b, "es"));
  }, [employees, departmentFilter]);

  const trimmedSearch = searchQuery.trim();
  const filteredEmployees = useMemo(() => {
    const byDepartment = departmentFilter
      ? employees.filter(
          (emp) => emp.department.trim().toLowerCase() === departmentFilter.toLowerCase(),
        )
      : employees;
    return filterEmployees(byDepartment, searchQuery);
  }, [employees, departmentFilter, searchQuery]);

  const totalItems = filteredEmployees.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * PAGE_SIZE;
  const visibleEmployees = filteredEmployees.slice(startIndex, startIndex + PAGE_SIZE);
  const firstShown = totalItems === 0 ? 0 : startIndex + 1;
  const lastShown = Math.min(startIndex + PAGE_SIZE, totalItems);

  const highRiskCount = filteredEmployees.filter((item) => item.at_risk === true).length;
  const lowRiskCount = filteredEmployees.filter((item) => item.at_risk === false).length;
  const riskExportDisabled = !loading && (hasPendingRisk || employees.length === 0);

  return (
    <div className="space-y-6">
      <PageHeader
        backTo="/datasets"
        backLabel="Volver a cargas CSV"
        title={
          datasetFilename
            ? `Empleados · ${datasetFilename}`
            : datasetId !== null
              ? `Empleados de la carga #${datasetId}`
              : "Lista de empleados"
        }
        description={
          datasetFilename && datasetId !== null
            ? `Carga #${datasetId} · Consulta la probabilidad estimada de renuncia por colaborador, filtra por riesgo o departamento y accede al detalle explicativo.`
            : "Consulta la probabilidad estimada de renuncia por colaborador, filtra por nivel de riesgo y accede al detalle explicativo y plan de retención."
        }
        actions={
          datasetId !== null ? (
            <>
              <Button
                variant="outline"
                size="sm"
                loading={exportingRisk}
                disabled={riskExportDisabled}
                title={
                  riskExportDisabled
                    ? "Calcula primero el riesgo para poder exportar el reporte"
                    : undefined
                }
                onClick={() => void handleExport("risk")}
              >
                {!exportingRisk && (
                  <Download aria-hidden="true" strokeWidth={1.5} className="h-3.5 w-3.5" />
                )}
                {exportingRisk ? "Descargando…" : "Exportar reporte de riesgo (CSV)"}
              </Button>

              <Button
                variant="secondary"
                size="sm"
                loading={exportingPlans}
                onClick={() => void handleExport("plans")}
              >
                {!exportingPlans && (
                  <Download
                    aria-hidden="true"
                    strokeWidth={1.5}
                    className="h-3.5 w-3.5 text-muted"
                  />
                )}
                {exportingPlans ? "Descargando…" : "Exportar planes (CSV)"}
              </Button>
            </>
          ) : undefined
        }
      />

      {exportingRisk && (
        <p
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 rounded-control border border-line bg-canvas px-4 py-2.5 text-xs text-muted"
        >
          <Spinner size="sm" className="text-brand" />
          Generando el reporte con los factores SHAP de cada empleado. Puede tardar hasta un
          minuto.
        </p>
      )}

      {exportError && <Alert variant="error">{exportError}</Alert>}

      {/* Aviso cuando aún no se calculó el riesgo */}
      {!loading && !error && hasPendingRisk && (
        <Alert
          variant="warning"
          title="El riesgo de renuncia aún no ha sido calculado para esta carga"
          className="items-center"
          actions={
            <Button
              variant="primary"
              size="md"
              loading={predicting}
              onClick={() => void handleCalculateRisk()}
            >
              {predicting ? "Calculando riesgo…" : "Calcular riesgo"}
            </Button>
          }
        >
          Ejecuta el cálculo de riesgo para obtener probabilidades, etiquetas de riesgo y
          habilitar el análisis individual.
        </Alert>
      )}

      {predictError && <Alert variant="error">{predictError}</Alert>}

      {predictionSummary && !hasPendingRisk && (
        <Alert variant="success">
          <span className="font-semibold">Riesgo calculado correctamente:</span>{" "}
          <span className="font-normal text-ink">
            {predictionSummary.at_risk} de {predictionSummary.employees} empleados con riesgo
            elevado (umbral {formatPercent1(predictionSummary.threshold)}, modelo{" "}
            {formatModelVersion(predictionSummary.model_version)}).
          </span>
        </Alert>
      )}

      {/* Indicadores rápidos de la consulta actual */}
      {!loading && !error && employees.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Card
            padding="sm"
            className="flex items-center justify-between gap-3 hover:shadow-card-hover"
          >
            <div>
              <p className="text-label text-muted">Colaboradores en esta vista</p>
              <p className="mt-1 font-sans text-2xl font-semibold tabular-nums text-ink">
                {totalItems}
              </p>
            </div>
            <span
              aria-hidden="true"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand dark:text-brand-300"
            >
              <Users strokeWidth={1.75} className="h-4 w-4" />
            </span>
          </Card>

          <Card
            padding="sm"
            className="flex items-center justify-between gap-3 border-risk-high/20 bg-gradient-to-br from-surface to-risk-high-soft/45 hover:shadow-card-hover"
          >
            <div>
              <p className="text-label text-muted">Riesgo elevado</p>
              <p className="mt-1 font-sans text-2xl font-semibold tabular-nums text-risk-high">
                {hasPendingRisk ? "—" : highRiskCount}
              </p>
            </div>
            <span
              aria-hidden="true"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-risk-high-soft text-risk-high ring-1 ring-risk-high/15"
            >
              <AlertTriangle strokeWidth={1.75} className="h-4 w-4" />
            </span>
          </Card>

          <Card
            padding="sm"
            className="flex items-center justify-between gap-3 border-risk-low/20 bg-gradient-to-br from-surface to-risk-low-soft/45 hover:shadow-card-hover"
          >
            <div>
              <p className="text-label text-muted">Riesgo bajo</p>
              <p className="mt-1 font-sans text-2xl font-semibold tabular-nums text-risk-low">
                {hasPendingRisk ? "—" : lowRiskCount}
              </p>
            </div>
            <span
              aria-hidden="true"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-risk-low-soft text-risk-low ring-1 ring-risk-low/15"
            >
              <ShieldCheck strokeWidth={1.75} className="h-4 w-4" />
            </span>
          </Card>
        </div>
      )}

      <Card
        as="section"
        padding="none"
        aria-labelledby="employees-table-heading"
        className="overflow-hidden"
      >
        <div className="border-b border-line px-5 py-4 sm:px-6">
          <div>
            <h3 id="employees-table-heading" className="text-section-title text-ink">
              Listado de colaboradores
            </h3>
            <p className="mt-0.5 text-xs text-muted/85">
              Filtros de riesgo y orden aplicados desde el servidor; búsqueda instantánea en la
              lista cargada.
            </p>
          </div>

          {/* Barra de herramientas: buscador, departamento, filtro segmentado y ordenamiento */}
          <div className="mt-4 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center xl:min-w-0 xl:flex-1">
              {/* Búsqueda en cliente */}
              <div className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-sm">
                <label
                  htmlFor="employees-search-input"
                  className="shrink-0 text-xs font-medium text-muted"
                >
                  Buscar
                </label>
                <div className="relative min-w-0 flex-1">
                  <Search
                    aria-hidden="true"
                    strokeWidth={1.5}
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                  />
                  <input
                    id="employees-search-input"
                    type="text"
                    value={searchQuery}
                    maxLength={EMPLOYEE_SEARCH_MAX_LENGTH}
                    disabled={loading || datasetId === null}
                    placeholder="Número, departamento o puesto"
                    onChange={(event) => handleSearchChange(event.target.value)}
                    className="w-full rounded-control border border-line bg-surface py-1.5 pl-9 pr-8 text-sm text-ink placeholder:text-muted/75 transition-colors hover:border-brand/40 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
                  />
                  {searchQuery.length > 0 && !loading && datasetId !== null && (
                    <button
                      type="button"
                      aria-label="Borrar texto de búsqueda"
                      onClick={handleClearSearch}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted transition-colors hover:bg-canvas hover:text-ink"
                    >
                      <X aria-hidden="true" strokeWidth={1.75} className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Filtro por departamento */}
              {departmentOptions.length > 0 && (
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="employees-department-select"
                    className="shrink-0 text-xs font-medium text-muted"
                  >
                    Departamento
                  </label>
                  <select
                    id="employees-department-select"
                    value={departmentFilter}
                    disabled={loading || datasetId === null}
                    onChange={(event) => handleDepartmentChange(event.target.value)}
                    className="w-full min-w-0 rounded-control border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-brand/50 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60 sm:w-auto sm:max-w-[190px]"
                  >
                    <option value="">Todos</option>
                    {departmentOptions.map((dept) => (
                      <option key={dept} value={dept}>
                        {dept}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center xl:shrink-0 xl:flex-nowrap">
              {/* Control segmentado para filtro de riesgo */}
              <div
                role="group"
                aria-label="Filtrar por nivel de riesgo"
                className="grid grid-cols-3 rounded-control border border-line bg-canvas p-0.5 sm:inline-flex sm:items-center"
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
                        "whitespace-nowrap rounded-[4px] px-2.5 py-1.5 text-center text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                        active
                          ? "bg-brand text-brand-ink"
                          : "text-muted hover:text-ink",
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
                  className="shrink-0 text-xs font-medium text-muted"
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
                  className="w-full min-w-0 rounded-control border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-brand/50 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60 sm:w-auto lg:max-w-[195px] xl:max-w-none"
                >
                  <option value="-probability">Mayor probabilidad primero</option>
                  <option value="probability">Menor probabilidad primero</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* Estado de carga con filas esqueleto sutiles */}
        {loading && (
          <div role="status" aria-live="polite" className="px-5 py-6 sm:px-6">
            <div className="flex items-center gap-3 text-sm text-muted">
              <Spinner size="sm" className="text-brand" />
              Cargando lista de empleados…
            </div>
            <div aria-hidden="true" className="mt-5 divide-y divide-line border-t border-line">
              {SKELETON_ROWS.map((row) => (
                <div
                  key={row}
                  className="grid grid-cols-12 items-center gap-3 py-3.5 animate-pulse motion-reduce:animate-none"
                >
                  <div className="col-span-2 h-3.5 rounded bg-line/70" />
                  <div className="col-span-3 h-3.5 rounded bg-line/60" />
                  <div className="col-span-3 h-3.5 rounded bg-line/60" />
                  <div className="col-span-2 h-3.5 rounded bg-line/60" />
                  <div className="col-span-2 ml-auto h-3.5 w-16 rounded bg-line/70" />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Estado de error */}
        {!loading && error && (
          <div className="p-5 sm:p-6">
            <Alert
              variant="error"
              actions={
                datasetId !== null ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void fetchEmployees(datasetId, riskFilter, sortOrder)}
                  >
                    Reintentar
                  </Button>
                ) : undefined
              }
            >
              {error}
            </Alert>
          </div>
        )}

        {/* Estado vacío */}
        {!loading && !error && employees.length === 0 && (
          <div className="p-5 sm:p-6">
            <EmptyState
              icon={<Users aria-hidden="true" strokeWidth={1.5} className="h-5 w-5" />}
              title="No se encontraron empleados"
              description={
                riskFilter !== "todos"
                  ? "No hay colaboradores que coincidan con el filtro de riesgo seleccionado."
                  : "Esta carga no contiene registros de colaboradores."
              }
              action={
                riskFilter !== "todos" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleFilterChange("todos")}
                  >
                    Ver todos los empleados
                  </Button>
                ) : undefined
              }
            />
          </div>
        )}

        {/* Estado sin coincidencias de búsqueda o filtro de departamento */}
        {!loading && !error && employees.length > 0 && filteredEmployees.length === 0 && (
          <div className="p-5 sm:p-6">
            <EmptyState
              icon={<Search aria-hidden="true" strokeWidth={1.5} className="h-5 w-5" />}
              title="No se encontraron empleados que coincidan con la búsqueda"
              description={
                trimmedSearch
                  ? `No hay resultados para «${trimmedSearch}»${
                      departmentFilter ? ` en ${departmentFilter}` : ""
                    }${
                      riskFilter !== "todos" ? " con el filtro de riesgo seleccionado" : ""
                    }.`
                  : `No hay colaboradores en «${departmentFilter}»${
                      riskFilter !== "todos" ? " con el filtro de riesgo seleccionado" : ""
                    }.`
              }
              action={
                trimmedSearch && !departmentFilter ? (
                  <Button variant="outline" size="sm" onClick={handleClearSearch}>
                    Limpiar búsqueda
                  </Button>
                ) : (
                  <Button variant="outline" size="sm" onClick={handleClearClientFilters}>
                    Limpiar filtros
                  </Button>
                )
              }
            />
          </div>
        )}

        {/* Tabla de empleados */}
        {!loading && !error && filteredEmployees.length > 0 && (
          <>
            {predictionSummary && (
              <div className="border-b border-line bg-canvas/50 px-5 py-2.5 sm:px-6">
                <p className="text-xs text-muted">
                  Umbral de riesgo del modelo:{" "}
                  <span className="font-semibold tabular-nums text-ink">
                    {formatPercent1(predictionSummary.threshold)}
                  </span>
                  . Se marca Riesgo elevado cuando la probabilidad es igual o mayor al umbral.
                </p>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="bg-canvas">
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
                      className="whitespace-nowrap px-4 py-3 font-medium sm:px-5"
                      title="Certeza relativa por margen respecto al umbral (|p - umbral|). No es probabilidad calibrada."
                    >
                      Confianza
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
                  {visibleEmployees.map((employee) => {
                    const hasProbability = employee.probability !== null;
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
                          {hasProbability ? (
                            <ProbabilityBar
                              probability={probValue}
                              isHighRisk={isHighRisk}
                              threshold={effectiveThreshold}
                            />
                          ) : (
                            <span className="text-xs text-muted">Sin calcular</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 sm:px-5">
                          {employee.at_risk === null ? (
                            <Badge variant="neutro">Sin calcular</Badge>
                          ) : isHighRisk ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant="alto">Riesgo elevado</Badge>
                              {employee.risk_level === "alto" && (
                                <Badge variant="alto">Prioridad alta</Badge>
                              )}
                              {employee.risk_level === "medio" && (
                                <Badge variant="medio">Prioridad media</Badge>
                              )}
                            </div>
                          ) : (
                            <Badge variant="bajo">Riesgo bajo</Badge>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 sm:px-5">
                          {employee.confidence === "alta" ? (
                            <Badge
                              variant="marca"
                              title="Margen ≥ 20 pts respecto al umbral (certeza relativa, no calibrada)"
                            >
                              Alta
                            </Badge>
                          ) : employee.confidence === "media" ? (
                            <Badge
                              variant="neutro"
                              title="Margen entre 8 y 20 pts respecto al umbral (certeza relativa, no calibrada)"
                            >
                              Media
                            </Badge>
                          ) : employee.confidence === "baja" ? (
                            <Badge
                              variant="medio"
                              title="Caso cercano al umbral (< 8 pts de margen); conviene revisión detallada"
                            >
                              Baja
                            </Badge>
                          ) : (
                            <span className="text-xs text-muted">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-right sm:px-5">
                          {hasProbability && datasetId !== null ? (
                            <Link
                              to={`/datasets/${datasetId}/employees/${employee.employee_id}`}
                              state={{
                                fromEmployeesSearch: location.search,
                                datasetFilename,
                                threshold: effectiveThreshold,
                              }}
                              className={buttonClasses({
                                variant: "link",
                                size: "sm",
                              })}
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
              className="flex flex-col items-center justify-between gap-3 border-t border-line px-5 py-3.5 sm:flex-row sm:px-6"
            >
              <p className="text-xs tabular-nums text-muted">
                Mostrando <span className="font-semibold text-ink">{firstShown}</span>–
                <span className="font-semibold text-ink">{lastShown}</span> de{" "}
                <span className="font-semibold text-ink">{totalItems}</span> empleados · Página{" "}
                <span className="font-semibold text-ink">{safePage}</span> de{" "}
                <span className="font-semibold text-ink">{totalPages}</span>
              </p>

              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={safePage <= 1}
                  onClick={() => handlePageChange(Math.max(1, safePage - 1))}
                >
                  Anterior
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={safePage >= totalPages}
                  onClick={() => handlePageChange(Math.min(totalPages, safePage + 1))}
                >
                  Siguiente
                </Button>
              </div>
            </nav>
          </>
        )}
      </Card>
    </div>
  );
}
