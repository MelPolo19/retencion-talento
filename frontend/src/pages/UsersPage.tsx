import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  api,
  isAbortError,
  isApiError,
  type UserResponse,
  type UserRole,
} from "../api";
import { formatRoleLabel } from "../utils/format";

const PASSWORD_MIN_LENGTH = 10;
const PASSWORD_MAX_LENGTH = 128;
const NAME_MAX_LENGTH = 200;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function mapUsersError(error: unknown, context: "list" | "create"): string {
  if (isApiError(error)) {
    switch (error.status) {
      case 409:
        return "El correo electrónico ya está registrado.";
      case 403:
        return "No tienes permisos para gestionar usuarios.";
      case 422:
        return "Los datos ingresados no cumplen el formato esperado. Verifica los campos e inténtalo nuevamente.";
      case 0:
        return "No se pudo conectar con el servidor. Verifica que el backend esté activo e inténtalo de nuevo.";
      default:
        return (
          error.detail ||
          (context === "list"
            ? "No se pudo cargar la lista de usuarios. Inténtalo nuevamente."
            : "No se pudo crear el usuario. Inténtalo nuevamente.")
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
  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  const createAbortRef = useRef<AbortController | null>(null);

  // Estado de lista de usuarios
  const [users, setUsers] = useState<UserResponse[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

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

  const loadUsers = useCallback(async () => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;

    setListLoading(true);
    setListError(null);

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
  }, []);

  useEffect(() => {
    void loadUsers();

    return () => {
      listAbortRef.current?.abort();
    };
  }, [loadUsers]);

  useEffect(() => {
    return () => {
      createAbortRef.current?.abort();
      clearPasswordInput();
    };
  }, [clearPasswordInput]);

  async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    setCreateError(null);
    setCreatedUser(null);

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

  const showStatusColumn = users.some((user) => typeof user.active === "boolean");

  return (
    <div className="space-y-6">
      <div>
        <h2 id="users-heading" className="text-2xl font-semibold text-ink">
          Gestión de usuarios
        </h2>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Administración de cuentas y roles de acceso al sistema.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Formulario Crear usuario */}
        <section
          aria-labelledby="create-user-heading"
          className="rounded-card border border-line bg-surface p-6 shadow-sm lg:col-span-1"
        >
          <h3 id="create-user-heading" className="text-lg font-semibold text-ink">
            Crear usuario
          </h3>
          <p className="mt-1 text-sm text-muted">
            Registra una nueva cuenta con rol de administrador o de RR. HH.
          </p>

          {createError && (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-risk-high/30 bg-risk-high-soft px-3.5 py-3 text-sm font-medium text-risk-high"
            >
              {createError}
            </div>
          )}

          {createdUser && (
            <div
              role="status"
              aria-live="polite"
              className="mt-4 rounded-lg border border-risk-low/30 bg-risk-low-soft/70 px-3.5 py-3 text-sm text-ink"
            >
              <p className="font-semibold text-risk-low">Usuario creado correctamente</p>
              <p className="mt-1 text-xs text-ink">
                <span className="font-medium">{createdUser.name}</span> ({createdUser.email}) ·{" "}
                {getRoleDisplay(createdUser.role)}
              </p>
            </div>
          )}

          <form onSubmit={handleCreateSubmit} noValidate className="mt-5 space-y-4">
            <div>
              <label htmlFor="create-user-name" className="block text-sm font-medium text-ink">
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
                className="mt-1.5 block w-full rounded-lg border border-line bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-muted/70 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas"
              />
            </div>

            <div>
              <label htmlFor="create-user-email" className="block text-sm font-medium text-ink">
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
                className="mt-1.5 block w-full rounded-lg border border-line bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-muted/70 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas"
              />
            </div>

            <div>
              <label
                htmlFor="create-user-password"
                className="block text-sm font-medium text-ink"
              >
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
                className="mt-1.5 block w-full rounded-lg border border-line bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-muted/70 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas"
              />
              <p id="create-user-password-help" className="mt-1 text-xs text-muted">
                Debe tener al menos {PASSWORD_MIN_LENGTH} caracteres.
              </p>
            </div>

            <div>
              <label htmlFor="create-user-role" className="block text-sm font-medium text-ink">
                Rol
              </label>
              <select
                id="create-user-role"
                name="role"
                disabled={submitting}
                value={role}
                onChange={(event) => setRole(event.target.value as UserRole)}
                className="mt-1.5 block w-full rounded-lg border border-line bg-surface px-3.5 py-2 text-sm text-ink focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas"
              >
                <option value="rrhh">RR. HH.</option>
                <option value="admin">Administrador</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-brand-ink transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <span
                    aria-hidden="true"
                    className="h-4 w-4 animate-spin rounded-full border-2 border-brand-ink border-t-transparent"
                  />
                  Creando usuario…
                </>
              ) : (
                "Crear usuario"
              )}
            </button>
          </form>
        </section>

        {/* Tabla de usuarios */}
        <section
          aria-labelledby="users-list-heading"
          className="rounded-card border border-line bg-surface p-6 shadow-sm lg:col-span-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 id="users-list-heading" className="text-lg font-semibold text-ink">
                Usuarios registrados
              </h3>
              <p className="text-sm text-muted">
                Cuentas con acceso habilitado o restringido en la plataforma.
              </p>
            </div>

            <button
              type="button"
              onClick={() => void loadUsers()}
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
              Cargando usuarios…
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
                onClick={() => void loadUsers()}
                className="rounded-lg bg-surface px-3 py-1.5 text-xs font-semibold text-risk-high ring-1 ring-risk-high/30 hover:bg-canvas"
              >
                Reintentar
              </button>
            </div>
          )}

          {!listLoading && !listError && users.length === 0 && (
            <div className="mt-6 rounded-lg border border-dashed border-line bg-canvas px-4 py-8 text-center">
              <p className="text-sm font-semibold text-ink">
                No hay usuarios registrados todavía
              </p>
              <p className="mt-1 text-sm text-muted">
                Utiliza el formulario para crear la primera cuenta de acceso.
              </p>
            </div>
          )}

          {!listLoading && !listError && users.length > 0 && (
            <div className="mt-5 overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs uppercase tracking-wide text-muted">
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Nombre
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Correo electrónico
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Rol
                    </th>
                    {showStatusColumn && (
                      <th scope="col" className="px-3 py-2.5 font-semibold">
                        Estado
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {users.map((user) => (
                    <tr
                      key={user.id}
                      className="border-b border-line transition-colors last:border-b-0 hover:bg-brand-soft/40"
                    >
                      <td className="px-3 py-3 font-medium text-ink">{user.name}</td>
                      <td className="px-3 py-3 text-ink">{user.email}</td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <span
                          className={[
                            "inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold",
                            user.role === "admin"
                              ? "bg-brand-soft text-brand"
                              : "bg-canvas text-ink",
                          ].join(" ")}
                        >
                          {getRoleDisplay(user.role)}
                        </span>
                      </td>
                      {showStatusColumn && (
                        <td className="whitespace-nowrap px-3 py-3">
                          {typeof user.active === "boolean" ? (
                            user.active ? (
                              <span className="inline-block rounded-full bg-risk-low-soft px-2.5 py-0.5 text-xs font-semibold text-risk-low">
                                Activo
                              </span>
                            ) : (
                              <span className="inline-block rounded-full bg-canvas px-2.5 py-0.5 text-xs font-semibold text-muted">
                                Inactivo
                              </span>
                            )
                          ) : (
                            <span className="text-xs text-muted">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
