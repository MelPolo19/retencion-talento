import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { RefreshCw, Users } from "lucide-react";
import {
  api,
  isAbortError,
  isApiError,
  type UserResponse,
  type UserRole,
} from "../api";
import { useAuth } from "../auth/AuthContext";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Spinner,
} from "../components/ui";
import { formatRoleLabel } from "../utils/format";

const PASSWORD_MIN_LENGTH = 10;
const PASSWORD_MAX_LENGTH = 128;
const NAME_MAX_LENGTH = 200;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function mapUsersError(
  error: unknown,
  context: "list" | "create" | "update" | "reset",
): string {
  if (isApiError(error)) {
    switch (error.status) {
      case 400:
        return error.detail.trim() || "La solicitud contiene datos inválidos.";
      case 409:
        if (context === "create") {
          return "El correo electrónico ya está registrado.";
        }
        return (
          error.detail.trim() ||
          "No se puede completar la operación por una restricción del sistema."
        );
      case 403:
        return "No tienes permisos para gestionar usuarios.";
      case 404:
        return "El usuario no fue encontrado.";
      case 422:
        return "Los datos ingresados no cumplen el formato esperado. Verifica los campos e inténtalo nuevamente.";
      case 429:
        return (
          error.detail.trim() ||
          "Demasiados intentos. Intenta nuevamente más tarde."
        );
      case 0:
        return "No se pudo conectar con el servidor. Verifica que el backend esté activo e inténtalo de nuevo.";
      default:
        return (
          error.detail.trim() ||
          (context === "list"
            ? "No se pudo cargar la lista de usuarios. Inténtalo nuevamente."
            : context === "create"
              ? "No se pudo crear el usuario. Inténtalo nuevamente."
              : context === "reset"
                ? "No se pudo restablecer la contraseña. Inténtalo nuevamente."
                : "No se pudo actualizar el estado del usuario. Inténtalo nuevamente.")
        );
    }
  }

  return "No se pudo conectar con el servidor. Verifica tu conexión e inténtalo nuevamente.";
}

function getRoleDisplay(role: UserResponse["role"]): string {
  if (role === "admin" || role === "rrhh") {
    return formatRoleLabel(role);
  }
  return String(role);
}

