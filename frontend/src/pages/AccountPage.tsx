import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, isAbortError, isApiError } from "../api";
import { useAuth } from "../auth/AuthContext";
import {
  Alert,
  Badge,
  Button,
  Card,
  PageHeader,
  PasswordInput,
  useToast,
} from "../components/ui";
import { formatRoleLabel } from "../utils/format";

const PASSWORD_MIN_LENGTH = 10;
const PASSWORD_MAX_LENGTH = 128;

function mapChangePasswordError(error: unknown): string {
  if (isApiError(error)) {
    switch (error.status) {
      case 400:
        return error.detail.trim() || "La solicitud contiene datos inválidos.";
      case 429:
        return (
          error.detail.trim() ||
          "Cuenta bloqueada temporalmente. Intenta nuevamente más tarde."
        );
      case 422:
        return "Los datos ingresados no cumplen el formato esperado. Verifica los campos e inténtalo nuevamente.";
      case 0:
        return "No se pudo conectar con el servidor. Verifica que el backend esté activo e inténtalo de nuevo.";
      default:
        return (
          error.detail.trim() ||
          "No se pudo actualizar la contraseña. Inténtalo nuevamente."
        );
    }
  }

  return "No se pudo conectar con el servidor. Verifica tu conexión e inténtalo nuevamente.";
}

