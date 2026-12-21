import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Activity,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Cpu,
  ExternalLink,
  History,
  Search,
} from "lucide-react";
import {
  api,
  isAbortError,
  isApiError,
  type EmployeeHistoryResponse,
  type RecommendationPriority,
  type RecommendationStatus,
} from "../api";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  ProbabilityBar,
  Spinner,
  type BadgeVariant,
} from "../components/ui";
import { formatModelVersion } from "../utils/dashboard";
import { resolveFactorLabel } from "../utils/factorLabels";
import { formatDateTime, formatPercent1 } from "../utils/format";

function parseEmployeeNumberInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/^emp[-\s]?/i, "");
  if (!/^\d+$/.test(cleaned)) {
    return null;
  }
  const parsed = Number(cleaned);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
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
    default:
      return { label: "Pendiente", variant: "medio" };
  }
}

function priorityVariant(priority: RecommendationPriority): BadgeVariant {
  switch (priority) {
    case "alta":
      return "alto";
    case "media":
      return "medio";
    default:
      return "neutro";
  }
}

function mapHistoryError(error: unknown, employeeId: number): string {
  if (isApiError(error)) {
    if (error.status === 404) {
      return `No se encontró al colaborador EMP-${employeeId} en ninguna carga registrada.`;
    }
    if (error.status === 422) {
      return (
        error.detail.trim() ||
        "Verifica el rango de fechas seleccionado (la fecha inicial debe ser anterior o igual a la final)."
      );
    }
    if (error.status === 0) {
      return "No se pudo conectar con el servidor. Verifica que el backend esté activo.";
    }
    return error.detail.trim() || "No se pudo consultar el historial del colaborador.";
  }
  return "No se pudo conectar con el servidor. Inténtalo nuevamente.";
}

