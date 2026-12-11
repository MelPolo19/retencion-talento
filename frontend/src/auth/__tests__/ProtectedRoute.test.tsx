import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { clearStoredToken } from "../../api";
import { AppLayout } from "../../components/AppLayout";
import { AuthProvider, type AuthUser } from "../AuthContext";
import { ProtectedRoute } from "../ProtectedRoute";

function renderWithRouter(initialEntry: string, initialUser: AuthUser | null) {
  return render(
    <MemoryRouter
      initialEntries={[initialEntry]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AuthProvider initialUser={initialUser}>
        <Routes>
          <Route path="/login" element={<h1>Pantalla de inicio de sesión</h1>} />
          <Route
            element={
              <ProtectedRoute>
                <AppLayout />
              </ProtectedRoute>
            }
          >
            <Route path="/datasets" element={<h1>Sección protegida de cargas</h1>} />
            <Route
              path="/usuarios"
              element={
                <ProtectedRoute allowedRoles={["admin"]}>
                  <h1>Gestión de usuarios</h1>
                </ProtectedRoute>
              }
            />
          </Route>
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe("ProtectedRoute y visibilidad por rol", () => {
  beforeEach(() => {
    clearStoredToken();
    sessionStorage.clear();
  });

  it("redirige a /login cuando no hay sesión activa", () => {
    renderWithRouter("/datasets", null);

    expect(
      screen.getByRole("heading", { name: "Pantalla de inicio de sesión" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Sección protegida de cargas" }),
    ).not.toBeInTheDocument();
  });

  it("renderiza la ruta protegida cuando el usuario tiene sesión y oculta Usuarios a rrhh", () => {
    renderWithRouter("/datasets", {
      id: 2,
      email: "analista@empresa.com",
      name: "Ana Pérez",
      role: "rrhh",
    });

    expect(
      screen.getByRole("heading", { name: "Sección protegida de cargas" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Usuarios" })).not.toBeInTheDocument();
  });

  it("bloquea el acceso de rrhh a /usuarios", () => {
    renderWithRouter("/usuarios", {
      id: 2,
      email: "analista@empresa.com",
      name: "Ana Pérez",
      role: "rrhh",
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "No tienes permisos para acceder a esta sección",
    );
  });

  it("muestra el enlace Usuarios y permite acceder a /usuarios para el rol admin", () => {
    renderWithRouter("/usuarios", {
      id: 1,
      email: "admin@empresa.com",
      name: "Carlos Ruiz",
      role: "admin",
    });

    expect(screen.getByRole("link", { name: "Usuarios" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Gestión de usuarios" }),
    ).toBeInTheDocument();
  });
});
