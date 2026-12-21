import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { RotateCcw, Save, SlidersHorizontal } from "lucide-react";
import {
  api,
  isAbortError,
  isApiError,
  type SystemSettingsResponse,
} from "../api";
import {
  Alert,
  Badge,
  Button,
  Card,
  PageHeader,
  Spinner,
  useToast,
} from "../components/ui";
import { formatDateTime, formatPercent1 } from "../utils/format";

function mapSettingsError(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 403) {
      return "Solo los administradores pueden modificar los parámetros generales.";
    }
    if (error.status === 422) {
      return (
        error.detail.trim() ||
        "Verifica los valores ingresados: deben estar dentro del rango permitido y el umbral alto debe superar al umbral elevado."
      );
    }
    if (error.status === 0) {
      return "No se pudo conectar con el servidor. Verifica que el backend esté activo.";
    }
    return error.detail.trim() || "No se pudieron guardar los parámetros generales.";
  }
  return "No se pudo conectar con el servidor. Inténtalo nuevamente.";
}

export function SettingsPage() {
  const abortRef = useRef<AbortController | null>(null);
  const { showToast } = useToast();

  const [settings, setSettings] = useState<SystemSettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [riskInput, setRiskInput] = useState("");
  const [highRiskInput, setHighRiskInput] = useState("");
  const [maxRowsInput, setMaxRowsInput] = useState("");

  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const hydrateForm = useCallback((data: SystemSettingsResponse) => {
    setSettings(data);
    setRiskInput(data.risk_threshold.toFixed(2));
    setHighRiskInput(data.high_risk_threshold.toFixed(2));
    setMaxRowsInput(String(data.max_csv_rows));
  }, []);

  const loadSettings = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setLoadError(null);
    try {
      const data = await api.getSettings({ signal: controller.signal });
      if (controller.signal.aborted) {
        return;
      }
      hydrateForm(data);
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      setLoadError(mapSettingsError(err));
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [hydrateForm]);

  useEffect(() => {
    void loadSettings();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadSettings]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setSaveMessage(null);

    const riskVal = Number(riskInput);
    const highVal = Number(highRiskInput);
    const maxRowsVal = Number(maxRowsInput);

    if (!Number.isFinite(riskVal) || riskVal < 0.05 || riskVal > 0.95) {
      setFormError("El umbral de riesgo elevado debe estar entre 0.05 y 0.95.");
      return;
    }
    if (!Number.isFinite(highVal) || highVal < 0.1 || highVal > 0.98) {
      setFormError("El umbral de riesgo alto debe estar entre 0.10 y 0.98.");
      return;
    }
    if (highVal <= riskVal) {
      setFormError(
        "El umbral de riesgo alto debe ser estrictamente mayor que el umbral de riesgo elevado.",
      );
      return;
    }
    if (!Number.isInteger(maxRowsVal) || maxRowsVal < 100 || maxRowsVal > 5000) {
      setFormError(
        "El límite máximo de filas por carga CSV debe ser un número entero entre 100 y 5000.",
      );
      return;
    }

    setSaving(true);
    try {
      const updated = await api.updateSettings({
        risk_threshold: Number(riskVal.toFixed(4)),
        high_risk_threshold: Number(highVal.toFixed(4)),
        max_csv_rows: maxRowsVal,
      });
      hydrateForm(updated);
      const msg = "Parámetros generales actualizados y registrados en auditoría.";
      setSaveMessage(msg);
      showToast(msg, "success");
    } catch (err) {
      setFormError(mapSettingsError(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    setFormError(null);
    setSaveMessage(null);
    setResetting(true);
    try {
      const reset = await api.resetSettings();
      hydrateForm(reset);
      setConfirmingReset(false);
      const msg = "Parámetros restablecidos a sus valores por defecto.";
      setSaveMessage(msg);
      showToast(msg, "info");
    } catch (err) {
      setFormError(mapSettingsError(err));
    } finally {
      setResetting(false);
    }
  }

  const parsedRisk = Number(riskInput);
  const parsedHigh = Number(highRiskInput);
  const previewValid =
    Number.isFinite(parsedRisk) &&
    Number.isFinite(parsedHigh) &&
    parsedRisk >= 0.05 &&
    parsedHigh <= 0.98 &&
    parsedHigh > parsedRisk;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Parámetros generales"
        description="Configura los umbrales de clasificación de riesgo y límites operativos del sistema. Todos los cambios quedan registrados en la auditoría."
        actions={
          settings &&
          (confirmingReset ? (
            <div className="inline-flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-risk-high">
                ¿Restablecer valores por defecto?
              </span>
              <Button
                variant="danger"
                size="sm"
                loading={resetting}
                onClick={() => void handleReset()}
              >
                {resetting ? "Restableciendo…" : "Confirmar"}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={resetting}
                onClick={() => setConfirmingReset(false)}
              >
                Cancelar
              </Button>
            </div>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              disabled={loading || saving}
              onClick={() => setConfirmingReset(true)}
            >
              <RotateCcw aria-hidden="true" className="h-4 w-4 text-muted" />
              Restablecer por defecto
            </Button>
          ))
        }
      />

      {loading && (
        <Card
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 text-sm text-muted"
        >
          <Spinner size="sm" className="text-brand" />
          Cargando parámetros vigentes…
        </Card>
      )}

      {!loading && loadError && (
        <Alert
          variant="error"
          title="No se pudieron cargar los parámetros"
          actions={
            <Button variant="secondary" size="sm" onClick={() => void loadSettings()}>
              Reintentar
            </Button>
          }
        >
          {loadError}
        </Alert>
      )}

      {!loading && !loadError && settings && (
        <div className="grid items-start gap-6 lg:grid-cols-3">
          <Card as="section" padding="md" className="lg:col-span-2">
            <form onSubmit={handleSubmit} noValidate className="space-y-5">
              {/* Umbral de riesgo elevado */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="setting-risk-threshold"
                    className="text-sm font-semibold text-ink"
                  >
                    Umbral de riesgo elevado (probabilidad de corte)
                  </label>
                  <Badge
                    variant={settings.risk_threshold_is_custom ? "marca" : "neutro"}
                  >
                    {settings.risk_threshold_is_custom
                      ? "Personalizado"
                      : `Por defecto (${settings.risk_threshold_default.toFixed(2)})`}
                  </Badge>
                </div>
                <input
                  id="setting-risk-threshold"
                  type="number"
                  step="0.01"
                  min="0.05"
                  max="0.95"
                  value={riskInput}
                  onChange={(e) => setRiskInput(e.target.value)}
                  disabled={saving || resetting}
                  className="w-full rounded-control border border-line bg-surface px-3 py-2 text-sm tabular-nums text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                />
                <p className="text-xs text-muted">
                  Rango permitido: 0.05 a 0.95. Colaboradores con probabilidad igual o
                  superior se marcan en riesgo elevado y son elegibles para generar plan de
                  retención con IA. Valor del modelo:{" "}
                  <strong className="text-ink">
                    {settings.risk_threshold_default.toFixed(2)} (
                    {formatPercent1(settings.risk_threshold_default)})
                  </strong>
                  .
                </p>
              </div>

              {/* Umbral de riesgo alto */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="setting-high-risk-threshold"
                    className="text-sm font-semibold text-ink"
                  >
                    Umbral de riesgo alto (prioridad crítica)
                  </label>
                  <Badge
                    variant={
                      settings.high_risk_threshold_is_custom ? "marca" : "neutro"
                    }
                  >
                    {settings.high_risk_threshold_is_custom
                      ? "Personalizado"
                      : `Por defecto (${settings.high_risk_threshold_default.toFixed(2)})`}
                  </Badge>
                </div>
                <input
                  id="setting-high-risk-threshold"
                  type="number"
                  step="0.01"
                  min="0.10"
                  max="0.98"
                  value={highRiskInput}
                  onChange={(e) => setHighRiskInput(e.target.value)}
                  disabled={saving || resetting}
                  className="w-full rounded-control border border-line bg-surface px-3 py-2 text-sm tabular-nums text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                />
                <p className="text-xs text-muted">
                  Rango permitido: 0.10 a 0.98 (siempre mayor que el umbral de riesgo
                  elevado). Separa los niveles de riesgo medio y alto.
                </p>
              </div>

              {/* Límite máximo de filas CSV */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="setting-max-csv-rows"
                    className="text-sm font-semibold text-ink"
                  >
                    Límite máximo de filas por carga CSV
                  </label>
                  <Badge
                    variant={settings.max_csv_rows_is_custom ? "marca" : "neutro"}
                  >
                    {settings.max_csv_rows_is_custom
                      ? "Personalizado"
                      : `Por defecto (${settings.max_csv_rows_default})`}
                  </Badge>
                </div>
                <input
                  id="setting-max-csv-rows"
                  type="number"
                  step="50"
                  min="100"
                  max="5000"
                  value={maxRowsInput}
                  onChange={(e) => setMaxRowsInput(e.target.value)}
                  disabled={saving || resetting}
                  className="w-full rounded-control border border-line bg-surface px-3 py-2 text-sm tabular-nums text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                />
                <p className="text-xs text-muted">
                  Rango permitido: 100 a 5000 empleados por archivo o sincronización CSV.
                </p>
              </div>

              {formError && <Alert variant="error">{formError}</Alert>}
              {saveMessage && <Alert variant="success">{saveMessage}</Alert>}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button
                  type="submit"
                  variant="primary"
                  loading={saving}
                  disabled={saving || resetting}
                >
                  <Save aria-hidden="true" className="h-4 w-4" />
                  {saving ? "Guardando cambios…" : "Guardar parámetros"}
                </Button>
              </div>
            </form>
          </Card>

          {/* Panel lateral: vista previa de franjas y trazabilidad */}
          <div className="space-y-4">
            <Card as="aside" padding="md">
              <div className="flex items-center gap-2">
                <SlidersHorizontal
                  aria-hidden="true"
                  className="h-4 w-4 text-brand"
                />
                <h3 className="text-section-title text-ink">Franjas de riesgo</h3>
              </div>
              {previewValid ? (
                <ul className="mt-3 space-y-2 text-xs">
                  <li className="flex items-center justify-between rounded-lg border border-risk-low/25 bg-risk-low-soft/60 px-3 py-2">
                    <span className="font-semibold text-risk-low">Riesgo bajo</span>
                    <span className="tabular-nums text-ink">
                      &lt; {formatPercent1(parsedRisk)}
                    </span>
                  </li>
                  <li className="flex items-center justify-between rounded-lg border border-risk-mid/25 bg-risk-mid-soft/60 px-3 py-2">
                    <span className="font-semibold text-risk-mid">Riesgo medio</span>
                    <span className="tabular-nums text-ink">
                      {formatPercent1(parsedRisk)} – {formatPercent1(parsedHigh)}
                    </span>
                  </li>
                  <li className="flex items-center justify-between rounded-lg border border-risk-high/25 bg-risk-high-soft/60 px-3 py-2">
                    <span className="font-semibold text-risk-high">Riesgo alto</span>
                    <span className="tabular-nums text-ink">
                      ≥ {formatPercent1(parsedHigh)}
                    </span>
                  </li>
                </ul>
              ) : (
                <p className="mt-3 text-xs text-muted">
                  Corrige los umbrales para ver las franjas de clasificación.
                </p>
              )}
              <p className="mt-3 text-xs leading-relaxed text-muted">
                Al modificar el umbral de riesgo elevado, recuerda recalcular las cargas ya
                evaluadas desde <strong>Cargas CSV</strong> para actualizar el conteo en el
                panel.
              </p>
            </Card>

            <Card as="aside" padding="md">
              <h3 className="text-section-title text-ink">Última actualización</h3>
              <p className="mt-2 text-xs text-muted">
                {settings.updated_at ? (
                  <>
                    Modificado el{" "}
                    <strong className="text-ink">
                      {formatDateTime(settings.updated_at)}
                    </strong>
                    {settings.updated_by_name ? (
                      <>
                        {" "}
                        por{" "}
                        <strong className="text-ink">
                          {settings.updated_by_name}
                        </strong>
                      </>
                    ) : null}
                    .
                  </>
                ) : (
                  "Se están utilizando los valores por defecto del sistema y del modelo."
                )}
              </p>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
