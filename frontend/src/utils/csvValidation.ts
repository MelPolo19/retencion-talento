export const MAX_CSV_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_CSV_SIZE_LABEL = "5 MB";

export interface FileValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Valida en el cliente que el archivo seleccionado sea un .csv no vacío y de máximo 5 MB.
 */
export function validateCsvFile(file: File | null | undefined): FileValidationResult {
  if (!file) {
    return {
      valid: false,
      error: "Selecciona un archivo CSV antes de continuar.",
    };
  }

  const lowerName = file.name.trim().toLowerCase();
  if (!lowerName.endsWith(".csv")) {
    return {
      valid: false,
      error: "Solo se permiten archivos con extensión .csv.",
    };
  }

  if (file.size === 0) {
    return {
      valid: false,
      error: "El archivo seleccionado está vacío.",
    };
  }

  if (file.size > MAX_CSV_SIZE_BYTES) {
    return {
      valid: false,
      error: `El archivo excede el tamaño máximo permitido de ${MAX_CSV_SIZE_LABEL}.`,
    };
  }

  return { valid: true };
}
