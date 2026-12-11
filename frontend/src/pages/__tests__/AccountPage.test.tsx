import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppRoutes } from "../../App";
import {
  api,
  ApiError,
  clearStoredToken,
  getStoredToken,
  setStoredToken,
} from "../../api";
import { AuthProvider, type AuthUser } from "../../auth/AuthContext";
import { AccountPage } from "../AccountPage";

const RRHH_USER: AuthUser = {
  id: 2,
  email: "ana.perez@empresa.com",
  name: "Ana Pérez",
  role: "rrhh",
};

const ADMIN_USER: AuthUser = {
  id: 1,
  email: "admin@empresa.com",
  name: "Carlos Ruiz",
  role: "admin",
};

function renderAccountPage(initialUser: AuthUser = RRHH_USER) {
  return render(
    <MemoryRouter
      initialEntries={["/cuenta"]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AuthProvider initialUser={initialUser}>
        <AccountPage />
      </AuthProvider>
    </MemoryRouter>,
  );
}

function renderFullAppAtAccount(initialUser: AuthUser | null = RRHH_USER) {
  return render(
    <MemoryRouter
      initialEntries={["/cuenta"]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AuthProvider initialUser={initialUser}>
        <AppRoutes />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe("AccountPage (/cuenta)", () => {
  beforeEach(() => {
    clearStoredToken();
    sessionStorage.clear();
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("es accesible para rrhh y admin desde /cuenta con enlace Mi cuenta en AppLayout, y redirige sin sesión", () => {
    const { unmount: unmountUnauth } = renderFullAppAtAccount(null);
    expect(screen.getByRole("heading", { name: "Iniciar sesión" })).toBeInTheDocument();
    unmountUnauth();

    const { unmount: unmountRrhh } = renderFullAppAtAccount(RRHH_USER);
    expect(screen.getByRole("link", { name: "Mi cuenta" })).toHaveAttribute("href", "/cuenta");
    expect(screen.getByRole("heading", { name: "Mi cuenta" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Cambiar contraseña" })).toBeInTheDocument();
    unmountRrhh();

    renderFullAppAtAccount(ADMIN_USER);
    expect(screen.getByRole("link", { name: "Mi cuenta" })).toHaveAttribute("href", "/cuenta");
    expect(screen.getByRole("heading", { name: "Mi cuenta" })).toBeInTheDocument();
  });

  it("cambia la contraseña correctamente sin trim, deshabilita mientras envía, vacía los campos y no expone contraseñas en el DOM", async () => {
    const user = userEvent.setup();
    const currentSecret = "  ClaveActual#2026  ";
    const newSecret = "  ClaveNuevaSegura#2026  ";

    let resolveChange!: () => void;
    const pendingPromise = new Promise<void>((resolve) => {
      resolveChange = resolve;
    });
    const changeSpy = vi.spyOn(api, "changePassword").mockReturnValueOnce(pendingPromise);

    const { container } = renderAccountPage();

    const currentInput = screen.getByLabelText("Contraseña actual");
    const newInput = screen.getByLabelText("Nueva contraseña");
    const confirmInput = screen.getByLabelText("Confirmar nueva contraseña");
    const submitBtn = screen.getByRole("button", { name: "Cambiar contraseña" });

    expect(currentInput).toHaveAttribute("type", "password");
    expect(currentInput).toHaveAttribute("autocomplete", "current-password");
    expect(newInput).toHaveAttribute("type", "password");
    expect(newInput).toHaveAttribute("autocomplete", "new-password");
    expect(confirmInput).toHaveAttribute("type", "password");
    expect(confirmInput).toHaveAttribute("autocomplete", "new-password");

    await user.type(currentInput, currentSecret);
    await user.type(newInput, newSecret);
    await user.type(confirmInput, newSecret);
    await user.click(submitBtn);

    expect(changeSpy).toHaveBeenCalledWith(
      {
        current_password: currentSecret,
        new_password: newSecret,
      },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    // Botón deshabilitado mientras envía y campos ya vaciados
    expect(screen.getByRole("button", { name: /Actualizando contraseña/i })).toBeDisabled();
    expect(currentInput).toHaveValue("");
    expect(newInput).toHaveValue("");
    expect(confirmInput).toHaveValue("");

    resolveChange();

    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("Contraseña actualizada correctamente.");
    expect(screen.getByRole("button", { name: "Cambiar contraseña" })).toBeEnabled();

    // Ninguna contraseña aparece en los campos ni en el DOM
    expect(currentInput).toHaveValue("");
    expect(newInput).toHaveValue("");
    expect(confirmInput).toHaveValue("");
    expect(container.textContent).not.toContain(currentSecret);
    expect(container.textContent).not.toContain(currentSecret.trim());
    expect(container.textContent).not.toContain(newSecret);
    expect(container.textContent).not.toContain(newSecret.trim());
    expect(container.innerHTML).not.toContain(currentSecret.trim());
    expect(container.innerHTML).not.toContain(newSecret.trim());
  });

  it("valida en cliente confirmación distinta, longitud y nueva igual a actual sin llamar a la API y vacía los campos", async () => {
    const user = userEvent.setup();
    const changeSpy = vi.spyOn(api, "changePassword");
    const { container } = renderAccountPage();

    const currentInput = screen.getByLabelText("Contraseña actual");
    const newInput = screen.getByLabelText("Nueva contraseña");
    const confirmInput = screen.getByLabelText("Confirmar nueva contraseña");
    const submitBtn = screen.getByRole("button", { name: "Cambiar contraseña" });

    // Confirmación distinta
    const mismatchNew = "ClaveNuevaUnica#1";
    const mismatchConfirm = "ClaveDistinta#222";
    await user.type(currentInput, "ClaveActual#1234");
    await user.type(newInput, mismatchNew);
    await user.type(confirmInput, mismatchConfirm);
    await user.click(submitBtn);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /confirmación no coincide/i,
    );
    expect(changeSpy).not.toHaveBeenCalled();
    expect(currentInput).toHaveValue("");
    expect(newInput).toHaveValue("");
    expect(confirmInput).toHaveValue("");
    expect(container.textContent).not.toContain(mismatchNew);
    expect(container.textContent).not.toContain(mismatchConfirm);

    // Nueva menor a 10 caracteres
    await user.type(currentInput, "ClaveActual#1234");
    await user.type(newInput, "corta1234");
    await user.type(confirmInput, "corta1234");
    await user.click(submitBtn);

    expect(await screen.findByRole("alert")).toHaveTextContent(/al menos 10 caracteres/i);
    expect(changeSpy).not.toHaveBeenCalled();
    expect(newInput).toHaveValue("");

    // Nueva igual a la actual
    await user.type(currentInput, "MismaClave1234");
    await user.type(newInput, "MismaClave1234");
    await user.type(confirmInput, "MismaClave1234");
    await user.click(submitBtn);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /distinta de la actual/i,
    );
    expect(changeSpy).not.toHaveBeenCalled();
    expect(currentInput).toHaveValue("");
  });

  it("ante 400 muestra el detail del backend como texto plano, NO cierra sesión y vacía los campos", async () => {
    const user = userEvent.setup();
    const activeToken = "jwt-sesion-activa-400";
    setStoredToken(activeToken);

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "La contraseña actual no es correcta" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const wrongSecret = "ClaveErronea#999";
    const newSecret = "ClaveNuevaValida#999";

    const { container } = renderFullAppAtAccount(RRHH_USER);

    const currentInput = screen.getByLabelText("Contraseña actual");
    const newInput = screen.getByLabelText("Nueva contraseña");
    const confirmInput = screen.getByLabelText("Confirmar nueva contraseña");

    await user.type(currentInput, wrongSecret);
    await user.type(newInput, newSecret);
    await user.type(confirmInput, newSecret);
    await user.click(screen.getByRole("button", { name: "Cambiar contraseña" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("La contraseña actual no es correcta");

    // Un 400 NO cierra la sesión ni redirige a /login
    expect(getStoredToken()).toBe(activeToken);
    expect(screen.getByRole("heading", { name: "Mi cuenta" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Iniciar sesión" })).not.toBeInTheDocument();

    // Campos vaciados y contraseñas ausentes del DOM
    expect(currentInput).toHaveValue("");
    expect(newInput).toHaveValue("");
    expect(confirmInput).toHaveValue("");
    expect(container.textContent).not.toContain(wrongSecret);
    expect(container.textContent).not.toContain(newSecret);
  });

  it("maneja 429 con detail como texto plano, 422 genérico sin eco y red caída", async () => {
    const user = userEvent.setup();
    const secretCurrent = "MiActualSecreta#422";
    const secretNew = "MiNuevaSecreta#422";

    vi.spyOn(api, "changePassword")
      .mockRejectedValueOnce(
        new ApiError(429, "Cuenta bloqueada temporalmente. Intenta en 15 minuto(s)."),
      )
      .mockRejectedValueOnce(
        new ApiError(422, `Valor inválido: ${secretCurrent} / ${secretNew}`),
      )
      .mockRejectedValueOnce(new ApiError(0, "No se pudo conectar con el servidor."));

    const { container } = renderAccountPage();

    const currentInput = screen.getByLabelText("Contraseña actual");
    const newInput = screen.getByLabelText("Nueva contraseña");
    const confirmInput = screen.getByLabelText("Confirmar nueva contraseña");
    const submitBtn = screen.getByRole("button", { name: "Cambiar contraseña" });

    // 429
    await user.type(currentInput, secretCurrent);
    await user.type(newInput, secretNew);
    await user.type(confirmInput, secretNew);
    await user.click(submitBtn);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Cuenta bloqueada temporalmente. Intenta en 15 minuto(s).",
    );
    expect(currentInput).toHaveValue("");
    expect(newInput).toHaveValue("");
    expect(confirmInput).toHaveValue("");

    // 422 sin eco
    await user.type(currentInput, secretCurrent);
    await user.type(newInput, secretNew);
    await user.type(confirmInput, secretNew);
    await user.click(submitBtn);

    const alert422 = await screen.findByRole("alert");
    expect(alert422).toHaveTextContent(/no cumplen el formato esperado/i);
    expect(alert422.textContent).not.toContain(secretCurrent);
    expect(alert422.textContent).not.toContain(secretNew);
    expect(container.textContent).not.toContain(secretCurrent);
    expect(container.textContent).not.toContain(secretNew);
    expect(currentInput).toHaveValue("");
    expect(newInput).toHaveValue("");
    expect(confirmInput).toHaveValue("");

    // Red caída
    await user.type(currentInput, secretCurrent);
    await user.type(newInput, secretNew);
    await user.type(confirmInput, secretNew);
    await user.click(submitBtn);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /No se pudo conectar con el servidor/i,
    );
  });

  it("muestra <script> del backend como texto plano, cancela con AbortController y limpia campos al desmontar", async () => {
    const user = userEvent.setup();
    const xssDetail = "<script>window.__xssAccount=1</script>";
    let capturedSignal: AbortSignal | undefined;

    vi.spyOn(api, "changePassword")
      .mockRejectedValueOnce(new ApiError(400, xssDetail))
      .mockImplementationOnce(
        (_payload, options) =>
          new Promise<void>(() => {
            capturedSignal = options?.signal;
          }),
      );

    const { container, unmount } = renderAccountPage();

    const currentInput = screen.getByLabelText("Contraseña actual") as HTMLInputElement;
    const newInput = screen.getByLabelText("Nueva contraseña") as HTMLInputElement;
    const confirmInput = screen.getByLabelText("Confirmar nueva contraseña") as HTMLInputElement;

    await user.type(currentInput, "ClaveActual#1234");
    await user.type(newInput, "ClaveNueva#12345");
    await user.type(confirmInput, "ClaveNueva#12345");
    await user.click(screen.getByRole("button", { name: "Cambiar contraseña" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(xssDetail);
    expect(container.querySelector("script")).toBeNull();

    // Petición en curso cancelada y campos vaciados al desmontar
    await user.type(currentInput, "ClaveActual#1234");
    await user.type(newInput, "ClaveNueva#54321");
    await user.type(confirmInput, "ClaveNueva#54321");
    await user.click(screen.getByRole("button", { name: "Cambiar contraseña" }));

    await waitFor(() => {
      expect(capturedSignal).toBeDefined();
    });
    expect(capturedSignal?.aborted).toBe(false);

    unmount();
    expect(capturedSignal?.aborted).toBe(true);
    expect(currentInput.value).toBe("");
    expect(newInput.value).toBe("");
    expect(confirmInput.value).toBe("");
  });
});
