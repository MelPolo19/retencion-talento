import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../auth/AuthContext";
import { AppLayout } from "../AppLayout";
import { ErrorBoundary } from "../ErrorBoundary";

function Boom(): never {
  throw new Error("Fallo de prueba");
}

describe("AppLayout (breadcrumbs, perfil y título) y ErrorBoundary", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("muestra breadcrumbs de la ruta actual, actualiza document.title y enlaza el perfil a /cuenta", () => {
    render(
      <MemoryRouter
        initialEntries={["/datasets/7/employees/1052"]}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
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
      </MemoryRouter>,
    );

    const breadcrumbNav = screen.getByRole("navigation", { name: "Ruta actual" });
    expect(breadcrumbNav).toHaveTextContent("Cargas CSV");
    expect(breadcrumbNav).toHaveTextContent("Carga #7");
    expect(breadcrumbNav).toHaveTextContent("EMP-1052");
    expect(document.title).toBe("EMP-1052 · Retención de Talento");

    const profileLink = screen.getByRole("link", { name: /Ana Pérez/i });
    expect(profileLink).toHaveAttribute("href", "/cuenta");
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
