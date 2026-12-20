import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, clearStoredToken, getStoredToken } from "../../api";
import { AuthProvider } from "../../auth/AuthContext";
import { ProtectedRoute } from "../../auth/ProtectedRoute";
import { HomePage } from "../HomePage";
import { LoginPage } from "../LoginPage";

function renderLoginApp() {
  return render(
    <MemoryRouter
      initialEntries={["/login"]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AuthProvider initialUser={null}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <HomePage />
              </ProtectedRoute>
            }
          />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe("LoginPage", () => {
  beforeEach(() => {
    clearStoredToken();
    sessionStorage.clear();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("muestra el mensaje de error en español cuando las credenciales son incorrectas", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "login").mockRejectedValueOnce(
      new ApiError(401, "Credenciales incorrectas."),
    );

    renderLoginApp();

    await user.type(screen.getByLabelText("Correo electrónico"), "rrhh@empresa.com");
    await user.type(screen.getByLabelText("Contraseña"), "clave-erronea");
    await user.click(screen.getByRole("button", { name: "Ingresar" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Credenciales incorrectas.");
    expect(screen.getByRole("button", { name: "Ingresar" })).toBeEnabled();
    expect(getStoredToken()).toBeNull();
  });

  it("deshabilita el botón mientras carga, guarda el token en sessionStorage y redirige al iniciar sesión", async () => {
    const user = userEvent.setup();

    let resolveLogin!: (value: {
      access_token: string;
      token_type: "bearer";
      role: "rrhh";
      name: string;
    }) => void;

    const pendingLogin = new Promise<{
      access_token: string;
      token_type: "bearer";
      role: "rrhh";
      name: string;
    }>((resolve) => {
      resolveLogin = resolve;
    });

    vi.spyOn(api, "login").mockReturnValueOnce(pendingLogin);
    vi.spyOn(api, "listDatasets").mockResolvedValueOnce([]);

    renderLoginApp();

    await user.type(screen.getByLabelText("Correo electrónico"), "rrhh@empresa.com");
    await user.type(screen.getByLabelText("Contraseña"), "ClaveSegura123!");
    await user.click(screen.getByRole("button", { name: "Ingresar" }));

    // Mientras la petición está en curso, el botón permanece deshabilitado
    const loadingButton = screen.getByRole("button", { name: /Iniciando sesión/i });
    expect(loadingButton).toBeDisabled();

    resolveLogin({
      access_token: "token-sesion-ok",
      token_type: "bearer",
      role: "rrhh",
      name: "María López",
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /Panel de riesgo de renuncia/i }),
      ).toBeInTheDocument();
    });

    expect(getStoredToken()).toBe("token-sesion-ok");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(1);
  });

  it("permite alternar la visibilidad de la contraseña desde el formulario de login", async () => {
    const user = userEvent.setup();
    renderLoginApp();

    const passwordInput = screen.getByLabelText("Contraseña");
    expect(passwordInput).toHaveAttribute("type", "password");

    await user.click(screen.getByRole("button", { name: "Mostrar contraseña" }));
    expect(passwordInput).toHaveAttribute("type", "text");

    await user.click(screen.getByRole("button", { name: "Ocultar contraseña" }));
    expect(passwordInput).toHaveAttribute("type", "password");
  });
});
