import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  api,
  isApiError,
  type CsvValidationError,
  type DatasetListItem,
  type DatasetUploadResponse,
  type PredictionResponse,
} from "../api";
import { MAX_CSV_SIZE_LABEL, validateCsvFile } from "../utils/csvValidation";
import { formatDateTime, formatFileSize, formatPercent } from "../utils/format";

const MAX_DISPLAYED_ERRORS = 20;

export function DatasetsPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Estado de subida de CSV
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadSuccess, setUploadSuccess] = useState<DatasetUploadResponse | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [csvErrors, setCsvErrors] = useState<CsvValidationError[]>([]);

  // Estado de lista de cargas
  const [datasets, setDatasets] = useState<DatasetListItem[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  // Estado de predicción por dataset
  const [predictingIds, setPredictingIds] = useState<Record<number, boolean>>({});
  const [predictions, setPredictions] = useState<Record<number, PredictionResponse>>({});
  const [predictionErrors, setPredictionErrors] = useState<Record<number, string>>({});

  const loadDatasets = useCallback(async () => {
    setListLoading(true);
    setListError(null);
    try {
      const items = await api.listDatasets();
      setDatasets(items);
    } catch (error) {
      if (isApiError(error)) {
        setListError(error.detail);
      } else {
        setListError("No se pudo cargar la lista de archivos registrados.");
      }
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDatasets();
  }, [loadDatasets]);

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    setUploadSuccess(null);
    setUploadError(null);
    setCsvErrors([]);

    if (!file) {
      setSelectedFile(null);
      setFileError(null);
      return;
    }

    const validation = validateCsvFile(file);
    if (!validation.valid) {
      setSelectedFile(null);
      setFileError(validation.error ?? "Archivo inválido.");
      return;
    }

    setSelectedFile(file);
    setFileError(null);
  }

  async function handleUploadSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUploadSuccess(null);
    setUploadError(null);
    setCsvErrors([]);

    const validation = validateCsvFile(selectedFile);
    if (!validation.valid || !selectedFile) {
      setFileError(validation.error ?? "Selecciona un archivo CSV válido.");
      return;
    }

    setUploading(true);
    try {
      const result = await api.uploadDataset(selectedFile);
      setUploadSuccess(result);
      setSelectedFile(null);
      setFileError(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      await loadDatasets();
    } catch (error) {
      if (isApiError(error)) {
        setUploadError(error.detail);
        if (error.status === 400 && error.errors && error.errors.length > 0) {
          setCsvErrors(error.errors.slice(0, MAX_DISPLAYED_ERRORS));
        }
      } else {
        setUploadError("Ocurrió un error al subir el archivo. Inténtalo nuevamente.");
      }
    } finally {
      setUploading(false);
    }
  }

  async function handlePredict(datasetId: number) {
    setPredictingIds((prev) => ({ ...prev, [datasetId]: true }));
    setPredictionErrors((prev) => {
      const next = { ...prev };
      delete next[datasetId];
      return next;
    });

    try {
      const result = await api.predictDataset(datasetId);
      setPredictions((prev) => ({ ...prev, [datasetId]: result }));
    } catch (error) {
      const message = isApiError(error)
        ? error.detail
        : "No se pudo calcular el riesgo para esta carga.";
      setPredictionErrors((prev) => ({ ...prev, [datasetId]: message }));
    } finally {
      setPredictingIds((prev) => ({ ...prev, [datasetId]: false }));
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-semibold text-ink">Carga de empleados (CSV)</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Sube el archivo CSV con los registros de colaboradores. El sistema valida el esquema
          antes de almacenar la carga y permite calcular el riesgo de renuncia por lote.
        </p>
      </div>

      {/* Sección superior: formulario de subida + reglas */}
      <div className="grid gap-6 lg:grid-cols-3">
        <section
          aria-labelledby="upload-section-heading"
          className="rounded-card border border-line bg-surface p-6 shadow-sm lg:col-span-2"
        >
          <h3 id="upload-section-heading" className="text-lg font-semibold text-ink">
            Subir nuevo archivo
          </h3>

          <form onSubmit={handleUploadSubmit} noValidate className="mt-4 space-y-4">
            <div className="rounded-card border-2 border-dashed border-brand/35 bg-canvas/70 p-6">
              <label
                htmlFor="csv-file-input"
                className="block text-sm font-semibold text-ink"
              >
                Archivo CSV de colaboradores (máximo {MAX_CSV_SIZE_LABEL})
              </label>
              <p id="csv-file-help" className="mt-1 text-xs text-muted">
                Solo se aceptan archivos con extensión .csv en codificación UTF-8.
              </p>

              <input
                ref={fileInputRef}
                id="csv-file-input"
                name="file"
                type="file"
                accept=".csv,text/csv"
                aria-describedby="csv-file-help"
                disabled={uploading}
                onChange={handleFileChange}
                className="mt-3 block w-full cursor-pointer rounded-lg border border-line bg-surface text-sm text-ink file:mr-4 file:cursor-pointer file:border-0 file:bg-brand-soft file:px-4 file:py-2 file:text-sm file:font-semibold file:text-brand hover:file:bg-brand/15 disabled:cursor-not-allowed disabled:opacity-60"
              />

              {selectedFile && !fileError && (
                <p className="mt-3 text-xs font-medium text-ink">
                  Archivo seleccionado:{" "}
                  <span className="font-semibold text-brand">{selectedFile.name}</span> (
                  {formatFileSize(selectedFile.size)})
                </p>
              )}

              {fileError && (
                <p
                  role="alert"
                  className="mt-3 rounded-lg border border-risk-high/30 bg-risk-high-soft px-3 py-2 text-sm font-medium text-risk-high"
                >
                  {fileError}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={uploading || !selectedFile || Boolean(fileError)}
                className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-brand-ink transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                {uploading ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="h-4 w-4 animate-spin rounded-full border-2 border-brand-ink border-t-transparent"
                    />
                    Subiendo y validando…
                  </>
                ) : (
                  "Subir archivo CSV"
                )}
              </button>
            </div>
          </form>

          {/* Resultado exitoso de la carga */}
          {uploadSuccess && (
            <div
              role="status"
              aria-live="polite"
              className="mt-5 rounded-card border border-risk-low/30 bg-risk-low-soft/60 p-4"
            >
              <p className="text-sm font-semibold text-risk-low">
                Archivo cargado correctamente: {uploadSuccess.filename}
              </p>
              <p className="mt-1 text-sm text-ink">
                Filas cargadas:{" "}
                <strong className="font-semibold">{uploadSuccess.rows}</strong> · Fecha:{" "}
                <span>{formatDateTime(uploadSuccess.created_at)}</span>
              </p>

              {uploadSuccess.warnings.length > 0 && (
                <div className="mt-3 rounded-lg border border-risk-mid/30 bg-risk-mid-soft px-3.5 py-2.5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-risk-mid">
                    Advertencias
                  </p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-ink">
                    {uploadSuccess.warnings.map((warning, index) => (
                      <li key={`${index}-${warning}`}>{warning}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Error de subida y tabla de errores 400 */}
          {uploadError && (
            <div
              role="alert"
              className="mt-5 rounded-card border border-risk-high/30 bg-risk-high-soft/70 p-4"
            >
              <p className="text-sm font-semibold text-risk-high">{uploadError}</p>

              {csvErrors.length > 0 && (
                <div className="mt-3">
                  <p className="text-xs text-muted">
                    Mostrando {csvErrors.length} error(es) de validación (máximo{" "}
                    {MAX_DISPLAYED_ERRORS}):
                  </p>
                  <div className="mt-2 overflow-x-auto rounded-lg border border-line bg-surface">
                    <table className="w-full border-collapse text-left text-sm">
                      <thead>
                        <tr className="border-b border-line bg-canvas text-xs uppercase tracking-wide text-muted">
                          <th scope="col" className="px-3 py-2 font-semibold">
                            Fila
                          </th>
                          <th scope="col" className="px-3 py-2 font-semibold">
                            Columna
                          </th>
                          <th scope="col" className="px-3 py-2 font-semibold">
                            Mensaje
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {csvErrors.map((item, index) => (
                          <tr
                            key={`${item.row}-${item.column}-${index}`}
                            className="border-b border-line last:border-b-0"
                          >
                            <td className="whitespace-nowrap px-3 py-2 font-medium tabular-nums text-ink">
                              {item.row}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-ink">
                              {item.column}
                            </td>
                            <td className="px-3 py-2 text-ink">{item.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        <aside
          aria-labelledby="validation-rules-heading"
          className="rounded-card border border-line bg-surface p-6 shadow-sm"
        >
          <h3 id="validation-rules-heading" className="text-base font-semibold text-ink">
            Reglas de validación
          </h3>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-muted">
            <li>Solo archivos con extensión .csv y tamaño máximo de {MAX_CSV_SIZE_LABEL}.</li>
            <li>Debe incluir las columnas requeridas del esquema de colaboradores.</li>
            <li>Si existen errores de formato o rango, se muestran hasta 20 detalles por fila.</li>
            <li>
              Las columnas con atributos sensibles se excluyen automáticamente por política del
              sistema.
            </li>
            <li>Los datos personales nunca se muestran en registros internos ni consola.</li>
          </ul>
        </aside>
      </div>

      {/* Sección inferior: historial de cargas */}
      <section
        aria-labelledby="datasets-list-heading"
        className="rounded-card border border-line bg-surface p-6 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 id="datasets-list-heading" className="text-lg font-semibold text-ink">
              Cargas registradas
            </h3>
            <p className="text-sm text-muted">
              Ejecuta el cálculo de riesgo sobre cualquiera de las cargas almacenadas.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadDatasets()}
            disabled={listLoading}
            className="rounded-lg border border-brand bg-surface px-3.5 py-2 text-sm font-semibold text-brand transition-colors hover:bg-brand-soft disabled:cursor-not-allowed disabled:opacity-60"
          >
            Actualizar lista
          </button>
        </div>

        {listLoading && (
          <div
            role="status"
            aria-live="polite"
            className="mt-6 flex items-center gap-3 rounded-lg border border-line bg-canvas px-4 py-6 text-sm text-muted"
          >
            <span
              aria-hidden="true"
              className="h-4 w-4 animate-spin rounded-full border-2 border-brand border-t-transparent"
            />
            Cargando listado de archivos…
          </div>
        )}

        {!listLoading && listError && (
          <div
            role="alert"
            className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-risk-high/30 bg-risk-high-soft px-4 py-4 text-sm text-risk-high"
          >
            <span className="font-medium">{listError}</span>
            <button
              type="button"
              onClick={() => void loadDatasets()}
              className="rounded-lg bg-surface px-3 py-1.5 text-xs font-semibold text-risk-high ring-1 ring-risk-high/30 hover:bg-canvas"
            >
              Reintentar
            </button>
          </div>
        )}

        {!listLoading && !listError && datasets.length === 0 && (
          <div className="mt-6 rounded-lg border border-dashed border-line bg-canvas px-4 py-8 text-center">
            <p className="text-sm font-semibold text-ink">No hay cargas registradas todavía</p>
            <p className="mt-1 text-sm text-muted">
              Sube tu primer archivo CSV en el formulario superior para comenzar a evaluar el
              riesgo de renuncia.
            </p>
          </div>
        )}

        {!listLoading && !listError && datasets.length > 0 && (
          <div className="mt-5 space-y-4">
            {datasets.map((dataset) => {
              const isPredicting = Boolean(predictingIds[dataset.id]);
              const prediction = predictions[dataset.id];
              const predictionError = predictionErrors[dataset.id];

              return (
                <article
                  key={dataset.id}
                  className="rounded-card border border-line bg-canvas/40 p-4 transition-colors hover:bg-canvas/80"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <h4 className="truncate text-base font-semibold text-ink">
                        {dataset.filename}
                      </h4>
                      <p className="mt-0.5 text-sm text-muted">
                        <span className="font-medium text-ink">{dataset.rows} filas</span> ·
                        Cargado el {formatDateTime(dataset.created_at)}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <Link
                        to={`/datasets/${dataset.id}/employees`}
                        className="inline-flex items-center justify-center rounded-lg border border-brand bg-surface px-4 py-2 text-sm font-semibold text-brand transition-colors hover:bg-brand-soft"
                      >
                        Ver empleados
                      </Link>
                      <button
                        type="button"
                        onClick={() => void handlePredict(dataset.id)}
                        disabled={isPredicting}
                        className="inline-flex items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-brand-ink transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {isPredicting ? (
                          <>
                            <span
                              aria-hidden="true"
                              className="h-4 w-4 animate-spin rounded-full border-2 border-brand-ink border-t-transparent"
                            />
                            Calculando…
                          </>
                        ) : (
                          "Calcular riesgo"
                        )}
                      </button>
                    </div>
                  </div>

                  {predictionError && (
                    <div
                      role="alert"
                      className="mt-3 rounded-lg border border-risk-high/30 bg-risk-high-soft px-3.5 py-2.5 text-sm font-medium text-risk-high"
                    >
                      {predictionError}
                    </div>
                  )}

                  {prediction && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-line bg-surface p-3.5 sm:grid-cols-4"
                    >
                      <div>
                        <p className="text-xs text-muted">Empleados</p>
                        <p className="mt-0.5 text-xl font-bold tabular-nums text-ink">
                          {prediction.employees}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted">En riesgo</p>
                        <p className="mt-0.5 text-xl font-bold tabular-nums text-risk-high">
                          {prediction.at_risk}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted">Umbral</p>
                        <p className="mt-0.5 text-xl font-bold tabular-nums text-ink">
                          {prediction.threshold.toFixed(2)}{" "}
                          <span className="text-xs font-normal text-muted">
                            ({formatPercent(prediction.threshold)})
                          </span>
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted">Versión del modelo</p>
                        <p className="mt-0.5 text-xl font-bold text-brand">
                          {prediction.model_version.startsWith("v")
                            ? prediction.model_version
                            : `v${prediction.model_version}`}
                        </p>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
