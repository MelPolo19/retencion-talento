import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, type UserResponse } from "../../api";
import { AuthProvider, type AuthUser } from "../../auth/AuthContext";
import { UsersPage } from "../UsersPage";

const DEFAULT_ADMIN_USER: AuthUser = {
  email: "admin@empresa.com",
  name: "Carlos Ruiz",
  role: "admin",
};

function renderUsersPage(initialUser: AuthUser = DEFAULT_ADMIN_USER) {
  return render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AuthProvider initialUser={initialUser}>
        <UsersPage />
      </AuthProvider>
    </MemoryRouter>,
  );
}

const SAMPLE_USERS: UserResponse[] = [
  {
    id: 1,
    name: "Carlos Ruiz",
    email: "admin@empresa.com",
    role: "admin",
    active: true,
    created_at: "2026-11-20T09:00:00Z",
  },
  {
    id: 2,
    name: "Ana Pérez",
    email: "ana.perez@empresa.com",
    role: "rrhh",
    active: false,
    created_at: "2026-11-21T10:30:00Z",
  },
  {
    id: 3,
    name: "Luis Torres",
    email: "luis.torres@empresa.com",
    role: "rrhh",
    active: true,
    created_at: "2026-11-22T11:00:00Z",
  },
];

describe("UsersPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("muestra la tabla de usuarios con nombre, email, rol, estado y acciones", async () => {
    const listSpy = vi.spyOn(api, "listUsers").mockResolvedValueOnce(SAMPLE_USERS);

    renderUsersPage();

    expect(screen.getByText(/Cargando usuarios/i)).toBeInTheDocument();

    const table = await screen.findByRole("table");
    expect(listSpy).toHaveBeenCalledWith(
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    const rows = within(table).getAllByRole("row");
    // 1 fila de encabezado + 3 usuarios
    expect(rows).toHaveLength(4);

    expect(within(table).getByRole("columnheader", { name: "Acciones" })).toBeInTheDocument();

    expect(within(table).getByText("Carlos Ruiz")).toBeInTheDocument();
    expect(within(table).getByText("admin@empresa.com")).toBeInTheDocument();
    expect(within(table).getByText("Administrador")).toBeInTheDocument();

    expect(within(table).getByText("Ana Pérez")).toBeInTheDocument();
    expect(within(table).getByText("ana.perez@empresa.com")).toBeInTheDocument();
    expect(within(table).getByText("Inactivo")).toBeInTheDocument();

    expect(within(table).getByText("Luis Torres")).toBeInTheDocument();
    expect(within(table).getByText("luis.torres@empresa.com")).toBeInTheDocument();
  });

  it("muestra estado vacío cuando no existen usuarios registrados", async () => {
    vi.spyOn(api, "listUsers").mockResolvedValueOnce([]);

    renderUsersPage();

    expect(
      await screen.findByText(/No hay usuarios registrados todavía/i),
    ).toBeInTheDocument();
  });

  it("crea un usuario correctamente sin recortar la contraseña, refresca la lista y no muestra ni conserva la contraseña", async () => {
    const user = userEvent.setup();
    const secretPassword = "  ClaveSecreta#2026  ";
    const createdUser: UserResponse = {
      id: 4,
      name: "Lucía Gómez",
      email: "lucia.gomez@empresa.com",
      role: "admin",
      active: true,
      created_at: "2026-12-01T14:00:00Z",
    };

    const listSpy = vi
      .spyOn(api, "listUsers")
      .mockResolvedValueOnce(SAMPLE_USERS)
      .mockResolvedValueOnce([...SAMPLE_USERS, createdUser]);

    const createSpy = vi.spyOn(api, "createUser").mockResolvedValueOnce(createdUser);

    const { container } = renderUsersPage();
    await screen.findByText("Carlos Ruiz");

    const nameInput = screen.getByLabelText("Nombre");
    const emailInput = screen.getByLabelText("Correo electrónico");
    const passwordInput = screen.getByLabelText("Contraseña");
    const roleSelect = screen.getByLabelText("Rol");

    expect(passwordInput).toHaveAttribute("type", "password");
    expect(passwordInput).toHaveAttribute("autocomplete", "new-password");
    expect(passwordInput).toHaveAttribute("minlength", "10");

    await user.type(nameInput, "  Lucía Gómez  ");
    await user.type(emailInput, "Lucia.Gomez@Empresa.com");
    await user.type(passwordInput, secretPassword);
    await user.selectOptions(roleSelect, "admin");
    await user.click(screen.getByRole("button", { name: "Crear usuario" }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        {
          name: "Lucía Gómez",
          email: "lucia.gomez@empresa.com",
          password: secretPassword,
          role: "admin",
        },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    await waitFor(() => {
      expect(listSpy).toHaveBeenCalledTimes(2);
    });

    const confirmation = await screen.findByRole("status");
    expect(confirmation).toHaveTextContent("Usuario creado correctamente");
    expect(confirmation).toHaveTextContent("Lucía Gómez");
    expect(confirmation).toHaveTextContent("lucia.gomez@empresa.com");

    // La contraseña no aparece en ningún lugar del DOM ni permanece en el input
    expect(passwordInput).toHaveValue("");
    expect(container.textContent).not.toContain(secretPassword);
    expect(container.textContent).not.toContain(secretPassword.trim());
    expect(container.innerHTML).not.toContain(secretPassword);
    expect(container.innerHTML).not.toContain(secretPassword.trim());

    // La tabla se actualizó con el nuevo usuario
    const table = screen.getByRole("table");
    expect(within(table).getByText("Lucía Gómez")).toBeInTheDocument();
  });

  it("maneja error 409 al crear usuario, vacía la contraseña y no la muestra en el DOM", async () => {
    const user = userEvent.setup();
    const secretPassword = "PasswordUnica409!";

    vi.spyOn(api, "listUsers").mockResolvedValueOnce(SAMPLE_USERS);
    vi.spyOn(api, "createUser").mockRejectedValueOnce(
      new ApiError(409, "El correo ya está registrado."),
    );

    const { container } = renderUsersPage();
    await screen.findByText("Carlos Ruiz");

    const passwordInput = screen.getByLabelText("Contraseña");

    await user.type(screen.getByLabelText("Nombre"), "Usuario Duplicado");
    await user.type(screen.getByLabelText("Correo electrónico"), "admin@empresa.com");
    await user.type(passwordInput, secretPassword);
    await user.click(screen.getByRole("button", { name: "Crear usuario" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/correo electrónico ya está registrado/i);

    // La contraseña se vacía tras el error y no aparece en el DOM
    expect(passwordInput).toHaveValue("");
    expect(container.textContent).not.toContain(secretPassword);
    expect(container.innerHTML).not.toContain(secretPassword);
  });

  it("maneja errores 403, 422 genérico sin exponer valores enviados y red caída con reintento", async () => {
    const user = userEvent.setup();
    const sensitivePassword = "MiClaveNoExponer422!";
    const sensitiveEmail = "datos-sensibles@empresa.com";

    // Error de red al cargar lista + reintento exitoso
    const listSpy = vi
      .spyOn(api, "listUsers")
      .mockRejectedValueOnce(new ApiError(0, "No se pudo conectar con el servidor."))
      .mockResolvedValueOnce(SAMPLE_USERS);

    const { container } = renderUsersPage();

    const listAlert = await screen.findByRole("alert");
    expect(listAlert).toHaveTextContent(/No se pudo conectar con el servidor/i);

    await user.click(screen.getByRole("button", { name: "Reintentar" }));
    await screen.findByText("Carlos Ruiz");
    expect(listSpy).toHaveBeenCalledTimes(2);

    // Error 422 al crear: mensaje genérico sin repetir los valores enviados
    vi.spyOn(api, "createUser")
      .mockRejectedValueOnce(
        new ApiError(422, `Invalid value: ${sensitiveEmail} / ${sensitivePassword}`),
      )
      .mockRejectedValueOnce(new ApiError(403, "Forbidden"));

    await user.type(screen.getByLabelText("Nombre"), "Prueba 422");
    await user.type(screen.getByLabelText("Correo electrónico"), sensitiveEmail);
    await user.type(screen.getByLabelText("Contraseña"), sensitivePassword);
    await user.click(screen.getByRole("button", { name: "Crear usuario" }));

    const alert422 = await screen.findByRole("alert");
    expect(alert422).toHaveTextContent(/no cumplen el formato esperado/i);
    expect(alert422.textContent).not.toContain(sensitiveEmail);
    expect(alert422.textContent).not.toContain(sensitivePassword);
    expect(screen.getByLabelText("Contraseña")).toHaveValue("");
    expect(container.textContent).not.toContain(sensitivePassword);

    // Error 403 al crear: sin permisos
    await user.type(screen.getByLabelText("Contraseña"), "OtraClaveValida123");
    await user.click(screen.getByRole("button", { name: "Crear usuario" }));

    const alert403 = await screen.findByRole("alert");
    expect(alert403).toHaveTextContent(/No tienes permisos/i);
    expect(screen.getByLabelText("Contraseña")).toHaveValue("");
  });

  it("muestra un nombre con <script> como texto plano y cancela peticiones con AbortController al desmontar", async () => {
    const xssName = '<script>window.__xssUsers=1</script>';
    let capturedSignal: AbortSignal | undefined;

    vi.spyOn(api, "listUsers").mockImplementationOnce(async (options) => {
      capturedSignal = options?.signal;
      return [
        {
          id: 9,
          name: xssName,
          email: "seguridad@empresa.com",
          role: "rrhh",
          active: true,
          created_at: "2026-12-01T15:00:00Z",
        },
      ];
    });

    const { container, unmount } = renderUsersPage();

    expect(await screen.findByText(xssName)).toBeInTheDocument();
    expect(container.querySelector("script")).toBeNull();

    expect(capturedSignal?.aborted).toBe(false);
    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });

  it("desactiva un usuario tras confirmación inline, deshabilita el botón mientras envía y actualiza la fila", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listUsers").mockResolvedValueOnce(SAMPLE_USERS);

    let resolvePatch!: (value: UserResponse) => void;
    const pendingPatch = new Promise<UserResponse>((resolve) => {
      resolvePatch = resolve;
    });
    const updateSpy = vi.spyOn(api, "updateUser").mockReturnValueOnce(pendingPatch);

    renderUsersPage();
    await screen.findByText("Luis Torres");

    const luisRow = screen.getByText("Luis Torres").closest("tr")!;
    await user.click(within(luisRow).getByRole("button", { name: "Desactivar" }));

    // Aún no llama a la API hasta confirmar
    expect(updateSpy).not.toHaveBeenCalled();
    expect(within(luisRow).getByText(/¿Desactivar cuenta\?/i)).toBeInTheDocument();

    const confirmBtn = within(luisRow).getByRole("button", { name: "Confirmar" });
    await user.click(confirmBtn);

    expect(updateSpy).toHaveBeenCalledWith(
      3,
      { active: false },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    // Mientras se envía, los botones de la fila están deshabilitados
    expect(within(luisRow).getByRole("button", { name: /Desactivando/i })).toBeDisabled();
    expect(within(luisRow).getByRole("button", { name: "Cancelar" })).toBeDisabled();

    resolvePatch({
      ...SAMPLE_USERS[2]!,
      active: false,
    });

    await waitFor(() => {
      expect(within(luisRow).getByText("Inactivo")).toBeInTheDocument();
    });
    expect(within(luisRow).getByRole("button", { name: "Activar" })).toBeEnabled();
  });

  it("cancela la confirmación inline de desactivación sin llamar al backend", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listUsers").mockResolvedValueOnce(SAMPLE_USERS);
    const updateSpy = vi.spyOn(api, "updateUser");

    renderUsersPage();
    await screen.findByText("Luis Torres");

    const luisRow = screen.getByText("Luis Torres").closest("tr")!;
    await user.click(within(luisRow).getByRole("button", { name: "Desactivar" }));
    expect(within(luisRow).getByText(/¿Desactivar cuenta\?/i)).toBeInTheDocument();

    await user.click(within(luisRow).getByRole("button", { name: "Cancelar" }));

    expect(within(luisRow).queryByText(/¿Desactivar cuenta\?/i)).not.toBeInTheDocument();
    expect(within(luisRow).getByRole("button", { name: "Desactivar" })).toBeEnabled();
    expect(within(luisRow).getByText("Activo")).toBeInTheDocument();
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("activa un usuario inactivo directamente y actualiza la fila con la respuesta del servidor", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listUsers").mockResolvedValueOnce(SAMPLE_USERS);

    let resolvePatch!: (value: UserResponse) => void;
    const pendingPatch = new Promise<UserResponse>((resolve) => {
      resolvePatch = resolve;
    });
    const updateSpy = vi.spyOn(api, "updateUser").mockReturnValueOnce(pendingPatch);

    renderUsersPage();
    await screen.findByText("Ana Pérez");

    const anaRow = screen.getByText("Ana Pérez").closest("tr")!;
    await user.click(within(anaRow).getByRole("button", { name: "Activar" }));

    expect(updateSpy).toHaveBeenCalledWith(
      2,
      { active: true },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(within(anaRow).getByRole("button", { name: /Activando/i })).toBeDisabled();

    resolvePatch({
      ...SAMPLE_USERS[1]!,
      active: true,
    });

    await waitFor(() => {
      expect(within(anaRow).getByText("Activo")).toBeInTheDocument();
    });
    expect(within(anaRow).getByRole("button", { name: "Desactivar" })).toBeEnabled();
  });

  it("deshabilita el botón de la propia cuenta comparando por email (sin requerir id) y muestra explicación", async () => {
    vi.spyOn(api, "listUsers").mockResolvedValueOnce(SAMPLE_USERS);

    // Usuario autenticado sin id y con mayúsculas en el email
    renderUsersPage({
      email: "Admin@Empresa.com",
      name: "Carlos Ruiz",
      role: "admin",
    });

    await screen.findByText("Carlos Ruiz");

    const selfRow = screen.getByText("Carlos Ruiz").closest("tr")!;
    const selfBtn = within(selfRow).getByRole("button", { name: "Desactivar" });
    expect(selfBtn).toBeDisabled();
    expect(
      within(selfRow).getByText(/No puedes desactivar tu propia cuenta/i),
    ).toBeInTheDocument();

    // Otros usuarios siguen habilitados
    const luisRow = screen.getByText("Luis Torres").closest("tr")!;
    expect(within(luisRow).getByRole("button", { name: "Desactivar" })).toBeEnabled();
  });

  it("maneja errores 409, 403, 404, 422 y red caída al actualizar estado, y cancela PATCH con AbortController al desmontar", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listUsers").mockResolvedValueOnce(SAMPLE_USERS);

    let capturedPatchSignal: AbortSignal | undefined;
    const updateSpy = vi
      .spyOn(api, "updateUser")
      .mockRejectedValueOnce(
        new ApiError(
          409,
          "No se puede realizar la operación: el sistema no puede quedar sin administradores activos.",
        ),
      )
      .mockRejectedValueOnce(new ApiError(403, "Forbidden"))
      .mockRejectedValueOnce(new ApiError(404, "Usuario no encontrado."))
      .mockRejectedValueOnce(new ApiError(422, "Invalid active value: false"))
      .mockRejectedValueOnce(new ApiError(0, "No se pudo conectar con el servidor."))
      .mockImplementationOnce(
        (_id, _payload, options) =>
          new Promise<UserResponse>(() => {
            capturedPatchSignal = options?.signal;
          }),
      );

    const { unmount } = renderUsersPage();
    await screen.findByText("Luis Torres");

    const luisRow = screen.getByText("Luis Torres").closest("tr")!;
    const anaRow = screen.getByText("Ana Pérez").closest("tr")!;

    // 409: regla del backend (último administrador)
    await user.click(within(luisRow).getByRole("button", { name: "Desactivar" }));
    await user.click(within(luisRow).getByRole("button", { name: "Confirmar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /sin administradores activos/i,
    );
    expect(within(luisRow).getByText("Activo")).toBeInTheDocument();

    // 403: sin permisos
    await user.click(within(anaRow).getByRole("button", { name: "Activar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/No tienes permisos/i);

    // 404: usuario no encontrado
    await user.click(within(anaRow).getByRole("button", { name: "Activar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/no fue encontrado/i);

    // 422: mensaje genérico sin mostrar valores enviados
    await user.click(within(anaRow).getByRole("button", { name: "Activar" }));
    const alert422 = await screen.findByRole("alert");
    expect(alert422).toHaveTextContent(/no cumplen el formato esperado/i);
    expect(alert422.textContent).not.toContain("false");

    // Red caída
    await user.click(within(anaRow).getByRole("button", { name: "Activar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /No se pudo conectar con el servidor/i,
    );

    // AbortController en PATCH al desmontar
    await user.click(within(anaRow).getByRole("button", { name: "Activar" }));
    expect(updateSpy).toHaveBeenCalledTimes(6);
    expect(capturedPatchSignal?.aborted).toBe(false);
    unmount();
    expect(capturedPatchSignal?.aborted).toBe(true);
  });

  it("deshabilita Restablecer contraseña en la cuenta propia con el aviso hacia Mi cuenta", async () => {
    vi.spyOn(api, "listUsers").mockResolvedValueOnce(SAMPLE_USERS);

    renderUsersPage();
    await screen.findByText("Carlos Ruiz");

    const selfRow = screen.getByText("Carlos Ruiz").closest("tr")!;
    const resetBtn = within(selfRow).getByRole("button", { name: "Restablecer contraseña" });
    expect(resetBtn).toBeDisabled();
    expect(
      within(selfRow).getByText("Usa Mi cuenta para cambiar tu contraseña"),
    ).toBeInTheDocument();

    // En otros usuarios el botón sí está habilitado
    const luisRow = screen.getByText("Luis Torres").closest("tr")!;
    expect(
      within(luisRow).getByRole("button", { name: "Restablecer contraseña" }),
    ).toBeEnabled();
  });

  it("restablece contraseña como admin con un solo formulario inline a la vez, sin trim y sin exponer la clave en el DOM", async () => {
    const user = userEvent.setup();
    const secretNewPass = "  TempReset#2026  ";
    vi.spyOn(api, "listUsers").mockResolvedValueOnce(SAMPLE_USERS);

    let resolveReset!: (value: UserResponse) => void;
    const pendingReset = new Promise<UserResponse>((resolve) => {
      resolveReset = resolve;
    });
    const updateSpy = vi.spyOn(api, "updateUser").mockReturnValueOnce(pendingReset);

    const { container } = renderUsersPage();
    await screen.findByText("Luis Torres");

    const anaRow = screen.getByText("Ana Pérez").closest("tr")!;
    const luisRow = screen.getByText("Luis Torres").closest("tr")!;

    // Abre en Ana y luego en Luis: solo un formulario abierto a la vez
    await user.click(within(anaRow).getByRole("button", { name: "Restablecer contraseña" }));
    expect(within(anaRow).getByLabelText(/Nueva contraseña para Ana Pérez/i)).toBeInTheDocument();

    await user.click(within(luisRow).getByRole("button", { name: "Restablecer contraseña" }));
    expect(
      within(anaRow).queryByLabelText(/Nueva contraseña para Ana Pérez/i),
    ).not.toBeInTheDocument();

    const luisInput = within(luisRow).getByLabelText(/Nueva contraseña para Luis Torres/i);
    expect(luisInput).toHaveAttribute("type", "password");
    expect(luisInput).toHaveAttribute("minlength", "10");
    expect(luisInput).toHaveAttribute("maxlength", "128");
    expect(luisInput).toHaveAttribute("autocomplete", "new-password");

    await user.type(luisInput, secretNewPass);
    await user.click(within(luisRow).getByRole("button", { name: "Confirmar" }));

    expect(updateSpy).toHaveBeenCalledWith(
      3,
      { password: secretNewPass },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(luisInput).toHaveValue("");
    expect(within(luisRow).getByRole("button", { name: /Guardando/i })).toBeDisabled();
    expect(within(luisRow).getByRole("button", { name: "Cancelar" })).toBeDisabled();

    resolveReset(SAMPLE_USERS[2]!);

    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(
      "Contraseña restablecida para Luis Torres. Compártela por un canal seguro.",
    );
    expect(
      within(luisRow).queryByLabelText(/Nueva contraseña para Luis Torres/i),
    ).not.toBeInTheDocument();
    expect(container.textContent).not.toContain(secretNewPass);
    expect(container.textContent).not.toContain(secretNewPass.trim());
    expect(container.innerHTML).not.toContain(secretNewPass.trim());
  });

  it("maneja errores 400, 403, 404, 422 sin eco, 429 y red caída al restablecer contraseña, vacía el campo y cancela con AbortController", async () => {
    const user = userEvent.setup();
    const secretAttempt = "ClaveResetFallida#2026";
    vi.spyOn(api, "listUsers").mockResolvedValueOnce(SAMPLE_USERS);

    let capturedSignal: AbortSignal | undefined;
    const updateSpy = vi
      .spyOn(api, "updateUser")
      .mockRejectedValueOnce(new ApiError(400, "Solicitud rechazada por el servidor."))
      .mockRejectedValueOnce(new ApiError(403, "Forbidden"))
      .mockRejectedValueOnce(new ApiError(404, "Usuario no encontrado."))
      .mockRejectedValueOnce(new ApiError(422, `Invalid password: ${secretAttempt}`))
      .mockRejectedValueOnce(
        new ApiError(429, "Cuenta bloqueada temporalmente. Intenta en 15 minuto(s)."),
      )
      .mockRejectedValueOnce(new ApiError(0, "No se pudo conectar con el servidor."))
      .mockImplementationOnce(
        (_id, _payload, options) =>
          new Promise<UserResponse>(() => {
            capturedSignal = options?.signal;
          }),
      );

    const { container, unmount } = renderUsersPage();
    await screen.findByText("Luis Torres");

    const luisRow = screen.getByText("Luis Torres").closest("tr")!;
    await user.click(within(luisRow).getByRole("button", { name: "Restablecer contraseña" }));

    const input = within(luisRow).getByLabelText(/Nueva contraseña para Luis Torres/i);
    const confirmBtn = within(luisRow).getByRole("button", { name: "Confirmar" });

    // Validación en cliente (corta) no llama a la API y vacía el campo
    await user.type(input, "corta123");
    await user.click(confirmBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(/al menos 10 caracteres/i);
    expect(input).toHaveValue("");
    expect(updateSpy).not.toHaveBeenCalled();

    // 400
    await user.type(input, secretAttempt);
    await user.click(confirmBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Solicitud rechazada por el servidor.",
    );
    expect(input).toHaveValue("");

    // 403
    await user.type(input, secretAttempt);
    await user.click(confirmBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(/No tienes permisos/i);
    expect(input).toHaveValue("");

    // 404
    await user.type(input, secretAttempt);
    await user.click(confirmBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(/no fue encontrado/i);
    expect(input).toHaveValue("");

    // 422 sin eco
    await user.type(input, secretAttempt);
    await user.click(confirmBtn);
    const alert422 = await screen.findByRole("alert");
    expect(alert422).toHaveTextContent(/no cumplen el formato esperado/i);
    expect(alert422.textContent).not.toContain(secretAttempt);
    expect(container.textContent).not.toContain(secretAttempt);
    expect(input).toHaveValue("");

    // 429
    await user.type(input, secretAttempt);
    await user.click(confirmBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Cuenta bloqueada temporalmente. Intenta en 15 minuto(s).",
    );
    expect(input).toHaveValue("");

    // Red caída
    await user.type(input, secretAttempt);
    await user.click(confirmBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /No se pudo conectar con el servidor/i,
    );
    expect(input).toHaveValue("");

    // AbortController al desmontar
    await user.type(input, secretAttempt);
    await user.click(confirmBtn);
    expect(capturedSignal?.aborted).toBe(false);
    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });

  it("permite editar nombre y rol de un usuario inline (HU03) y deshabilita cambio de rol en cuenta propia", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "listUsers").mockResolvedValueOnce(SAMPLE_USERS);

    const updateSpy = vi
      .spyOn(api, "updateUser")
      .mockResolvedValueOnce({
        ...SAMPLE_USERS[2]!,
        name: "Luis Torres Vega",
        role: "admin",
      })
      .mockRejectedValueOnce(
        new ApiError(
          409,
          "No se puede realizar la operación: el sistema no puede quedar sin administradores activos.",
        ),
      );

    renderUsersPage();
    await screen.findByText("Luis Torres");

    // Cuenta propia: botón Editar abre formulario pero el select de rol está deshabilitado
    const selfRow = screen.getByText("Carlos Ruiz").closest("tr")!;
    await user.click(within(selfRow).getByRole("button", { name: "Editar" }));
    expect(within(selfRow).getByLabelText(/Editar rol de Carlos Ruiz/i)).toBeDisabled();
    await user.click(within(selfRow).getByRole("button", { name: "Cancelar" }));

    // Otro usuario: edita nombre y rol
    const luisRow = screen.getByText("Luis Torres").closest("tr")!;
    await user.click(within(luisRow).getByRole("button", { name: "Editar" }));

    const nameInput = within(luisRow).getByLabelText(/Editar nombre de Luis Torres/i);
    const roleSelect = within(luisRow).getByLabelText(/Editar rol de Luis Torres/i);

    await user.clear(nameInput);
    await user.type(nameInput, "  Luis Torres Vega  ");
    await user.selectOptions(roleSelect, "admin");
    await user.click(within(luisRow).getByRole("button", { name: "Guardar" }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenNthCalledWith(
        1,
        3,
        { name: "Luis Torres Vega", role: "admin" },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    expect(await screen.findByText("Luis Torres Vega")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Usuario Luis Torres Vega actualizado correctamente.",
    );

    // Manejo de error 409 al intentar cambiar rol
    const updatedRow = screen.getByText("Luis Torres Vega").closest("tr")!;
    await user.click(within(updatedRow).getByRole("button", { name: "Editar" }));
    await user.selectOptions(
      within(updatedRow).getByLabelText(/Editar rol de Luis Torres Vega/i),
      "rrhh",
    );
    await user.click(within(updatedRow).getByRole("button", { name: "Guardar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /sin administradores activos/i,
    );
  });
});
