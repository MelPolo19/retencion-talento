import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../auth/AuthContext";
import { ThemeProvider } from "../../theme/ThemeContext";
import { AppLayout } from "../AppLayout";
import { ErrorBoundary } from "../ErrorBoundary";
import { ToastProvider, useToast } from "../ui";

function Boom(): never {
  throw new Error("Fallo de prueba");
}

function ToastTrigger() {
  const { showToast } = useToast();
  return (
    <button type="button" onClick={() => showToast("Operación guardada", "success")}>
      Disparar aviso
    </button>
  );
}

describe("AppLayout (breadcrumbs, perfil, tema, sidebar y título), Toast y ErrorBoundary", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    document.documentElement.classList.remove("dark");
  });

  it("muestra breadcrumbs de la ruta actual, actualiza document.title, enlaza el perfil a /cuenta, alterna modo oscuro y colapsa sidebar", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter
        initialEntries={["/datasets/7/employees/1052"]}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <ThemeProvider>
          <AuthProvider
            initialUser={{
              id: 2,
              email: "ana@empresa.com",
              name: "Ana Pérez",
              role: "rrhh",
            }}
          >
            <Routes>
              <Route element={<AppLayout />}>
                <Route
                  path="/datasets/:datasetId/employees/:employeeId"
                  element={<div>Contenido detalle</div>}
                />
              </Route>
            </Routes>
          </AuthProvider>
        </ThemeProvider>
      </MemoryRouter>,
    );

    const breadcrumbNav = screen.getByRole("navigation", { name: "Ruta actual" });
    expect(breadcrumbNav).toHaveTextContent("Cargas CSV");
    expect(breadcrumbNav).toHaveTextContent("Carga #7");
    expect(breadcrumbNav).toHaveTextContent("EMP-1052");
    expect(document.title).toBe("EMP-1052 · Retención de Talento");

    const profileLink = screen.getByRole("link", { name: /Ana Pérez/i });
    expect(profileLink).toHaveAttribute("href", "/cuenta");

    // No escribe en localStorage antes de que el usuario elija tema o colapse el menú
    expect(localStorage.length).toBe(0);

    await user.click(screen.getByRole("button", { name: "Cambiar a modo oscuro" }));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("retencion_talento_theme")).toBe("dark");

    await user.click(screen.getByRole("button", { name: "Cambiar a modo claro" }));
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(localStorage.getItem("retencion_talento_theme")).toBe("light");

    // Colapsar y expandir menú lateral
    await user.click(screen.getByRole("button", { name: "Contraer menú lateral" }));
    expect(screen.getByRole("button", { name: "Expandir menú lateral" })).toBeInTheDocument();
    const sidebarNav = screen.getByRole("navigation", { name: "Secciones del sistema" });
    expect(within(sidebarNav).getByRole("link", { name: "Cargas CSV" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Expandir menú lateral" }));
    expect(screen.getByRole("button", { name: "Contraer menú lateral" })).toBeInTheDocument();
  });

  it("muestra y permite cerrar una notificación toast flotante", async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Disparar aviso" }));
    expect(screen.getByText("Operación guardada")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cerrar notificación" }));
    expect(screen.queryByText("Operación guardada")).not.toBeInTheDocument();
  });

  it("captura errores de renderizado en ErrorBoundary y muestra pantalla de recuperación", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Ocurrió un problema inesperado",
    );
    expect(screen.getByRole("button", { name: /Recargar página/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ir al inicio/i })).toBeInTheDocument();
  });
});
