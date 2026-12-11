import type { ReactNode } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import type { UserRole } from "../api";
import { useAuth } from "./AuthContext";

interface ProtectedRouteProps {
  children: ReactNode;
  allowedRoles?: UserRole[];
}

export function ProtectedRoute({ children, allowedRoles }: ProtectedRouteProps) {
  const { isAuthenticated, isLoading, role } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-screen items-center justify-center bg-canvas px-4"
      >
        <div className="flex items-center gap-3 rounded-card border border-line bg-surface px-6 py-4 shadow-sm">
          <span
            aria-hidden="true"
            className="h-5 w-5 animate-spin rounded-full border-2 border-brand border-t-transparent"
          />
          <span className="text-sm font-medium text-ink">Verificando sesión…</span>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (allowedRoles && (!role || !allowedRoles.includes(role))) {
    return (
      <div className="mx-auto max-w-lg py-10">
        <div
          role="alert"
          className="rounded-card border border-risk-high/25 bg-surface p-6 shadow-sm"
        >
          <span className="inline-block rounded-full bg-risk-high-soft px-3 py-1 text-xs font-semibold text-risk-high">
            Acceso restringido
          </span>
          <h2 className="mt-3 text-xl font-semibold text-ink">
            No tienes permisos para acceder a esta sección
          </h2>
          <p className="mt-2 text-sm text-muted">
            Esta vista está reservada para cuentas con rol de administrador. Si necesitas
            acceso, solicita la autorización correspondiente.
          </p>
          <Link
            to="/"
            className="mt-5 inline-flex items-center rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-brand-ink transition-colors hover:bg-brand-hover"
          >
            Volver al inicio
          </Link>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
