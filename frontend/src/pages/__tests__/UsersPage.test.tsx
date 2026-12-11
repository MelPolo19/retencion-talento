import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, type UserResponse } from "../../api";
import { UsersPage } from "../UsersPage";

function renderUsersPage() {
  return render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <UsersPage />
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
];

describe("UsersPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("muestra la tabla de usuarios con nombre, email, rol y estado", async () => {
    const listSpy = vi.spyOn(api, "listUsers").mockResolvedValueOnce(SAMPLE_USERS);

    renderUsersPage();

    expect(screen.getByText(/Cargando usuarios/i)).toBeInTheDocument();

    const table = await screen.findByRole("table");
    expect(listSpy).toHaveBeenCalledWith(
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    const rows = within(table).getAllByRole("row");
    // 1 fila de encabezado + 2 usuarios
    expect(rows).toHaveLength(3);

    expect(within(table).getByText("Carlos Ruiz")).toBeInTheDocument();
    expect(within(table).getByText("admin@empresa.com")).toBeInTheDocument();
    expect(within(table).getByText("Administrador")).toBeInTheDocument();
    expect(within(table).getByText("Activo")).toBeInTheDocument();

    expect(within(table).getByText("Ana Pérez")).toBeInTheDocument();
    expect(within(table).getByText("ana.perez@empresa.com")).toBeInTheDocument();
    expect(within(table).getByText("RR. HH.")).toBeInTheDocument();
    expect(within(table).getByText("Inactivo")).toBeInTheDocument();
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
      id: 3,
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
});
