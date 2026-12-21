import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Lock, RefreshCw, ShieldCheck } from "lucide-react";
import {
  api,
  isAbortError,
  isApiError,
  type AuditLogItem,
  type AuditLogOutcome,
} from "../api";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Spinner,
} from "../components/ui";
import { formatDateTime, formatRoleLabel } from "../utils/format";

const PAGE_SIZE = 25;

const ACTION_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "Todas las acciones" },
  { value: "auth.", label: "Accesos y autenticación (todos)" },
  { value: "auth.login_success", label: "Inicio de sesión exitoso" },
  { value: "auth.login_failed", label: "Inicio de sesión fallido" },
  { value: "auth.password_changed", label: "Cambio de contraseña propia" },
  { value: "users.", label: "Gestión de usuarios (todos)" },
  { value: "users.created", label: "Alta de usuario" },
  { value: "users.updated", label: "Actualización de usuario" },
  { value: "datasets.", label: "Cargas CSV (todos)" },
  { value: "datasets.uploaded", label: "Carga de CSV" },
  { value: "datasets.synced", label: "Sincronización de empleados" },
  { value: "datasets.deleted", label: "Eliminación de carga" },
  { value: "predictions.run", label: "Cálculo de riesgo" },
  { value: "recommendations.", label: "Planes de retención (todos)" },
  { value: "recommendations.created", label: "Generación de plan con IA" },
  { value: "recommendations.updated", label: "Seguimiento de plan" },
  { value: "recommendations.deleted", label: "Eliminación de plan" },
  { value: "exports.", label: "Exportaciones CSV (todos)" },
  { value: "exports.risk_csv", label: "Exportación de riesgo CSV" },
  { value: "exports.plans_csv", label: "Exportación de planes CSV" },
  { value: "settings.updated", label: "Cambio de parámetros generales" },
];

const ACTION_LABELS: Record<string, string> = {
  "auth.login_success": "Inicio de sesión exitoso",
  "auth.login_failed": "Inicio de sesión fallido",
  "auth.password_changed": "Cambio de contraseña propia",
  "users.created": "Alta de usuario",
  "users.updated": "Actualización de usuario",
  "datasets.uploaded": "Carga de CSV",
  "datasets.synced": "Sincronización de empleados",
  "datasets.deleted": "Eliminación de carga",
  "predictions.run": "Cálculo de riesgo",
  "recommendations.created": "Generación de plan con IA",
  "recommendations.updated": "Seguimiento de plan",
  "recommendations.deleted": "Eliminación de plan",
  "exports.risk_csv": "Exportación de riesgo CSV",
  "exports.plans_csv": "Exportación de planes CSV",
  "settings.updated": "Cambio de parámetros generales",
};

function formatActionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

function getOutcomeBadge(outcome: AuditLogOutcome): {
  label: string;
  variant: "bajo" | "medio" | "alto";
} {
  switch (outcome) {
    case "denied":
      return { label: "Denegado", variant: "medio" };
    case "error":
      return { label: "Error", variant: "alto" };
    default:
      return { label: "Exitoso", variant: "bajo" };
  }
}

function mapAuditError(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 403) {
      return "Solo los administradores pueden consultar el registro de auditoría.";
    }
    if (error.status === 422) {
      return (
        error.detail.trim() ||
        "Verifica los filtros seleccionados (por ejemplo, el rango de fechas)."
      );
    }
    if (error.status === 0) {
      return "No se pudo conectar con el servidor. Verifica que el backend esté activo.";
    }
    return error.detail.trim() || "No se pudo cargar el registro de auditoría.";
  }
  return "No se pudo conectar con el servidor. Inténtalo nuevamente.";
}

