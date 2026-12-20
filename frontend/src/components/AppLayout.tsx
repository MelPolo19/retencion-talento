import { Fragment, useEffect, useMemo, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import {
  ChevronRight,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  UserCog,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { formatRoleLabel } from "../utils/format";
import { Button } from "./ui";

const APP_TITLE_SUFFIX = "Retención de Talento";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  adminOnly?: boolean;
}

interface BreadcrumbItem {
  label: string;
  to?: string;
}

interface RouteMeta {
  title: string;
  breadcrumbs: BreadcrumbItem[];
}

const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Inicio", icon: LayoutDashboard, end: true },
  { to: "/datasets", label: "Cargas CSV", icon: FileSpreadsheet },
  { to: "/usuarios", label: "Usuarios", icon: Users, adminOnly: true },
  { to: "/cuenta", label: "Mi cuenta", icon: UserCog },
];

function resolveRouteMeta(pathname: string, state: unknown): RouteMeta {
  const navState =
    state && typeof state === "object"
      ? (state as { fromEmployeesSearch?: unknown; datasetFilename?: unknown })
      : null;
  const fromEmployeesSearch =
    typeof navState?.fromEmployeesSearch === "string" &&
    navState.fromEmployeesSearch.startsWith("?")
      ? navState.fromEmployeesSearch
      : "";

  const detailMatch = /^\/datasets\/(\d+)\/employees\/(\d+)\/?$/.exec(pathname);
  if (detailMatch) {
    const [, datasetId, employeeId] = detailMatch;
    return {
      title: `EMP-${employeeId} · ${APP_TITLE_SUFFIX}`,
      breadcrumbs: [
        { label: "Cargas CSV", to: "/datasets" },
        {
          label: `Carga #${datasetId}`,
          to: `/datasets/${datasetId}/employees${fromEmployeesSearch}`,
        },
        { label: `EMP-${employeeId}` },
      ],
    };
  }

  const employeesMatch = /^\/datasets\/(\d+)\/employees\/?$/.exec(pathname);
  if (employeesMatch) {
    const [, datasetId] = employeesMatch;
    return {
      title: `Empleados (Carga #${datasetId}) · ${APP_TITLE_SUFFIX}`,
      breadcrumbs: [
        { label: "Cargas CSV", to: "/datasets" },
        { label: `Carga #${datasetId}` },
      ],
    };
  }

  if (pathname === "/datasets" || pathname === "/datasets/") {
    return {
      title: `Cargas CSV · ${APP_TITLE_SUFFIX}`,
      breadcrumbs: [{ label: "Cargas CSV" }],
    };
  }

  if (pathname === "/usuarios" || pathname === "/usuarios/") {
    return {
      title: `Usuarios · ${APP_TITLE_SUFFIX}`,
      breadcrumbs: [{ label: "Usuarios" }],
    };
  }

  if (pathname === "/cuenta" || pathname === "/cuenta/") {
    return {
      title: `Mi cuenta · ${APP_TITLE_SUFFIX}`,
      breadcrumbs: [{ label: "Mi cuenta" }],
    };
  }

  return {
    title: `Panel de riesgo · ${APP_TITLE_SUFFIX}`,
    breadcrumbs: [{ label: "Panel de riesgo" }],
  };
}

function getUserInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return "U";
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function AppLayout() {
  const { user, role, logout } = useAuth();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const visibleNavItems = NAV_ITEMS.filter(
    (item) => !item.adminOnly || role === "admin",
  );

  const routeMeta = useMemo(
    () => resolveRouteMeta(location.pathname, location.state),
    [location.pathname, location.state],
  );

  useEffect(() => {
    document.title = routeMeta.title;
  }, [routeMeta.title]);

  useEffect(() => {
    if (!mobileMenuOpen) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileMenuOpen]);

  function navLinkClasses({ isActive }: { isActive: boolean }): string {
    return [
      "group relative flex items-center gap-3 rounded-control px-3.5 py-2.5 text-sm font-medium transition-colors",
      isActive
        ? "bg-sidebar-active text-white"
        : "text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink",
    ].join(" ");
  }

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      {/* Fondo oscuro para menú móvil */}
      {mobileMenuOpen && (
        <div
          aria-hidden="true"
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-30 bg-ink/45 lg:hidden"
        />
      )}

      {/* Menú lateral azul marino plano */}
      <aside
        id="sidebar-navigation"
        aria-label="Navegación principal"
        className={[
          "fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-ink transition-transform duration-200 ease-out lg:sticky lg:top-0 lg:z-auto lg:h-screen lg:translate-x-0",
          mobileMenuOpen ? "translate-x-0" : "-translate-x-full",
        ].join(" ")}
      >
        {/* Monograma tipográfico y marca */}
        <div className="flex items-center gap-3 border-b border-sidebar-border px-5 py-4">
          <div
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control border border-white/25 bg-sidebar-surface"
          >
            <span className="font-serif text-[15px] font-semibold tracking-[0.03em] text-white">
              RT
            </span>
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white">
              Retención de Talento
            </p>
            <p className="text-xs text-sidebar-muted">PY-RT-002</p>
          </div>
        </div>

        {/* Enlaces de navegación */}
        <nav
          aria-label="Secciones del sistema"
          className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4"
        >
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setMobileMenuOpen(false)}
                className={navLinkClasses}
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-1.5 left-0 w-[2px] bg-sidebar-accent"
                      />
                    )}
                    <Icon
                      aria-hidden="true"
                      strokeWidth={1.5}
                      className={[
                        "h-[17px] w-[17px] shrink-0 transition-colors",
                        isActive
                          ? "text-white"
                          : "text-sidebar-muted group-hover:text-sidebar-ink",
                      ].join(" ")}
                    />
                    <span className="truncate">{item.label}</span>
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>

        {/* Aviso institucional al pie */}
        <div className="border-t border-sidebar-border p-4">
          <div className="rounded-control border border-sidebar-border bg-sidebar-surface p-3 text-xs leading-relaxed text-sidebar-muted">
            Estimaciones de apoyo para RR. HH. Las decisiones finales siempre corresponden al
            equipo humano.
          </div>
        </div>
      </aside>

      {/* Columna principal: barra superior blanca plana + contenido */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b border-line bg-surface">
          <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                aria-expanded={mobileMenuOpen}
                aria-controls="sidebar-navigation"
                aria-label={
                  mobileMenuOpen
                    ? "Cerrar menú de navegación"
                    : "Abrir menú de navegación"
                }
                className="inline-flex items-center justify-center rounded-control border border-line bg-surface p-2 text-ink transition-colors hover:bg-canvas lg:hidden"
              >
                {mobileMenuOpen ? (
                  <X aria-hidden="true" strokeWidth={1.5} className="h-[18px] w-[18px]" />
                ) : (
                  <Menu aria-hidden="true" strokeWidth={1.5} className="h-[18px] w-[18px]" />
                )}
              </button>

              <nav aria-label="Ruta actual" className="min-w-0">
                <ol className="flex flex-wrap items-center gap-1.5 text-sm">
                  {routeMeta.breadcrumbs.map((crumb, index) => {
                    const isLast = index === routeMeta.breadcrumbs.length - 1;
                    return (
                      <Fragment key={`${crumb.label}-${index}`}>
                        {index > 0 && (
                          <li aria-hidden="true" className="text-muted/70">
                            <ChevronRight strokeWidth={1.5} className="h-3.5 w-3.5" />
                          </li>
                        )}
                        <li className="min-w-0">
                          {crumb.to && !isLast ? (
                            <Link
                              to={crumb.to}
                              className="truncate text-muted transition-colors hover:text-brand hover:underline"
                            >
                              {crumb.label}
                            </Link>
                          ) : (
                            <span
                              aria-current="page"
                              className="truncate font-semibold text-ink"
                            >
                              {crumb.label}
                            </span>
                          )}
                        </li>
                      </Fragment>
                    );
                  })}
                </ol>
              </nav>
            </div>

            {user && (
              <div className="flex shrink-0 items-center gap-3">
                <Link
                  to="/cuenta"
                  title="Ir a Mi cuenta"
                  className="group flex items-center gap-2.5 rounded-control px-1.5 py-1 transition-colors hover:bg-canvas"
                >
                  <span
                    aria-hidden="true"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-brand/15 bg-brand-soft text-xs font-semibold text-brand transition-colors group-hover:border-brand/30"
                  >
                    {getUserInitials(user.name)}
                  </span>
                  <div className="hidden text-left sm:block">
                    <p className="text-sm font-medium leading-tight text-ink group-hover:text-brand">
                      {user.name}
                    </p>
                    <p className="text-xs text-muted">
                      Rol: {formatRoleLabel(user.role)}
                    </p>
                  </div>
                </Link>

                <Button variant="secondary" size="sm" onClick={logout}>
                  <LogOut aria-hidden="true" strokeWidth={1.5} className="h-3.5 w-3.5 text-muted" />
                  Cerrar sesión
                </Button>
              </div>
            )}
          </div>
        </header>

        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="mx-auto max-w-6xl space-y-6">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
