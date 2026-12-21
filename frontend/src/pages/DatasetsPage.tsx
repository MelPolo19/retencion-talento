import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import { Link } from "react-router-dom";
import { Download, FileSpreadsheet, FileUp, RefreshCw, Trash2, Upload } from "lucide-react";
import {
  api,
  isApiError,
  type CsvValidationError,
  type DatasetListItem,
  type DatasetSyncResponse,
  type DatasetUploadResponse,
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
  Spinner,
  useToast,
} from "../components/ui";
import { downloadCsvTemplate } from "../utils/csvTemplate";
import { MAX_CSV_SIZE_LABEL, validateCsvFile } from "../utils/csvValidation";
import { formatModelVersion } from "../utils/dashboard";
import { formatDateTime, formatFileSize, formatPercent } from "../utils/format";

const MAX_DISPLAYED_ERRORS = 20;

export function DatasetsPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadSectionRef = useRef<HTMLElement | null>(null);
  const { showToast } = useToast();

  // Estado de subida / sincronización de CSV
  const [syncTarget, setSyncTarget] = useState<DatasetListItem | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadSuccess, setUploadSuccess] = useState<DatasetUploadResponse | null>(null);
  const [syncSuccess, setSyncSuccess] = useState<DatasetSyncResponse | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [csvErrors, setCsvErrors] = useState<CsvValidationError[]>([]);
  const dragDepthRef = useRef(0);

  // Estado de lista de cargas
  const [datasets, setDatasets] = useState<DatasetListItem[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  // Estado de predicción por dataset
  const [predictingIds, setPredictingIds] = useState<Record<number, boolean>>({});
  const [predictions, setPredictions] = useState<Record<number, PredictionResponse>>({});
  const [predictionErrors, setPredictionErrors] = useState<Record<number, string>>({});

  // Estado de eliminación de cargas (solo una confirmación abierta a la vez)
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<number | null>(null);
  const [deletingIds, setDeletingIds] = useState<Record<number, boolean>>({});
  const [deleteError, setDeleteError] = useState<string | null>(null);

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

  function applySelectedFile(file: File | null) {
    setUploadSuccess(null);
    setSyncSuccess(null);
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

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    applySelectedFile(file);
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (uploading) {
      return;
    }
    dragDepthRef.current += 1;
    setIsDragging(true);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!uploading) {
      event.dataTransfer.dropEffect = "copy";
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (uploading) {
      return;
    }
    const droppedFile = event.dataTransfer.files?.[0] ?? null;
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    applySelectedFile(droppedFile);
  }

  async function handleUploadSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUploadSuccess(null);
    setSyncSuccess(null);
    setUploadError(null);
    setCsvErrors([]);

    const validation = validateCsvFile(selectedFile);
    if (!validation.valid || !selectedFile) {
      setFileError(validation.error ?? "Selecciona un archivo CSV válido.");
      return;
    }

    setUploading(true);
    try {
      if (syncTarget !== null) {
        const result = await api.syncDataset(syncTarget.id, selectedFile);
        setSyncSuccess(result);
        showToast(
          `Sincronización completada: ${result.updated} actualizado(s), ${result.created} agregado(s).`,
          "success",
        );
      } else {
        const result = await api.uploadDataset(selectedFile);
        setUploadSuccess(result);
        showToast(`Archivo "${result.filename}" cargado (${result.rows} filas).`, "success");
      }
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
        setUploadError(
          syncTarget !== null
            ? "Ocurrió un error al sincronizar el archivo. Inténtalo nuevamente."
            : "Ocurrió un error al subir el archivo. Inténtalo nuevamente.",
        );
      }
    } finally {
      setUploading(false);
    }
  }

  function handleStartSync(dataset: DatasetListItem) {
    setSyncTarget(dataset);
    setUploadSuccess(null);
    setSyncSuccess(null);
    setUploadError(null);
    setCsvErrors([]);
    setConfirmingDeleteId(null);
    uploadSectionRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }

  function handleCancelSyncMode() {
    setSyncTarget(null);
    setSyncSuccess(null);
    setUploadError(null);
    setCsvErrors([]);
  }

  async function handleDeleteDataset(dataset: DatasetListItem) {
    if (deletingIds[dataset.id]) {
      return;
    }

    setDeleteError(null);
    setDeletingIds((prev) => ({ ...prev, [dataset.id]: true }));

    try {
      await api.deleteDataset(dataset.id);
      setDatasets((prev) => prev.filter((item) => item.id !== dataset.id));
      setConfirmingDeleteId((prev) => (prev === dataset.id ? null : prev));
      setUploadSuccess((prev) => (prev?.id === dataset.id ? null : prev));
      setSyncTarget((prev) => (prev?.id === dataset.id ? null : prev));
      setSyncSuccess((prev) => (prev?.dataset_id === dataset.id ? null : prev));
      setPredictions((prev) => {
        const next = { ...prev };
        delete next[dataset.id];
        return next;
      });
      setPredictionErrors((prev) => {
        const next = { ...prev };
        delete next[dataset.id];
        return next;
      });
      showToast(`Carga "${dataset.filename}" eliminada correctamente.`, "info");
    } catch (error) {
      const message = isApiError(error)
        ? error.detail
        : "No se pudo eliminar la carga de datos. Inténtalo nuevamente.";
      setDeleteError(message);
      setConfirmingDeleteId((prev) => (prev === dataset.id ? null : prev));
    } finally {
      setDeletingIds((prev) => ({ ...prev, [dataset.id]: false }));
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
      setDatasets((prev) =>
        prev.map((item) =>
          item.id === datasetId
            ? { ...item, predicted: true, at_risk_count: result.at_risk }
            : item,
        ),
      );
      showToast(
        `Riesgo calculado: ${result.at_risk} de ${result.employees} en riesgo elevado.`,
        "success",
      );
    } catch (error) {
      const message = isApiError(error)
        ? error.detail
        : "No se pudo calcular el riesgo para esta carga.";
      setPredictionErrors((prev) => ({ ...prev, [datasetId]: message }));
    } finally {
      setPredictingIds((prev) => ({ ...prev, [datasetId]: false }));
    }
  }

  function handleDownloadTemplate() {
    downloadCsvTemplate();
    showToast("Plantilla CSV descargada (sin columnas sensibles).", "info");
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Carga de empleados (CSV)"
        description="Sube el archivo CSV con los registros de colaboradores. El sistema valida el esquema antes de almacenar la carga y permite calcular el riesgo de renuncia por lote."
        actions={
          <Button variant="outline" size="sm" onClick={handleDownloadTemplate}>
            <Download aria-hidden="true" strokeWidth={1.75} className="h-3.5 w-3.5" />
            Descargar plantilla CSV
          </Button>
        }
      />

      {/* Sección superior: formulario de subida + reglas */}
      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Card
          as="section"
          padding="md"
          aria-labelledby="upload-section-heading"
          className="lg:col-span-2"
        >
          <div
            ref={(el) => {
              uploadSectionRef.current = el;
            }}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <h3 id="upload-section-heading" className="text-section-title text-ink">
              {syncTarget
                ? `Sincronizar carga #${syncTarget.id} (${syncTarget.filename})`
                : "Subir nuevo archivo"}
            </h3>
            {syncTarget && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleCancelSyncMode}
              >
                Volver a nueva carga
              </Button>
            )}
          </div>

          {syncTarget && (
            <Alert variant="info" className="mt-3">
              Los empleados existentes se actualizarán por{" "}
              <code className="font-mono text-xs">EmployeeNumber</code>, los nuevos se
              agregarán y el historial previo de evaluaciones y planes quedará intacto.
            </Alert>
          )}

          <form onSubmit={handleUploadSubmit} noValidate className="mt-4 space-y-4">
            <div
              data-testid="csv-dropzone"
              onDragEnter={handleDragEnter}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={[
                "rounded-card border-2 border-dashed p-5 transition-all duration-150 sm:p-6",
                isDragging
                  ? "border-brand bg-brand-soft/60 ring-4 ring-brand/10"
                  : "border-brand/25 bg-gradient-to-b from-canvas/80 to-canvas/40 hover:border-brand/45",
              ].join(" ")}
            >
              <div className="flex items-start gap-3.5">
                <div
                  aria-hidden="true"
                  className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-brand/15 bg-surface text-brand shadow-button dark:border-brand-400/25 dark:text-brand-300"
                >
                  <Upload strokeWidth={1.75} className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <label
                    htmlFor="csv-file-input"
                    className="block text-sm font-medium text-ink"
                  >
                    Archivo CSV de colaboradores (máximo {MAX_CSV_SIZE_LABEL})
                  </label>
                  <p id="csv-file-help" className="mt-0.5 text-xs text-muted">
                    {isDragging
                      ? "Suelta el archivo .csv aquí para seleccionarlo."
                      : "Arrastra y suelta un archivo .csv aquí o selecciónalo desde tu equipo (codificación UTF-8)."}
                  </p>
                </div>
              </div>

              <input
                ref={fileInputRef}
                id="csv-file-input"
                name="file"
                type="file"
                accept=".csv,text/csv"
                aria-describedby="csv-file-help"
                disabled={uploading}
                onChange={handleFileChange}
                className="mt-4 block w-full cursor-pointer rounded-control border border-line bg-surface text-sm text-ink file:mr-4 file:cursor-pointer file:border-0 file:border-r file:border-line file:bg-brand-soft file:px-4 file:py-2 file:text-xs file:font-medium file:text-brand hover:file:bg-brand/15 disabled:cursor-not-allowed disabled:opacity-60 dark:file:text-brand-300"
              />

              {selectedFile && !fileError && (
                <p className="mt-3 text-xs text-muted">
                  Archivo seleccionado:{" "}
                  <span className="font-semibold text-ink">{selectedFile.name}</span>{" "}
                  <span className="tabular-nums">({formatFileSize(selectedFile.size)})</span>
                </p>
              )}

              {fileError && (
                <Alert variant="error" className="mt-3">
                  {fileError}
                </Alert>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={uploading}
                disabled={uploading || !selectedFile || Boolean(fileError)}
              >
                {uploading
                  ? syncTarget
                    ? "Sincronizando y validando…"
                    : "Subiendo y validando…"
                  : syncTarget
                    ? "Sincronizar empleados"
                    : "Subir archivo CSV"}
              </Button>
            </div>
          </form>

          {/* Resultado exitoso de la sincronización (HU08) */}
          {syncSuccess && (
            <Alert
              variant="success"
              title={`Sincronización completada sobre ${syncSuccess.filename}`}
              className="mt-5"
            >
              <p className="text-sm text-ink">
                Actualizados:{" "}
                <strong className="font-semibold tabular-nums">
                  {syncSuccess.updated}
                </strong>{" "}
                · Agregados:{" "}
                <strong className="font-semibold tabular-nums">
                  {syncSuccess.created}
                </strong>{" "}
                · Sin cambios:{" "}
                <strong className="font-semibold tabular-nums">
                  {syncSuccess.unchanged_existing}
                </strong>{" "}
                · Total en la carga:{" "}
                <strong className="font-semibold tabular-nums">
                  {syncSuccess.total_rows}
                </strong>
              </p>
              <p className="mt-1 text-xs text-muted">
                El historial previo de evaluaciones y planes quedó intacto. Ejecuta
                &laquo;Recalcular riesgo&raquo; para actualizar las probabilidades con los
                nuevos datos.
              </p>

              {syncSuccess.warnings.length > 0 && (
                <div className="mt-3 rounded-control border border-risk-mid/25 bg-risk-mid-soft px-3.5 py-2.5">
                  <p className="text-xs font-semibold text-risk-mid">Advertencias</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-ink">
                    {syncSuccess.warnings.map((warning, index) => (
                      <li key={`${index}-${warning}`}>{warning}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  loading={Boolean(predictingIds[syncSuccess.dataset_id])}
                  onClick={() => void handlePredict(syncSuccess.dataset_id)}
                >
                  {predictingIds[syncSuccess.dataset_id]
                    ? "Calculando…"
                    : "Recalcular riesgo ahora"}
                </Button>
                <Link
                  to={`/datasets/${syncSuccess.dataset_id}/employees`}
                  state={{
                    datasetFilename: syncSuccess.filename,
                    threshold: predictions[syncSuccess.dataset_id]?.threshold ?? null,
                  }}
                  className={buttonClasses({ variant: "secondary", size: "sm" })}
                >
                  Ver lista de empleados
                  <span aria-hidden="true">→</span>
                </Link>
              </div>
            </Alert>
          )}

          {/* Resultado exitoso de la carga */}
          {uploadSuccess && (
            <Alert
              variant="success"
              title={`Archivo cargado correctamente: ${uploadSuccess.filename}`}
              className="mt-5"
            >
              <p className="text-sm text-ink">
                Filas cargadas:{" "}
                <strong className="font-semibold tabular-nums">{uploadSuccess.rows}</strong> ·
                Fecha: <span>{formatDateTime(uploadSuccess.created_at)}</span>
              </p>

              {uploadSuccess.warnings.length > 0 && (
                <div className="mt-3 rounded-control border border-risk-mid/25 bg-risk-mid-soft px-3.5 py-2.5">
                  <p className="text-xs font-semibold text-risk-mid">Advertencias</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-ink">
                    {uploadSuccess.warnings.map((warning, index) => (
                      <li key={`${index}-${warning}`}>{warning}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  loading={Boolean(predictingIds[uploadSuccess.id])}
                  onClick={() => void handlePredict(uploadSuccess.id)}
                >
                  {predictingIds[uploadSuccess.id]
                    ? "Calculando…"
                    : "Calcular riesgo ahora"}
                </Button>
                <Link
                  to={`/datasets/${uploadSuccess.id}/employees`}
                  state={{
                    datasetFilename: uploadSuccess.filename,
                    threshold: predictions[uploadSuccess.id]?.threshold ?? null,
                  }}
                  className={buttonClasses({ variant: "secondary", size: "sm" })}
                >
                  Ver lista de empleados
                  <span aria-hidden="true">→</span>
                </Link>
              </div>
            </Alert>
          )}

          {/* Error de subida y tabla compacta de errores 400 */}
          {uploadError && (
            <Alert
              variant="error"
              title={csvErrors.length > 0 ? uploadError : undefined}
              className="mt-5"
            >
              {csvErrors.length === 0 ? (
                uploadError
              ) : (
                <div className="mt-2">
                  <p className="text-xs text-muted">
                    Mostrando {csvErrors.length} error(es) de validación (máximo{" "}
                    {MAX_DISPLAYED_ERRORS}):
                  </p>
                  <div className="mt-2 max-h-72 overflow-auto rounded-control border border-line bg-surface">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="sticky top-0 z-10 bg-canvas">
                        <tr className="border-b border-line text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                          <th scope="col" className="whitespace-nowrap px-3 py-2 font-medium">
                            Fila
                          </th>
                          <th scope="col" className="whitespace-nowrap px-3 py-2 font-medium">
                            Columna
                          </th>
                          <th scope="col" className="px-3 py-2 font-medium">
                            Mensaje
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {csvErrors.map((item, index) => (
                          <tr
                            key={`${item.row}-${item.column}-${index}`}
                            className="hover:bg-canvas/60"
                          >
                            <td className="whitespace-nowrap px-3 py-1.5 font-medium tabular-nums text-ink">
                              {item.row}
                            </td>
                            <td className="whitespace-nowrap px-3 py-1.5 font-mono text-ink">
                              {item.column}
                            </td>
                            <td className="px-3 py-1.5 text-ink">{item.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </Alert>
          )}
        </Card>

        <Card as="aside" padding="md" aria-labelledby="validation-rules-heading">
          <h3 id="validation-rules-heading" className="text-section-title text-ink">
            Reglas de validación
          </h3>
          <ul className="mt-3 list-disc space-y-2.5 pl-5 text-sm leading-relaxed text-muted">
            <li>Solo archivos con extensión .csv y tamaño máximo de {MAX_CSV_SIZE_LABEL}.</li>
            <li>Debe incluir las columnas requeridas del esquema de colaboradores.</li>
            <li>Si existen errores de formato o rango, se muestran hasta 20 detalles por fila.</li>
            <li>
              Las columnas con atributos sensibles se excluyen automáticamente por política del
              sistema.
            </li>
            <li>Los datos personales nunca se muestran en registros internos ni consola.</li>
          </ul>
        </Card>
      </div>

      {/* Sección inferior: historial de cargas */}
      <Card
        as="section"
        padding="none"
        aria-labelledby="datasets-list-heading"
        className="overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
          <div>
            <h3 id="datasets-list-heading" className="text-section-title text-ink">
              Cargas registradas
            </h3>
            <p className="mt-0.5 text-xs text-muted">
              Ejecuta el cálculo de riesgo sobre cualquiera de las cargas almacenadas.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadDatasets()}
            disabled={listLoading}
          >
            <RefreshCw aria-hidden="true" strokeWidth={1.5} className="h-3.5 w-3.5 text-muted" />
            Actualizar lista
          </Button>
        </div>

        {deleteError && (
          <div className="px-5 pt-4 sm:px-6">
            <Alert variant="error">{deleteError}</Alert>
          </div>
        )}

        {listLoading && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-3 px-5 py-8 text-sm text-muted sm:px-6"
          >
            <Spinner size="sm" className="text-brand" />
            Cargando listado de archivos…
          </div>
        )}

        {!listLoading && listError && (
          <div className="p-5 sm:p-6">
            <Alert
              variant="error"
              actions={
                <Button variant="secondary" size="sm" onClick={() => void loadDatasets()}>
                  Reintentar
                </Button>
              }
            >
              {listError}
            </Alert>
          </div>
        )}

        {!listLoading && !listError && datasets.length === 0 && (
          <div className="p-5 sm:p-6">
            <EmptyState
              icon={<FileSpreadsheet aria-hidden="true" strokeWidth={1.5} className="h-5 w-5" />}
              title="No hay cargas registradas todavía"
              description="Sube tu primer archivo CSV en el formulario superior para comenzar a evaluar el riesgo de renuncia."
            />
          </div>
        )}

        {!listLoading && !listError && datasets.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="sticky top-0 z-10 bg-canvas">
                <tr className="border-b border-line text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                  <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium sm:px-5">
                    Archivo
                  </th>
                  <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium sm:px-5">
                    Filas
                  </th>
                  <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium sm:px-5">
                    Estado
                  </th>
                  <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium sm:px-5">
                    Fecha de carga
                  </th>
                  <th
                    scope="col"
                    className="whitespace-nowrap px-4 py-3 text-right font-medium sm:px-5"
                  >
                    Acciones
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {datasets.map((dataset) => {
                  const isPredicting = Boolean(predictingIds[dataset.id]);
                  const isDeleting = Boolean(deletingIds[dataset.id]);
                  const isConfirmingDelete = confirmingDeleteId === dataset.id;
                  const prediction = predictions[dataset.id];
                  const predictionError = predictionErrors[dataset.id];
                  const isEvaluated = Boolean(prediction) || dataset.predicted === true;
                  const atRiskSummary =
                    prediction?.at_risk ??
                    (typeof dataset.at_risk_count === "number"
                      ? dataset.at_risk_count
                      : null);

                  return (
                    <Fragment key={dataset.id}>
                      <tr className="transition-colors hover:bg-canvas/70">
                        <td className="max-w-xs px-4 py-3.5 font-semibold text-ink sm:px-5">
                          <span className="block truncate" title={dataset.filename}>
                            {dataset.filename}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 tabular-nums text-ink sm:px-5">
                          {dataset.rows} filas
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 sm:px-5">
                          {isEvaluated ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="bajo">Evaluada</Badge>
                              {atRiskSummary !== null && (
                                <span className="text-xs font-medium tabular-nums text-muted">
                                  {atRiskSummary} en riesgo
                                </span>
                              )}
                            </div>
                          ) : (
                            <Badge variant="medio">Pendiente</Badge>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 tabular-nums text-muted sm:px-5">
                          {formatDateTime(dataset.created_at)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-right sm:px-5">
                          {isConfirmingDelete ? (
                            <div
                              role="group"
                              aria-label={`Confirmar eliminación de ${dataset.filename}`}
                              className="inline-flex flex-wrap items-center justify-end gap-2"
                            >
                              <span className="text-xs font-medium text-risk-high">
                                ¿Eliminar carga y sus planes?
                              </span>
                              <Button
                                variant="danger"
                                size="sm"
                                loading={isDeleting}
                                onClick={() => void handleDeleteDataset(dataset)}
                              >
                                {isDeleting ? "Eliminando…" : "Confirmar"}
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={isDeleting}
                                onClick={() => setConfirmingDeleteId(null)}
                              >
                                Cancelar
                              </Button>
                            </div>
                          ) : (
                            <div className="inline-flex flex-wrap items-center justify-end gap-2">
                              <Link
                                to={`/datasets/${dataset.id}/employees`}
                                state={{
                                  datasetFilename: dataset.filename,
                                  threshold: prediction?.threshold ?? null,
                                }}
                                className={buttonClasses({
                                  variant: "link",
                                  size: "sm",
                                })}
                              >
                                Ver empleados
                              </Link>
                              <Button
                                variant="secondary"
                                size="sm"
                                loading={isPredicting}
                                disabled={isDeleting}
                                onClick={() => void handlePredict(dataset.id)}
                              >
                                {isPredicting ? "Calculando…" : "Calcular riesgo"}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={isPredicting || isDeleting}
                                aria-label={`Sincronizar carga ${dataset.filename}`}
                                title="Actualizar empleados existentes por ID y agregar nuevos conservando historial"
                                onClick={() => handleStartSync(dataset)}
                              >
                                <FileUp
                                  aria-hidden="true"
                                  strokeWidth={1.75}
                                  className="h-3.5 w-3.5 text-muted"
                                />
                                Sincronizar
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={isPredicting || isDeleting}
                                aria-label={`Eliminar carga ${dataset.filename}`}
                                title="Eliminar carga, predicciones y planes asociados"
                                onClick={() => {
                                  setDeleteError(null);
                                  setConfirmingDeleteId(dataset.id);
                                }}
                                className="text-muted hover:bg-risk-high-soft hover:text-risk-high"
                              >
                                <Trash2
                                  aria-hidden="true"
                                  strokeWidth={1.75}
                                  className="h-3.5 w-3.5"
                                />
                                Eliminar
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>

                      {predictionError && (
                        <tr className="bg-canvas/40">
                          <td colSpan={5} className="px-4 py-3 sm:px-5">
                            <Alert variant="error">{predictionError}</Alert>
                          </td>
                        </tr>
                      )}

                      {prediction && (
                        <tr className="bg-canvas/40">
                          <td colSpan={5} className="px-4 py-3 sm:px-5">
                            <div
                              role="status"
                              aria-live="polite"
                              className="grid grid-cols-2 gap-3 rounded-xl border border-line/80 bg-surface p-4 shadow-card sm:grid-cols-4"
                            >
                              <div className="rounded-control bg-canvas/70 px-3 py-2.5">
                                <p className="text-xs font-medium text-muted">Empleados</p>
                                <p className="mt-1 text-xl font-semibold tabular-nums text-ink">
                                  {prediction.employees}
                                </p>
                              </div>
                              <div className="rounded-control bg-risk-high-soft/70 px-3 py-2.5">
                                <p className="text-xs font-medium text-muted">En riesgo</p>
                                <p className="mt-1 text-xl font-semibold tabular-nums text-risk-high">
                                  {prediction.at_risk}
                                </p>
                              </div>
                              <div className="rounded-control bg-canvas/70 px-3 py-2.5">
                                <p className="text-xs font-medium text-muted">Umbral</p>
                                <p className="mt-1 text-xl font-semibold tabular-nums text-ink">
                                  {prediction.threshold.toFixed(2)}{" "}
                                  <span className="text-xs font-normal text-muted">
                                    ({formatPercent(prediction.threshold)})
                                  </span>
                                </p>
                              </div>
                              <div className="rounded-control bg-brand-soft/60 px-3 py-2.5">
                                <p className="text-xs font-medium text-muted">
                                  Versión del modelo
                                </p>
                                <p className="mt-1 text-xl font-semibold tabular-nums text-ink">
                                  {formatModelVersion(prediction.model_version)}
                                </p>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