export function AuditLogsPage() {
  const abortRef = useRef<AbortController | null>(null);

  const [items, setItems] = useState<AuditLogItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [actionFilter, setActionFilter] = useState("");
  const [outcomeFilter, setOutcomeFilter] = useState<"" | AuditLogOutcome>("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(0);

  const fetchLogs = useCallback(
    async (opts?: {
      action?: string;
      outcome?: "" | AuditLogOutcome;
      from?: string;
      to?: string;
      pageIndex?: number;
    }) => {
      const nextAction = opts?.action ?? actionFilter;
      const nextOutcome = opts?.outcome ?? outcomeFilter;
      const nextFrom = opts?.from ?? dateFrom;
      const nextTo = opts?.to ?? dateTo;
      const nextPage = opts?.pageIndex ?? page;

      if (nextFrom && nextTo && nextFrom > nextTo) {
        setError("La fecha inicial no puede ser posterior a la fecha final.");
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setError(null);
      try {
        const res = await api.listAuditLogs(
          {
            action: nextAction || undefined,
            outcome: nextOutcome || undefined,
            date_from: nextFrom || undefined,
            date_to: nextTo || undefined,
            limit: PAGE_SIZE,
            offset: nextPage * PAGE_SIZE,
          },
          { signal: controller.signal },
        );
        if (controller.signal.aborted) {
          return;
        }
        setItems(res.items);
        setTotal(res.total);
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) {
          return;
        }
        setError(mapAuditError(err));
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [actionFilter, outcomeFilter, dateFrom, dateTo, page],
  );

  useEffect(() => {
    void fetchLogs();
    return () => {
      abortRef.current?.abort();
    };
  }, [fetchLogs]);

  function handleResetFilters() {
    setActionFilter("");
    setOutcomeFilter("");
    setDateFrom("");
    setDateTo("");
    setPage(0);
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasFilters = Boolean(actionFilter || outcomeFilter || dateFrom || dateTo);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Auditoría y trazabilidad"
        description="Consulta de accesos y operaciones relevantes del sistema. Visible exclusivamente para administradores."
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void fetchLogs()}
            disabled={loading}
          >
            <RefreshCw
              aria-hidden="true"
              className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
            />
            Actualizar
          </Button>
        }
      />

      {/* Aviso de inmutabilidad (HU27) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface/90 px-4 py-3 text-xs text-muted shadow-card">
        <div className="flex items-center gap-2">
          <Lock aria-hidden="true" className="h-4 w-4 text-brand shrink-0" />
          <span>
            <strong className="font-semibold text-ink">Registro inmutable:</strong> los
            eventos son de solo lectura y no pueden modificarse ni eliminarse desde la
            interfaz. Nunca almacena contraseñas ni datos personales de colaboradores.
          </span>
        </div>
        <Badge variant="neutro">
          {total} {total === 1 ? "evento" : "eventos"}
        </Badge>
      </div>

      {/* Filtros */}
      <Card>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <label
              htmlFor="audit-action-filter"
              className="mb-1 block text-xs font-medium text-muted"
            >
              Acción o módulo
            </label>
            <select
              id="audit-action-filter"
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
                setPage(0);
              }}
              className="w-full rounded-control border border-line bg-surface px-3 py-2 text-sm text-ink transition-colors focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
            >
              {ACTION_OPTIONS.map((opt) => (
                <option key={opt.value || "all"} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="audit-outcome-filter"
              className="mb-1 block text-xs font-medium text-muted"
            >
              Resultado
            </label>
            <select
              id="audit-outcome-filter"
              value={outcomeFilter}
              onChange={(e) => {
                setOutcomeFilter(e.target.value as "" | AuditLogOutcome);
                setPage(0);
              }}
              className="w-full rounded-control border border-line bg-surface px-3 py-2 text-sm text-ink transition-colors focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
            >
              <option value="">Todos</option>
              <option value="ok">Exitoso</option>
              <option value="denied">Denegado</option>
              <option value="error">Error</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="audit-date-from"
              className="mb-1 block text-xs font-medium text-muted"
            >
              Desde (UTC)
            </label>
            <input
              id="audit-date-from"
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(0);
              }}
              className="w-full rounded-control border border-line bg-surface px-3 py-2 text-sm text-ink transition-colors focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
            />
          </div>

          <div>
            <label
              htmlFor="audit-date-to"
              className="mb-1 block text-xs font-medium text-muted"
            >
              Hasta (UTC)
            </label>
            <input
              id="audit-date-to"
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(0);
              }}
              className="w-full rounded-control border border-line bg-surface px-3 py-2 text-sm text-ink transition-colors focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
            />
          </div>
        </div>

        {hasFilters && (
          <div className="mt-3 flex justify-end">
            <Button variant="ghost" size="sm" onClick={handleResetFilters}>
              Limpiar filtros
            </Button>
          </div>
        )}
      </Card>

      {error && (
        <Alert
          variant="error"
          title="Error al consultar auditoría"
          actions={
            <Button variant="secondary" size="sm" onClick={() => void fetchLogs()}>
              Reintentar
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      {/* Tabla de eventos */}
      <Card padding="none">
        {loading && items.length === 0 ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-center gap-3 p-10 text-sm text-muted"
          >
            <Spinner size="sm" className="text-brand" />
            Cargando registro de auditoría…
          </div>
        ) : items.length === 0 ? (
          <div className="p-8">
            <EmptyState
              icon={<ShieldCheck strokeWidth={1.75} className="h-6 w-6" />}
              title={
                hasFilters
                  ? "No hay eventos que coincidan con los filtros"
                  : "Aún no hay eventos registrados"
              }
              description={
                hasFilters
                  ? "Ajusta o limpia los filtros de acción, resultado o fechas para ver otros registros."
                  : "Los accesos y operaciones relevantes del sistema aparecerán aquí automáticamente."
              }
              action={
                hasFilters ? (
                  <Button variant="secondary" size="sm" onClick={handleResetFilters}>
                    Limpiar filtros
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-line bg-canvas/70 text-xs font-semibold uppercase tracking-wider text-muted">
                    <th className="px-4 py-3">Fecha y hora</th>
                    <th className="px-4 py-3">Usuario</th>
                    <th className="px-4 py-3">Acción</th>
                    <th className="px-4 py-3">Recurso</th>
                    <th className="px-4 py-3">Resultado</th>
                    <th className="px-4 py-3">Detalle</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/80">
                  {items.map((item) => {
                    const outcomeInfo = getOutcomeBadge(item.outcome);
                    const roleLabel =
                      item.user_role === "admin" || item.user_role === "rrhh"
                        ? formatRoleLabel(item.user_role)
                        : item.user_role;
                    return (
                      <tr
                        key={item.id}
                        className="transition-colors hover:bg-canvas/50"
                      >
                        <td className="whitespace-nowrap px-4 py-3 text-xs tabular-nums text-muted">
                          {formatDateTime(item.created_at)}
                        </td>
                        <td className="px-4 py-3">
                          {item.user_name ? (
                            <div>
                              <p className="font-medium text-ink">{item.user_name}</p>
                              <p className="text-xs text-muted">
                                {item.user_email}
                                {roleLabel ? ` · ${roleLabel}` : ""}
                              </p>
                            </div>
                          ) : (
                            <span className="text-xs italic text-muted">
                              No identificado
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-ink">
                            {formatActionLabel(item.action)}
                          </p>
                          <p className="font-mono text-[11px] text-muted">
                            {item.action}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-muted">
                          {item.resource ?? "—"}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <Badge variant={outcomeInfo.variant}>{outcomeInfo.label}</Badge>
                        </td>
                        <td className="max-w-xs px-4 py-3 text-xs text-muted">
                          {item.detail ?? "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Paginación */}
            {total > PAGE_SIZE && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-xs text-muted">
                <span>
                  Mostrando {page * PAGE_SIZE + 1}–
                  {Math.min((page + 1) * PAGE_SIZE, total)} de {total}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={page === 0 || loading}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                  >
                    <ChevronLeft aria-hidden="true" className="h-4 w-4" />
                    Anterior
                  </Button>
                  <span className="tabular-nums">
                    Página {page + 1} de {totalPages}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={page + 1 >= totalPages || loading}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Siguiente
                    <ChevronRight aria-hidden="true" className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
