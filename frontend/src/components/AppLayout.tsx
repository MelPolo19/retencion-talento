import { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { formatRoleLabel } from "../utils/format";

interface NavItem {
  to: string;
  label: string;
  end?: boolean;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Inicio", end: true },
  { to: "/datasets", label: "Cargas CSV" },
  { to: "/usuarios", label: "Usuarios", adminOnly: true },
  { to: "/cuenta", label: "Mi cuenta" },
];

export function AppLayout() {
  const { user, role, logout } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const visibleNavItems = NAV_ITEMS.filter(
    (item) => !item.adminOnly || role === "admin",
  );

  function navLinkClasses({ isActive }: { isActive: boolean }): string {
    return [
      "flex items-center rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors",
      isActive
        ? "bg-brand-soft text-brand font-semibold"
        : "text-ink hover:bg-canvas hover:text-brand",
    ].join(" ");
  }

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      {/* Barra superior */}
      <header className="sticky top-0 z-30 bg-brand text-brand-ink shadow-sm">
        <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-controls="sidebar-navigation"
              aria-label={mobileMenuOpen ? "Cerrar menú de navegación" : "Abrir menú de navegación"}
              className="inline-flex items-center justify-center rounded-lg border border-white/25 p-2 text-brand-ink transition-colors hover:bg-white/10 lg:hidden"
            >
              <svg
                aria-hidden="true"
                className="h-5 w-5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                {mobileMenuOpen ? (
                  <>
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </>
                ) : (
                  <>
                    <line x1="3" y1="6" x2="21" y2="6" />
                    <line x1="3" y1="12" x2="21" y2="12" />
                    <line x1="3" y1="18" x2="21" y2="18" />
                  </>
                )}
              </svg>
            </button>

            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight sm:text-lg">
                Retención Prescriptiva de Talento
              </h1>
              <p className="hidden text-xs text-brand-ink/80 sm:block">
                PY-RT-002 · Análisis predictivo y retención
              </p>
            </div>
          </div>

          {user && (
            <div className="flex items-center gap-3 shrink-0">
              <div className="hidden text-right sm:block">
                <p className="text-sm font-semibold leading-tight">{user.name}</p>
                <p className="text-xs text-brand-ink/85">
                  Rol: {formatRoleLabel(user.role)}
                </p>
              </div>
              <span className="inline-flex rounded-full border border-white/30 bg-white/15 px-2.5 py-0.5 text-xs font-semibold sm:hidden">
                {formatRoleLabel(user.role)}
              </span>
              <button
                type="button"
                onClick={logout}
                className="rounded-lg border border-white/35 bg-white/10 px-3 py-1.5 text-xs font-semibold text-brand-ink transition-colors hover:bg-white/20 sm:text-sm"
              >
                Cerrar sesión
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="relative flex flex-1">
        {/* Fondo oscuro para menú móvil */}
        {mobileMenuOpen && (
          <div
            aria-hidden="true"
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 z-20 bg-ink/40 lg:hidden"
          />
        )}

        {/* Navegación lateral */}
        <aside
          id="sidebar-navigation"
          aria-label="Navegación principal"
          className={[
            "fixed inset-y-0 left-0 z-20 w-64 border-r border-line bg-surface pt-16 transition-transform duration-200 ease-out lg:static lg:translate-x-0 lg:pt-0",
            mobileMenuOpen ? "translate-x-0" : "-translate-x-full",
          ].join(" ")}
        >
          <div className="flex h-full flex-col justify-between p-4">
            <nav aria-label="Secciones del sistema" className="space-y-1">
              {user && (
                <div className="mb-4 rounded-lg border border-line bg-canvas px-3 py-2.5 sm:hidden">
                  <p className="truncate text-sm font-semibold text-ink">{user.name}</p>
                  <p className="text-xs text-muted">Rol: {formatRoleLabel(user.role)}</p>
                </div>
              )}

              {visibleNavItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setMobileMenuOpen(false)}
                  className={navLinkClasses}
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>

            <div className="mt-6 rounded-lg border border-line bg-canvas p-3 text-xs text-muted">
              Estimaciones de apoyo para RR. HH. Las decisiones finales siempre corresponden al
              equipo humano.
            </div>
          </div>
        </aside>

        {/* Contenido principal */}
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