export function AccountPage() {
  const { user } = useAuth();
  const { showToast } = useToast();

  const currentPasswordRef = useRef<HTMLInputElement | null>(null);
  const newPasswordRef = useRef<HTMLInputElement | null>(null);
  const confirmPasswordRef = useRef<HTMLInputElement | null>(null);
  const submitAbortRef = useRef<AbortController | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [visibilityResetCount, setVisibilityResetCount] = useState(0);

  const clearPasswordInputs = useCallback(() => {
    if (currentPasswordRef.current) {
      currentPasswordRef.current.value = "";
    }
    if (newPasswordRef.current) {
      newPasswordRef.current.value = "";
    }
    if (confirmPasswordRef.current) {
      confirmPasswordRef.current.value = "";
    }
  }, []);

  useEffect(() => {
    return () => {
      submitAbortRef.current?.abort();
      clearPasswordInputs();
    };
  }, [clearPasswordInputs]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    setErrorMessage(null);
    setSuccessMessage(null);

    // Leer contraseñas sin recortar (trim) y vaciar todos los campos de inmediato
    const currentPassword = currentPasswordRef.current?.value ?? "";
    const newPassword = newPasswordRef.current?.value ?? "";
    const confirmPassword = confirmPasswordRef.current?.value ?? "";
    clearPasswordInputs();
    setVisibilityResetCount((prev) => prev + 1);

    if (!currentPassword) {
      setErrorMessage("Ingresa tu contraseña actual.");
      return;
    }

    if (newPassword.length < PASSWORD_MIN_LENGTH) {
      setErrorMessage(
        `La nueva contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`,
      );
      return;
    }

    if (newPassword.length > PASSWORD_MAX_LENGTH) {
      setErrorMessage(
        `La nueva contraseña no puede superar los ${PASSWORD_MAX_LENGTH} caracteres.`,
      );
      return;
    }

    if (confirmPassword !== newPassword) {
      setErrorMessage("La confirmación no coincide con la nueva contraseña.");
      return;
    }

    if (newPassword === currentPassword) {
      setErrorMessage("La nueva contraseña debe ser distinta de la actual.");
      return;
    }

    submitAbortRef.current?.abort();
    const controller = new AbortController();
    submitAbortRef.current = controller;

    setSubmitting(true);

    try {
      await api.changePassword(
        {
          current_password: currentPassword,
          new_password: newPassword,
        },
        { signal: controller.signal },
      );

      if (controller.signal.aborted) {
        return;
      }

      setSuccessMessage("Contraseña actualizada correctamente.");
      showToast("Contraseña actualizada correctamente.", "success");
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted) {
        return;
      }
      setErrorMessage(mapChangePasswordError(error));
    } finally {
      clearPasswordInputs();
      if (submitAbortRef.current === controller && !controller.signal.aborted) {
        setSubmitting(false);
      }
    }
  }

  return (
    <div className="w-full max-w-2xl space-y-6">
      <PageHeader
        headingId="account-heading"
        title="Mi cuenta"
        description="Consulta tu información de acceso y actualiza tu contraseña personal."
      />

      {user && (
        <Card as="section" padding="md" aria-labelledby="account-info-heading">
          <div className="flex items-center gap-3.5 border-b border-line/80 pb-4">
            <span
              aria-hidden="true"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 text-sm font-semibold text-white shadow-button ring-2 ring-brand-100"
            >
              {user.name
                .trim()
                .split(/\s+/)
                .filter(Boolean)
                .slice(0, 2)
                .map((part) => part[0]?.toUpperCase() ?? "")
                .join("") || "U"}
            </span>
            <div className="min-w-0">
              <h3 id="account-info-heading" className="text-section-title text-ink">
                Datos de la cuenta
              </h3>
              <p className="text-xs text-muted">
                Información vinculada a tu sesión institucional activa.
              </p>
            </div>
          </div>
          <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-label text-muted">Nombre</dt>
              <dd className="mt-1 font-medium text-ink">{user.name}</dd>
            </div>
            <div>
              <dt className="text-label text-muted">Correo electrónico</dt>
              <dd className="mt-1 break-all text-ink">{user.email}</dd>
            </div>
            <div>
              <dt className="text-label text-muted">Rol</dt>
              <dd className="mt-1">
                <Badge variant={user.role === "admin" ? "marca" : "neutro"}>
                  {formatRoleLabel(user.role)}
                </Badge>
              </dd>
            </div>
          </dl>
        </Card>
      )}

      <Card as="section" padding="md" aria-labelledby="change-password-heading">
        <h3 id="change-password-heading" className="text-section-title text-ink">
          Cambiar contraseña
        </h3>
        <p className="mt-1 text-sm text-muted">
          Usa una contraseña de entre {PASSWORD_MIN_LENGTH} y {PASSWORD_MAX_LENGTH} caracteres,
          distinta de la actual.
        </p>

        <ul
          aria-label="Requisitos de contraseña"
          className="mt-3 list-disc space-y-1 rounded-control border border-line bg-canvas/60 py-2.5 pl-8 pr-3.5 text-xs text-muted"
        >
          <li>Longitud entre {PASSWORD_MIN_LENGTH} y {PASSWORD_MAX_LENGTH} caracteres.</li>
          <li>Debe ser distinta de tu contraseña actual.</li>
          <li>La confirmación debe coincidir exactamente.</li>
        </ul>

        {errorMessage && (
          <Alert variant="error" className="mt-4">
            {errorMessage}
          </Alert>
        )}

        {successMessage && (
          <Alert variant="success" className="mt-4">
            {successMessage}
          </Alert>
        )}

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="account-current-password"
              className="block text-label text-ink"
            >
              Contraseña actual
            </label>
            <PasswordInput
              ref={currentPasswordRef}
              id="account-current-password"
              name="current_password"
              autoComplete="current-password"
              required
              maxLength={PASSWORD_MAX_LENGTH}
              disabled={submitting}
              resetVisibilityTrigger={visibilityResetCount}
              placeholder="Ingresa tu contraseña actual"
              wrapperClassName="mt-1.5"
              className="block w-full rounded-control border border-line bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-muted/75 transition-colors hover:border-brand/40 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
            />
          </div>

          <div>
            <label
              htmlFor="account-new-password"
              className="block text-label text-ink"
            >
              Nueva contraseña
            </label>
            <PasswordInput
              ref={newPasswordRef}
              id="account-new-password"
              name="new_password"
              autoComplete="new-password"
              required
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              aria-describedby="account-new-password-help"
              disabled={submitting}
              resetVisibilityTrigger={visibilityResetCount}
              placeholder="Mínimo 10 caracteres"
              wrapperClassName="mt-1.5"
              className="block w-full rounded-control border border-line bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-muted/75 transition-colors hover:border-brand/40 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
            />
            <p id="account-new-password-help" className="mt-1 text-xs text-muted">
              Debe tener entre {PASSWORD_MIN_LENGTH} y {PASSWORD_MAX_LENGTH} caracteres.
            </p>
          </div>

          <div>
            <label
              htmlFor="account-confirm-password"
              className="block text-label text-ink"
            >
              Confirmar nueva contraseña
            </label>
            <PasswordInput
              ref={confirmPasswordRef}
              id="account-confirm-password"
              name="confirm_password"
              autoComplete="new-password"
              required
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              disabled={submitting}
              resetVisibilityTrigger={visibilityResetCount}
              placeholder="Repite la nueva contraseña"
              wrapperClassName="mt-1.5"
              className="block w-full rounded-control border border-line bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-muted/75 transition-colors hover:border-brand/40 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
            />
          </div>

          <div className="pt-1">
            <Button
              type="submit"
              variant="primary"
              size="md"
              loading={submitting}
              className="w-full sm:w-auto"
            >
              {submitting ? "Actualizando contraseña…" : "Cambiar contraseña"}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