export function EmployeeHistoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const abortRef = useRef<AbortController | null>(null);

  const urlEmployeeId = parseEmployeeNumberInput(
    searchParams.get("employee_id") ?? "",
  );
  const urlDateFrom = searchParams.get("from") ?? "";
  const urlDateTo = searchParams.get("to") ?? "";

  const [employeeInput, setEmployeeInput] = useState(
    urlEmployeeId !== null ? String(urlEmployeeId) : "",
  );
  const [dateFromInput, setDateFromInput] = useState(urlDateFrom);
  const [dateToInput, setDateToInput] = useState(urlDateTo);
  const [formError, setFormError] = useState<string | null>(null);

  const [history, setHistory] = useState<EmployeeHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [expandedPlans, setExpandedPlans] = useState<Record<number, boolean>>({});

  useEffect(() => {
    setEmployeeInput(urlEmployeeId !== null ? String(urlEmployeeId) : "");
    setDateFromInput(urlDateFrom);
    setDateToInput(urlDateTo);
  }, [urlEmployeeId, urlDateFrom, urlDateTo]);

  const fetchHistory = useCallback(
    async (empId: number, from: string, to: string) => {
      if (from && to && from > to) {
        setApiError("La fecha inicial no puede ser posterior a la fecha final.");
        setHistory(null);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setApiError(null);
      try {
        const data = await api.getEmployeeHistory(
          empId,
          {
            date_from: from || undefined,
            date_to: to || undefined,
          },
          { signal: controller.signal },
        );
        if (controller.signal.aborted) {
          return;
        }
        setHistory(data);
        setExpandedPlans(
          data.plans.length > 0 ? { [data.plans[0].id]: true } : {},
        );
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) {
          return;
        }
        setHistory(null);
        setApiError(mapHistoryError(err, empId));
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (urlEmployeeId !== null) {
      void fetchHistory(urlEmployeeId, urlDateFrom, urlDateTo);
    } else {
      setHistory(null);
      setApiError(null);
      setLoading(false);
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [urlEmployeeId, urlDateFrom, urlDateTo, fetchHistory]);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);

    const parsed = parseEmployeeNumberInput(employeeInput);
    if (parsed === null) {
      setFormError(
        "Ingresa un número de empleado válido (por ejemplo, 1052 o EMP-1052).",
      );
      return;
    }
    if (dateFromInput && dateToInput && dateFromInput > dateToInput) {
      setFormError("La fecha inicial no puede ser posterior a la fecha final.");
      return;
    }

    const next = new URLSearchParams();
    next.set("employee_id", String(parsed));
    if (dateFromInput) {
      next.set("from", dateFromInput);
    }
    if (dateToInput) {
      next.set("to", dateToInput);
    }
    setSearchParams(next);
  }

  function handleClearPeriod() {
    setDateFromInput("");
    setDateToInput("");
    setFormError(null);
    if (urlEmployeeId !== null) {
      const next = new URLSearchParams();
      next.set("employee_id", String(urlEmployeeId));
      setSearchParams(next);
    }
  }

  const latestEval = history?.evaluations[0] ?? null;
  const appliedPlansCount =
    history?.plans.filter((plan) => plan.status === "aplicado").length ?? 0;
  const hasPeriodFilter = Boolean(urlDateFrom || urlDateTo);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Historial por colaborador"
        description="Consulta la evolución de evaluaciones de riesgo (fecha, versión del modelo y probabilidad) y planes de retención a través de todas las cargas CSV, con filtro por período."
      />

      {/* Buscador de empleado + filtro por período */}
      <Card>
        <form
          onSubmit={handleSubmit}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
        >
          <div className="lg:col-span-2">
            <label
              htmlFor="history-employee-input"
              className="mb-1 block text-xs font-medium text-muted"
            >
              Número de colaborador
            </label>
            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              />
              <input
                id="history-employee-input"
                type="text"
                inputMode="numeric"
                placeholder="Ej. 1052 o EMP-1052"
                value={employeeInput}
                onChange={(e) => setEmployeeInput(e.target.value)}
                className="w-full rounded-control border border-line bg-surface py-2 pl-9 pr-3 text-sm text-ink transition-colors placeholder:text-muted/70 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="history-date-from"
              className="mb-1 block text-xs font-medium text-muted"
            >
              Desde (UTC)
            </label>
            <input
              id="history-date-from"
              type="date"
              value={dateFromInput}
              onChange={(e) => setDateFromInput(e.target.value)}
              className="w-full rounded-control border border-line bg-surface px-3 py-2 text-sm text-ink transition-colors focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
            />
          </div>

          <div>
            <label
              htmlFor="history-date-to"
              className="mb-1 block text-xs font-medium text-muted"
            >
              Hasta (UTC)
            </label>
            <input
              id="history-date-to"
              type="date"
              value={dateToInput}
              onChange={(e) => setDateToInput(e.target.value)}
              className="w-full rounded-control border border-line bg-surface px-3 py-2 text-sm text-ink transition-colors focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
            />
          </div>

          <div className="flex items-end gap-2">
            <Button type="submit" disabled={loading} className="w-full">
              {loading ? "Consultando…" : "Consultar"}
            </Button>
          </div>
        </form>

        {formError && (
          <div className="mt-3">
            <Alert variant="error">{formError}</Alert>
          </div>
        )}

        {hasPeriodFilter && urlEmployeeId !== null && (
          <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted">
            <span>
              Período activo: {urlDateFrom || "inicio"} a {urlDateTo || "hoy"}
            </span>
            <Button variant="ghost" size="sm" onClick={handleClearPeriod}>
              Limpiar período
            </Button>
          </div>
        )}
      </Card>

      {/* Estado inicial antes de elegir colaborador */}
      {urlEmployeeId === null && !loading && !apiError && (
        <EmptyState
          icon={<History strokeWidth={1.75} className="h-6 w-6" />}
          title="Consulta el historial de un colaborador"
          description="Ingresa su número de empleado (por ejemplo, 1052) o accede directamente desde la ficha de cualquier colaborador para ver sus evaluaciones y planes por período."
        />
      )}

      {loading && (
        <Card
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 text-sm text-muted"
        >
          <Spinner size="sm" className="text-brand" />
          Consultando historial de evaluaciones y planes…
        </Card>
      )}

      {!loading && apiError && (
        <Alert
          variant="error"
          title="No se pudo cargar el historial"
          actions={
            urlEmployeeId !== null ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  void fetchHistory(urlEmployeeId, urlDateFrom, urlDateTo)
                }
              >
                Reintentar
              </Button>
            ) : undefined
          }
        >
          {apiError}
        </Alert>
      )}

      {!loading && !apiError && history && (
        <>
          {/* Cabecera y KPIs del colaborador */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-serif text-xl font-semibold text-ink">
                Colaborador EMP-{history.employee_id}
              </h3>
              <p className="text-sm text-muted">
                {[history.latest_department, history.latest_job_role]
                  .filter(Boolean)
                  .join(" · ") || "Sin puesto registrado"}
              </p>
            </div>
            {latestEval && (
              <Badge variant={latestEval.at_risk ? "alto" : "bajo"}>
                Último estado:{" "}
                {latestEval.at_risk ? "Riesgo elevado" : "Riesgo bajo"}
              </Badge>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card padding="md">
              <div className="flex items-center justify-between">
                <p className="text-label text-muted">Evaluaciones en período</p>
                <Activity className="h-4 w-4 text-brand" aria-hidden="true" />
              </div>
              <p className="mt-2 text-2xl font-semibold tabular-nums text-ink">
                {history.evaluations.length}
              </p>
              <p className="mt-1 text-xs text-muted">
                Predicciones registradas entre cargas
              </p>
            </Card>

            <Card padding="md">
              <div className="flex items-center justify-between">
                <p className="text-label text-muted">Última probabilidad</p>
                <Activity className="h-4 w-4 text-risk-high" aria-hidden="true" />
              </div>
              <p className="mt-2 text-2xl font-semibold tabular-nums text-ink">
                {latestEval ? formatPercent1(latestEval.probability) : "—"}
              </p>
              <p className="mt-1 text-xs text-muted">
                {latestEval
                  ? `Umbral ${formatPercent1(latestEval.threshold)}`
                  : "Sin evaluaciones en el período"}
              </p>
            </Card>

            <Card padding="md">
              <div className="flex items-center justify-between">
                <p className="text-label text-muted">Planes generados</p>
                <ClipboardList className="h-4 w-4 text-brand" aria-hidden="true" />
              </div>
              <p className="mt-2 text-2xl font-semibold tabular-nums text-ink">
                {history.plans.length}
              </p>
              <p className="mt-1 text-xs text-muted">
                {appliedPlansCount}{" "}
                {appliedPlansCount === 1 ? "aplicado" : "aplicados"}
              </p>
            </Card>

            <Card padding="md">
              <div className="flex items-center justify-between">
                <p className="text-label text-muted">Último modelo</p>
                <Cpu className="h-4 w-4 text-brand" aria-hidden="true" />
              </div>
              <p className="mt-2 text-2xl font-semibold text-ink">
                {latestEval ? formatModelVersion(latestEval.model_version) : "—"}
              </p>
              <p className="mt-1 text-xs text-muted">
                {latestEval
                  ? formatDateTime(latestEval.evaluated_at)
                  : "Sin evaluación reciente"}
              </p>
            </Card>
          </div>

          {/* Tabla de evaluaciones de riesgo */}
          <Card padding="none">
            <div className="border-b border-line px-5 py-4">
              <h4 className="text-section-title text-ink">
                Evaluaciones de riesgo ({history.evaluations.length})
              </h4>
              <p className="mt-0.5 text-xs text-muted">
                Cada fila corresponde a una evaluación registrada en una carga CSV.
                Abre cualquier evaluación para inspeccionar sus factores SHAP.
              </p>
            </div>

            {history.evaluations.length === 0 ? (
              <div className="p-6 text-center text-sm text-muted">
                {hasPeriodFilter
                  ? "No se encontraron evaluaciones en el período seleccionado."
                  : "Este colaborador aún no tiene evaluaciones de riesgo ejecutadas."}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-line bg-canvas/70 text-xs font-semibold uppercase tracking-wider text-muted">
                      <th className="px-4 py-3">Fecha</th>
                      <th className="px-4 py-3">Carga CSV</th>
                      <th className="px-4 py-3">Modelo</th>
                      <th className="px-4 py-3">Probabilidad</th>
                      <th className="px-4 py-3">Nivel</th>
                      <th className="px-4 py-3 text-right">Detalle</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/80">
                    {history.evaluations.map((ev) => (
                      <tr
                        key={ev.prediction_id}
                        className="transition-colors hover:bg-canvas/50"
                      >
                        <td className="whitespace-nowrap px-4 py-3 text-xs tabular-nums text-muted">
                          {formatDateTime(ev.evaluated_at)}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-ink">
                            {ev.dataset_filename}
                          </p>
                          <p className="text-xs text-muted">
                            Carga #{ev.dataset_id} · {ev.department}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <Badge variant="marca">
                            {formatModelVersion(ev.model_version)}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">
                          <div className="w-40 space-y-1">
                            <ProbabilityBar
                              probability={ev.probability}
                              isHighRisk={ev.at_risk}
                              threshold={ev.threshold}
                            />
                            <p className="text-[11px] tabular-nums text-muted">
                              Umbral {formatPercent1(ev.threshold)}
                            </p>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <Badge variant={ev.at_risk ? "alto" : "bajo"}>
                            {ev.at_risk ? "Riesgo elevado" : "Riesgo bajo"}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <Link
                            to={`/datasets/${ev.dataset_id}/employees/${history.employee_id}`}
                            className="inline-flex items-center gap-1 rounded-control border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-brand transition-colors hover:border-brand/40 hover:bg-brand-soft/60 dark:text-brand-300"
                          >
                            Ver evaluación
                            <ExternalLink
                              aria-hidden="true"
                              className="h-3.5 w-3.5"
                            />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Historial de planes de retención */}
          <Card padding="none">
            <div className="border-b border-line px-5 py-4">
              <h4 className="text-section-title text-ink">
                Planes de retención generados ({history.plans.length})
              </h4>
              <p className="mt-0.5 text-xs text-muted">
                Planes sugeridos por IA para este colaborador, incluyendo versión del
                prompt, modelo de lenguaje y seguimiento de RR. HH.
              </p>
            </div>

            {history.plans.length === 0 ? (
              <div className="p-6 text-center text-sm text-muted">
                {hasPeriodFilter
                  ? "No se encontraron planes de retención en el período seleccionado."
                  : "Aún no se han generado planes de retención para este colaborador."}
              </div>
            ) : (
              <div className="divide-y divide-line/80">
                {history.plans.map((plan) => {
                  const st = statusMeta(plan.status);
                  const isOpen = Boolean(expandedPlans[plan.id]);
                  return (
                    <article key={plan.id} className="p-5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-ink">
                              Plan #{plan.id}
                            </span>
                            <Badge variant={st.variant}>{st.label}</Badge>
                            <Badge
                              variant={
                                plan.nivel_riesgo === "alto" ? "alto" : "medio"
                              }
                            >
                              Riesgo {plan.nivel_riesgo}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted">
                            {formatDateTime(plan.created_at)} · Carga #
                            {plan.dataset_id} ({plan.dataset_filename}) ·{" "}
                            <span className="font-mono">{plan.llm_model}</span> ·{" "}
                            <span className="font-mono">
                              {plan.prompt_version}
                            </span>
                          </p>
                        </div>

                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            setExpandedPlans((prev) => ({
                              ...prev,
                              [plan.id]: !prev[plan.id],
                            }))
                          }
                          aria-expanded={isOpen}
                        >
                          {isOpen ? (
                            <>
                              <ChevronUp
                                aria-hidden="true"
                                className="h-4 w-4"
                              />
                              Ocultar detalle
                            </>
                          ) : (
                            <>
                              <ChevronDown
                                aria-hidden="true"
                                className="h-4 w-4"
                              />
                              Ver detalle
                            </>
                          )}
                        </Button>
                      </div>

                      <p className="mt-3 text-sm leading-relaxed text-ink">
                        {plan.resumen}
                      </p>

                      {plan.comment && (
                        <p className="mt-2 rounded-lg border border-line bg-canvas/70 px-3 py-2 text-xs text-muted">
                          <strong className="font-medium text-ink">
                            Comentario de RR. HH.:
                          </strong>{" "}
                          {plan.comment}
                        </p>
                      )}

                      {isOpen && plan.acciones.length > 0 && (
                        <div className="mt-4 space-y-2.5 border-t border-line/80 pt-3">
                          <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                            Acciones sugeridas ({plan.acciones.length})
                          </p>
                          <ul className="space-y-2">
                            {plan.acciones.map((acc, idx) => (
                              <li
                                key={`${plan.id}-acc-${idx}`}
                                className="rounded-lg border border-line/80 bg-canvas/50 p-3 text-sm"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium text-ink">
                                    {resolveFactorLabel(acc.factor)}
                                  </span>
                                  <Badge
                                    variant={priorityVariant(acc.prioridad)}
                                  >
                                    Prioridad {acc.prioridad}
                                  </Badge>
                                  <Badge variant="neutro">{acc.plazo}</Badge>
                                </div>
                                <p className="mt-1 text-ink">{acc.accion}</p>
                                <p className="mt-1 text-xs text-muted">
                                  {acc.justificacion}
                                </p>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