export function UsersPage() {
  const { user: currentUser } = useAuth();
  const currentUserEmail = currentUser?.email.trim().toLowerCase() ?? null;

  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const resetPasswordInputRef = useRef<HTMLInputElement | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  const createAbortRef = useRef<AbortController | null>(null);
  const resetAbortRef = useRef<AbortController | null>(null);
  const updateAbortControllersRef = useRef<Map<number, AbortController>>(new Map());

  // Estado de lista de usuarios
  const [users, setUsers] = useState<UserResponse[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  // Estado de activación/desactivación de usuarios
  const [confirmingDeactivateId, setConfirmingDeactivateId] = useState<number | null>(null);
  const [updatingUserIds, setUpdatingUserIds] = useState<Record<number, boolean>>({});
  const [statusError, setStatusError] = useState<string | null>(null);

  // Estado de restablecimiento de contraseña inline (solo un formulario abierto a la vez)
  const [resettingUserId, setResettingUserId] = useState<number | null>(null);
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);

  // Estado del formulario "Crear usuario" (la contraseña nunca se guarda en estado)
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<UserRole>("rrhh");
  const [submitting, setSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createdUser, setCreatedUser] = useState<UserResponse | null>(null);

  const clearPasswordInput = useCallback(() => {
    if (passwordInputRef.current) {
      passwordInputRef.current.value = "";
    }
  }, []);

  const clearResetPasswordInput = useCallback(() => {
    if (resetPasswordInputRef.current) {
      resetPasswordInputRef.current.value = "";
    }
  }, []);

  const loadUsers = useCallback(async () => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;

    resetAbortRef.current?.abort();
    clearResetPasswordInput();

    setListLoading(true);
    setListError(null);
    setConfirmingDeactivateId(null);
    setResettingUserId(null);
    setResetSubmitting(false);
    setResetError(null);

    try {
      const data = await api.listUsers({ signal: controller.signal });
      if (!controller.signal.aborted) {
        setUsers(data);
      }
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted) {
        return;
      }
      setListError(mapUsersError(error, "list"));
    } finally {
      if (listAbortRef.current === controller && !controller.signal.aborted) {
        setListLoading(false);
      }
    }
  }, [clearResetPasswordInput]);

  useEffect(() => {
    void loadUsers();

    return () => {
      listAbortRef.current?.abort();
    };
  }, [loadUsers]);

  useEffect(() => {
    const updateControllers = updateAbortControllersRef.current;
    return () => {
      createAbortRef.current?.abort();
      resetAbortRef.current?.abort();
      for (const controller of updateControllers.values()) {
        controller.abort();
      }
      updateControllers.clear();
      clearPasswordInput();
      clearResetPasswordInput();
    };
  }, [clearPasswordInput, clearResetPasswordInput]);

  async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    setCreateError(null);
    setCreatedUser(null);
    setResetSuccess(null);

    // Leer contraseña sin recortar (trim) y vaciar el campo de inmediato
    const rawPassword = passwordInputRef.current?.value ?? "";
    clearPasswordInput();

    const trimmedName = name.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName) {
      setCreateError("Ingresa el nombre del usuario.");
      return;
    }

    if (trimmedName.length > NAME_MAX_LENGTH) {
      setCreateError(`El nombre no puede superar los ${NAME_MAX_LENGTH} caracteres.`);
      return;
    }

    if (!trimmedEmail || !EMAIL_PATTERN.test(trimmedEmail)) {
      setCreateError("Ingresa un correo electrónico válido.");
      return;
    }

    if (rawPassword.length < PASSWORD_MIN_LENGTH) {
      setCreateError(
        `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`,
      );
      return;
    }

    if (rawPassword.length > PASSWORD_MAX_LENGTH) {
      setCreateError(
        `La contraseña no puede superar los ${PASSWORD_MAX_LENGTH} caracteres.`,
      );
      return;
    }

    createAbortRef.current?.abort();
    const controller = new AbortController();
    createAbortRef.current = controller;

    setSubmitting(true);

    try {
      const created = await api.createUser(
        {
          name: trimmedName,
          email: trimmedEmail.toLowerCase(),
          password: rawPassword,
          role,
        },
        { signal: controller.signal },
      );

      if (controller.signal.aborted) {
        return;
      }

      setName("");
      setEmail("");
      setRole("rrhh");
      setCreatedUser(created);
      await loadUsers();
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted) {
        return;
      }
      setCreateError(mapUsersError(error, "create"));
    } finally {
      clearPasswordInput();
      if (createAbortRef.current === controller && !controller.signal.aborted) {
        setSubmitting(false);
      }
    }
  }

  async function handleToggleUserStatus(targetUser: UserResponse, nextActive: boolean) {
    const isSelf =
      currentUserEmail !== null &&
      targetUser.email.trim().toLowerCase() === currentUserEmail;

    if (isSelf || updatingUserIds[targetUser.id]) {
      return;
    }

    updateAbortControllersRef.current.get(targetUser.id)?.abort();
    const controller = new AbortController();
    updateAbortControllersRef.current.set(targetUser.id, controller);

    setStatusError(null);
    setResetError(null);
    setResetSuccess(null);
    setUpdatingUserIds((prev) => ({ ...prev, [targetUser.id]: true }));

    try {
      const updated = await api.updateUser(
        targetUser.id,
        { active: nextActive },
        { signal: controller.signal },
      );

      if (controller.signal.aborted) {
        return;
      }

      setUsers((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      setConfirmingDeactivateId((prev) => (prev === targetUser.id ? null : prev));
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted) {
        return;
      }
      setConfirmingDeactivateId((prev) => (prev === targetUser.id ? null : prev));
      setStatusError(mapUsersError(error, "update"));
    } finally {
      if (updateAbortControllersRef.current.get(targetUser.id) === controller) {
        updateAbortControllersRef.current.delete(targetUser.id);
        if (!controller.signal.aborted) {
          setUpdatingUserIds((prev) => {
            const next = { ...prev };
            delete next[targetUser.id];
            return next;
          });
        }
      }
    }
  }

  function openResetPasswordForm(targetUserId: number) {
    if (resetSubmitting) {
      return;
    }
    clearResetPasswordInput();
    setConfirmingDeactivateId(null);
    setStatusError(null);
    setResetError(null);
    setResetSuccess(null);
    setResettingUserId(targetUserId);
  }

  function closeResetPasswordForm() {
    if (resetSubmitting) {
      return;
    }
    clearResetPasswordInput();
    setResetError(null);
    setResettingUserId(null);
  }

  async function handleResetPasswordSubmit(
    event: FormEvent<HTMLFormElement>,
    targetUser: UserResponse,
  ) {
    event.preventDefault();
    const isSelf =
      currentUserEmail !== null &&
      targetUser.email.trim().toLowerCase() === currentUserEmail;

    if (isSelf || resetSubmitting) {
      return;
    }

    setResetError(null);
    setResetSuccess(null);
    setStatusError(null);

    // Leer contraseña nueva sin recortar (trim) y vaciar el campo de inmediato
    const rawPassword = resetPasswordInputRef.current?.value ?? "";
    clearResetPasswordInput();

    if (rawPassword.length < PASSWORD_MIN_LENGTH) {
      setResetError(
        `La nueva contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`,
      );
      return;
    }

    if (rawPassword.length > PASSWORD_MAX_LENGTH) {
      setResetError(
        `La nueva contraseña no puede superar los ${PASSWORD_MAX_LENGTH} caracteres.`,
      );
      return;
    }

    resetAbortRef.current?.abort();
    const controller = new AbortController();
    resetAbortRef.current = controller;

    setResetSubmitting(true);

    try {
      const updated = await api.updateUser(
        targetUser.id,
        { password: rawPassword },
        { signal: controller.signal },
      );

      if (controller.signal.aborted) {
        return;
      }

      setUsers((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      setResettingUserId(null);
      setResetSuccess(
        `Contraseña restablecida para ${updated.name}. Compártela por un canal seguro.`,
      );
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted) {
        return;
      }
      setResetError(mapUsersError(error, "reset"));
    } finally {
      clearResetPasswordInput();
      if (resetAbortRef.current === controller && !controller.signal.aborted) {
        setResetSubmitting(false);
      }
    }
  }

  const showStatusColumn = users.some((user) => typeof user.active === "boolean");

  return (
    <div className="space-y-6">
      <PageHeader
        headingId="users-heading"
        title="Gestión de usuarios"
        description="Administración de cuentas y roles de acceso al sistema."
      />

      {/* Formulario Crear usuario */}
      <Card as="section" padding="md" aria-labelledby="create-user-heading">
        <div>
          <h3 id="create-user-heading" className="text-section-title text-ink">
            Crear usuario
          </h3>
          <p className="mt-0.5 text-sm text-muted">
            Registra una nueva cuenta con rol de administrador o de RR. HH.
          </p>
        </div>

        {createError && (
          <Alert variant="error" className="mt-4">
            {createError}
          </Alert>
        )}

        {createdUser && (
          <Alert
            variant="success"
            title="Usuario creado correctamente"
            className="mt-4"
          >
            <p className="text-xs text-ink">
              <span className="font-medium">{createdUser.name}</span> ({createdUser.email}) ·{" "}
              {getRoleDisplay(createdUser.role)}
            </p>
          </Alert>
        )}

        <form onSubmit={handleCreateSubmit} noValidate className="mt-5 space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="create-user-name" className="block text-label text-ink">
                Nombre
              </label>
              <input
                id="create-user-name"
                name="name"
                type="text"
                autoComplete="name"
                required
                maxLength={NAME_MAX_LENGTH}
                disabled={submitting}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Nombre completo"
                className="mt-1.5 block w-full rounded-control border border-line bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-muted/75 transition-colors hover:border-brand/40 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
              />
            </div>

            <div>
              <label htmlFor="create-user-email" className="block text-label text-ink">
                Correo electrónico
              </label>
              <input
                id="create-user-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                disabled={submitting}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="usuario@empresa.com"
                className="mt-1.5 block w-full rounded-control border border-line bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-muted/75 transition-colors hover:border-brand/40 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
              />
            </div>

            <div>
              <label htmlFor="create-user-password" className="block text-label text-ink">
                Contraseña
              </label>
              <input
                ref={passwordInputRef}
                id="create-user-password"
                name="password"
                type="password"
                autoComplete="new-password"
                required
                minLength={PASSWORD_MIN_LENGTH}
                maxLength={PASSWORD_MAX_LENGTH}
                aria-describedby="create-user-password-help"
                disabled={submitting}
                placeholder="Mínimo 10 caracteres"
                className="mt-1.5 block w-full rounded-control border border-line bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-muted/75 transition-colors hover:border-brand/40 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
              />
              <p id="create-user-password-help" className="mt-1 text-xs text-muted">
                Debe tener al menos {PASSWORD_MIN_LENGTH} caracteres.
              </p>
            </div>

            <div>
              <label htmlFor="create-user-role" className="block text-label text-ink">
                Rol
              </label>
              <select
                id="create-user-role"
                name="role"
                disabled={submitting}
                value={role}
                onChange={(event) => setRole(event.target.value as UserRole)}
                className="mt-1.5 block w-full rounded-control border border-line bg-surface px-3.5 py-2 text-sm text-ink transition-colors hover:border-brand/50 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
              >
                <option value="rrhh">RR. HH.</option>
                <option value="admin">Administrador</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4">
            <Button type="submit" variant="primary" size="md" loading={submitting}>
              {submitting ? "Creando usuario…" : "Crear usuario"}
            </Button>
          </div>
        </form>
      </Card>

      {/* Tabla de usuarios */}
      <Card as="section" padding="none" aria-labelledby="users-list-heading">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
          <div>
            <h3 id="users-list-heading" className="text-section-title text-ink">
              Usuarios registrados
            </h3>
            <p className="mt-0.5 text-xs text-muted">
              Cuentas con acceso habilitado o restringido en la plataforma.
            </p>
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadUsers()}
            disabled={listLoading}
          >
            <RefreshCw aria-hidden="true" strokeWidth={1.5} className="h-3.5 w-3.5 text-muted" />
            Actualizar lista
          </Button>
        </div>

        {(statusError || resetError || resetSuccess) && (
          <div className="space-y-3 px-5 pt-4 sm:px-6">
            {(statusError || resetError) && (
              <Alert variant="error">{statusError ?? resetError}</Alert>
            )}

            {resetSuccess && <Alert variant="success">{resetSuccess}</Alert>}
          </div>
        )}

        {listLoading && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-3 px-5 py-8 text-sm text-muted sm:px-6"
          >
            <Spinner size="sm" className="text-brand" />
            Cargando usuarios…
          </div>
        )}

        {!listLoading && listError && (
          <div className="p-5 sm:p-6">
            <Alert
              variant="error"
              actions={
                <Button variant="secondary" size="sm" onClick={() => void loadUsers()}>
                  Reintentar
                </Button>
              }
            >
              {listError}
            </Alert>
          </div>
        )}

        {!listLoading && !listError && users.length === 0 && (
          <div className="p-5 sm:p-6">
            <EmptyState
              icon={<Users aria-hidden="true" strokeWidth={1.5} className="h-5 w-5" />}
              title="No hay usuarios registrados todavía"
              description="Utiliza el formulario para crear la primera cuenta de acceso."
            />
          </div>
        )}

        {!listLoading && !listError && users.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-canvas">
                <tr className="border-b border-line text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                  <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium sm:px-5">
                    Nombre
                  </th>
                  <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium sm:px-5">
                    Correo electrónico
                  </th>
                  <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium sm:px-5">
                    Rol
                  </th>
                  {showStatusColumn && (
                    <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium sm:px-5">
                      Estado
                    </th>
                  )}
                  {showStatusColumn && (
                    <th
                      scope="col"
                      className="whitespace-nowrap px-4 py-3 text-right font-medium sm:px-5"
                    >
                      Acciones
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {users.map((user) => {
                  const isSelf =
                    currentUserEmail !== null &&
                    user.email.trim().toLowerCase() === currentUserEmail;
                  const isUpdating = Boolean(updatingUserIds[user.id]);
                  const isConfirmingDeactivate = confirmingDeactivateId === user.id;
                  const isResettingPassword = resettingUserId === user.id;

                  return (
                    <tr
                      key={user.id}
                      className="transition-colors hover:bg-canvas/70"
                    >
                      <td className="px-4 py-3.5 font-semibold text-ink sm:px-5">
                        {user.name}
                      </td>
                      <td className="px-4 py-3.5 text-ink sm:px-5">{user.email}</td>
                      <td className="whitespace-nowrap px-4 py-3.5 sm:px-5">
                        <Badge variant={user.role === "admin" ? "marca" : "neutro"}>
                          {getRoleDisplay(user.role)}
                        </Badge>
                      </td>
                      {showStatusColumn && (
                        <td className="whitespace-nowrap px-4 py-3.5 sm:px-5">
                          {typeof user.active === "boolean" ? (
                            user.active ? (
                              <Badge variant="bajo">Activo</Badge>
                            ) : (
                              <Badge variant="neutro">Inactivo</Badge>
                            )
                          ) : (
                            <span className="text-xs text-muted">—</span>
                          )}
                        </td>
                      )}
                      {showStatusColumn && (
                        <td className="px-4 py-3.5 text-right sm:px-5">
                          {typeof user.active === "boolean" ? (
                            isSelf ? (
                              <div className="inline-flex flex-col items-end gap-2">
                                <div className="inline-flex flex-col items-end gap-1">
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled
                                    aria-describedby={`self-account-hint-${user.id}`}
                                  >
                                    {user.active ? "Desactivar" : "Activar"}
                                  </Button>
                                  <span
                                    id={`self-account-hint-${user.id}`}
                                    className="text-xs text-muted"
                                  >
                                    No puedes desactivar tu propia cuenta
                                  </span>
                                </div>
                                <div className="inline-flex flex-col items-end gap-1">
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled
                                    aria-describedby={`self-password-hint-${user.id}`}
                                  >
                                    Restablecer contraseña
                                  </Button>
                                  <span
                                    id={`self-password-hint-${user.id}`}
                                    className="text-xs text-muted"
                                  >
                                    Usa Mi cuenta para cambiar tu contraseña
                                  </span>
                                </div>
                              </div>
                            ) : (
                              <div className="inline-flex flex-col items-end gap-2">
                                <div className="inline-flex flex-wrap items-center justify-end gap-2">
                                  {user.active ? (
                                    isConfirmingDeactivate ? (
                                      <div
                                        role="group"
                                        aria-label={`Confirmar desactivación de ${user.name}`}
                                        className="inline-flex flex-wrap items-center justify-end gap-2"
                                      >
                                        <span className="text-xs font-medium text-risk-high">
                                          ¿Desactivar cuenta?
                                        </span>
                                        <Button
                                          variant="danger"
                                          size="sm"
                                          loading={isUpdating}
                                          onClick={() => void handleToggleUserStatus(user, false)}
                                        >
                                          {isUpdating ? "Desactivando…" : "Confirmar"}
                                        </Button>
                                        <Button
                                          variant="secondary"
                                          size="sm"
                                          disabled={isUpdating}
                                          onClick={() => setConfirmingDeactivateId(null)}
                                        >
                                          Cancelar
                                        </Button>
                                      </div>
                                    ) : (
                                      <Button
                                        variant="secondary"
                                        size="sm"
                                        disabled={isUpdating}
                                        onClick={() => {
                                          clearResetPasswordInput();
                                          setResettingUserId(null);
                                          setResetError(null);
                                          setResetSuccess(null);
                                          setStatusError(null);
                                          setConfirmingDeactivateId(user.id);
                                        }}
                                      >
                                        Desactivar
                                      </Button>
                                    )
                                  ) : (
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      loading={isUpdating}
                                      onClick={() => void handleToggleUserStatus(user, true)}
                                    >
                                      {isUpdating ? "Activando…" : "Activar"}
                                    </Button>
                                  )}

                                  {!isResettingPassword && (
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      disabled={isUpdating || resetSubmitting}
                                      onClick={() => openResetPasswordForm(user.id)}
                                    >
                                      Restablecer contraseña
                                    </Button>
                                  )}
                                </div>

                                {isResettingPassword && (
                                  <form
                                    onSubmit={(event) =>
                                      void handleResetPasswordSubmit(event, user)
                                    }
                                    noValidate
                                    aria-label={`Restablecer contraseña de ${user.name}`}
                                    className="flex flex-wrap items-center justify-end gap-2 rounded-control border border-line bg-canvas p-2.5"
                                  >
                                    <label
                                      htmlFor={`reset-password-${user.id}`}
                                      className="sr-only"
                                    >
                                      Nueva contraseña para {user.name}
                                    </label>
                                    <input
                                      ref={resetPasswordInputRef}
                                      id={`reset-password-${user.id}`}
                                      name="password"
                                      type="password"
                                      autoComplete="new-password"
                                      required
                                      minLength={PASSWORD_MIN_LENGTH}
                                      maxLength={PASSWORD_MAX_LENGTH}
                                      disabled={resetSubmitting}
                                      placeholder="Nueva contraseña (10–128)"
                                      className="w-48 rounded-control border border-line bg-surface px-2.5 py-1.5 text-xs text-ink placeholder:text-muted/75 transition-colors hover:border-brand/40 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
                                    />
                                    <Button
                                      type="submit"
                                      variant="primary"
                                      size="sm"
                                      loading={resetSubmitting}
                                    >
                                      {resetSubmitting ? "Guardando…" : "Confirmar"}
                                    </Button>
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      disabled={resetSubmitting}
                                      onClick={closeResetPasswordForm}
                                    >
                                      Cancelar
                                    </Button>
                                  </form>
                                )}
                              </div>
                            )
                          ) : (
                            <span className="text-xs text-muted">—</span>
                          )}
                        </td>
                      )}
                    </tr>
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
