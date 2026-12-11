import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, isAbortError, isApiError } from "../api";
import { useAuth } from "../auth/AuthContext";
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

  const currentPasswordRef = useRef<HTMLInputElement | null>(null);
  const newPasswordRef = useRef<HTMLInputElement | null>(null);
  const confirmPasswordRef = useRef<HTMLInputElement | null>(null);
  const submitAbortRef = useRef<AbortController | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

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
    <div className="space-y-6">
      <div>
        <h2 id="account-heading" className="text-2xl font-semibold text-ink">
          Mi cuenta
        </h2>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Consulta tu información de acceso y actualiza tu contraseña personal.
        </p>
      </div>

      {user && (
        <section
          aria-labelledby="account-info-heading"
          className="max-w-xl rounded-card border border-line bg-surface p-6 shadow-sm"
        >
          <h3 id="account-info-heading" className="text-base font-semibold text-ink">
            Datos de la cuenta
          </h3>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-muted">Nombre</dt>
              <dd className="mt-1 font-medium text-ink">{user.name}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                Correo electrónico
              </dt>
              <dd className="mt-1 break-all text-ink">{user.email}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-muted">Rol</dt>
              <dd className="mt-1 text-ink">{formatRoleLabel(user.role)}</dd>
            </div>
          </dl>
        </section>
      )}

      <section
        aria-labelledby="change-password-heading"
        className="max-w-xl rounded-card border border-line bg-surface p-6 shadow-sm"
      >
        <h3 id="change-password-heading" className="text-lg font-semibold text-ink">
          Cambiar contraseña
        </h3>
        <p className="mt-1 text-sm text-muted">
          Usa una contraseña de entre {PASSWORD_MIN_LENGTH} y {PASSWORD_MAX_LENGTH} caracteres,
          distinta de la actual.
        </p>

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-risk-high/30 bg-risk-high-soft px-3.5 py-3 text-sm font-medium text-risk-high"
          >
            {errorMessage}
          </div>
        )}

        {successMessage && (
          <div
            role="status"
            aria-live="polite"
            className="mt-4 rounded-lg border border-risk-low/30 bg-risk-low-soft/70 px-3.5 py-3 text-sm font-semibold text-risk-low"
          >
            {successMessage}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="account-current-password"
              className="block text-sm font-medium text-ink"
            >
              Contraseña actual
            </label>
            <input
              ref={currentPasswordRef}
              id="account-current-password"
              name="current_password"
              type="password"
              autoComplete="current-password"
              required
              maxLength={PASSWORD_MAX_LENGTH}
              disabled={submitting}
              placeholder="Ingresa tu contraseña actual"
              className="mt-1.5 block w-full rounded-lg border border-line bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-muted/70 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas"
            />
          </div>

          <div>
            <label
              htmlFor="account-new-password"
              className="block text-sm font-medium text-ink"
            >
              Nueva contraseña
            </label>
            <input
              ref={newPasswordRef}
              id="account-new-password"
              name="new_password"
              type="password"
              autoComplete="new-password"
              required
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              aria-describedby="account-new-password-help"
              disabled={submitting}
              placeholder="Mínimo 10 caracteres"
              className="mt-1.5 block w-full rounded-lg border border-line bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-muted/70 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas"
            />
            <p id="account-new-password-help" className="mt-1 text-xs text-muted">
              Debe tener entre {PASSWORD_MIN_LENGTH} y {PASSWORD_MAX_LENGTH} caracteres.
            </p>
          </div>

          <div>
            <label
              htmlFor="account-confirm-password"
              className="block text-sm font-medium text-ink"
            >
              Confirmar nueva contraseña
            </label>
            <input
              ref={confirmPasswordRef}
              id="account-confirm-password"
              name="confirm_password"
              type="password"
              autoComplete="new-password"
              required
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              disabled={submitting}
              placeholder="Repite la nueva contraseña"
              className="mt-1.5 block w-full rounded-lg border border-line bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-muted/70 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-brand-ink transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
          >
            {submitting ? (
              <>
                <span
                  aria-hidden="true"
                  className="h-4 w-4 animate-spin rounded-full border-2 border-brand-ink border-t-transparent"
                />
                Actualizando contraseña…
              </>
            ) : (
              "Cambiar contraseña"
            )}
          </button>
        </form>
      </section>
    </div>
  );
}
