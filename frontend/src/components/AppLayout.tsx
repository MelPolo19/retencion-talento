import { Fragment, useEffect, useMemo, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import {
  ChevronRight,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  UserCog,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { useTheme } from "../theme/ThemeContext";
import { formatRoleLabel } from "../utils/format";
import { Button } from "./ui";

const APP_TITLE_SUFFIX = "Retención de Talento";
const SIDEBAR_COLLAPSED_STORAGE_KEY = "retencion_talento_sidebar_collapsed";

function readInitialSidebarCollapsed(): boolean {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "1";
    }
  } catch {
    // Sin acceso a localStorage
  }
  return false;
}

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
  { to: "/historial", label: "Historial", icon: History },
  { to: "/usuarios", label: "Usuarios", icon: Users, adminOnly: true },
  { to: "/parametros", label: "Parámetros", icon: SlidersHorizontal, adminOnly: true },
  { to: "/auditoria", label: "Auditoría", icon: ShieldCheck, adminOnly: true },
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

  if (pathname === "/historial" || pathname === "/historial/") {
    return {
      title: `Historial · ${APP_TITLE_SUFFIX}`,
      breadcrumbs: [{ label: "Historial" }],
    };
  }

  if (pathname === "/usuarios" || pathname === "/usuarios/") {
    return {
      title: `Usuarios · ${APP_TITLE_SUFFIX}`,
      breadcrumbs: [{ label: "Usuarios" }],
    };
  }

  if (pathname === "/auditoria" || pathname === "/auditoria/") {
    return {
      title: `Auditoría · ${APP_TITLE_SUFFIX}`,
      breadcrumbs: [{ label: "Auditoría" }],
    };
  }

  if (pathname === "/parametros" || pathname === "/parametros/") {
    return {
      title: `Parámetros · ${APP_TITLE_SUFFIX}`,
      breadcrumbs: [{ label: "Parámetros" }],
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
  const { isDark, toggleTheme } = useTheme();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    readInitialSidebarCollapsed,
  );

  function handleToggleSidebar() {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        if (typeof window !== "undefined" && window.localStorage) {
          window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, next ? "1" : "0");
        }
      } catch {
        // Ignorar si localStorage no está disponible
      }
      return next;
    });
  }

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
      "group relative flex items-center rounded-control py-2.5 text-sm font-medium transition-all duration-150",
      sidebarCollapsed ? "lg:justify-center lg:px-2.5 gap-3 px-3.5" : "gap-3 px-3.5",
      isActive
        ? "bg-white/[0.11] text-white shadow-sm ring-1 ring-white/[0.14]"
        : "text-sidebar-muted hover:bg-white/[0.06] hover:text-sidebar-ink",
    ].join(" ");
  }

  return (
    <div className="flex min-h-screen bg-canvas bg-[radial-gradient(ellipse_at_top,_rgba(25,60,110,0.05),_transparent_55%)] text-ink transition-colors duration-200 dark:bg-[radial-gradient(ellipse_at_top,_rgba(59,130,246,0.10),_transparent_55%)]">
      {/* Fondo oscuro para menú móvil */}
      {mobileMenuOpen && (
        <div
          aria-hidden="true"
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-30 bg-ink/50 backdrop-blur-[2px] lg:hidden"
        />
      )}

      {/* Menú lateral ejecutivo azul marino con gradiente sutil y colapso en escritorio */}
      <aside
        id="sidebar-navigation"
        aria-label="Navegación principal"
        className={[
          "fixed inset-y-0 left-0 z-40 flex shrink-0 flex-col border-r border-sidebar-border/80 bg-gradient-to-b from-[#0a162b] via-[#0f213d] to-[#13294b] text-sidebar-ink transition-[width,transform] duration-200 ease-out lg:sticky lg:top-0 lg:z-auto lg:h-screen lg:translate-x-0",
          sidebarCollapsed ? "w-64 lg:w-[76px]" : "w-64",
          mobileMenuOpen ? "translate-x-0" : "-translate-x-full",
        ].join(" ")}
      >
        {/* Monograma tipográfico y marca */}
        <div
          className={[
            "flex items-center border-b border-white/[0.08] py-5",
            sidebarCollapsed
              ? "justify-between px-5 lg:justify-center lg:px-3"
              : "justify-between gap-2 px-5",
          ].join(" ")}
        >
          <div className="flex min-w-0 items-center gap-3">
            <div
              aria-hidden="true"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-gradient-to-br from-brand-500/35 to-sidebar-surface shadow-sm"
            >
              <span className="font-serif text-[16px] font-semibold tracking-[0.04em] text-white">
                RT
              </span>
            </div>
            <div className={sidebarCollapsed ? "min-w-0 lg:hidden" : "min-w-0"}>
              <p className="truncate text-sm font-semibold tracking-[-0.01em] text-white">
                Retención de Talento
              </p>
              <p className="text-[11px] font-medium tracking-wide text-sidebar-muted/90">
                PY-RT-002 · RR. HH.
              </p>
            </div>
          </div>

          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={handleToggleSidebar}
              aria-label="Contraer menú lateral"
              title="Contraer menú lateral"
              className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sidebar-muted transition-colors hover:bg-white/[0.08] hover:text-white lg:inline-flex"
            >
              <PanelLeftClose aria-hidden="true" strokeWidth={1.75} className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Enlaces de navegación */}
        <nav
          aria-label="Secciones del sistema"
          className="flex-1 space-y-1 overflow-y-auto px-3 py-5"
        >
          {sidebarCollapsed && (
            <div className="mb-3 hidden justify-center lg:flex">
              <button
                type="button"
                onClick={handleToggleSidebar}
                aria-label="Expandir menú lateral"
                title="Expandir menú lateral"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-sidebar-muted transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                <PanelLeftOpen aria-hidden="true" strokeWidth={1.75} className="h-4 w-4" />
              </button>
            </div>
          )}

          <p
            className={[
              "mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.12em] text-sidebar-muted/65",
              sidebarCollapsed ? "lg:hidden" : "",
            ].join(" ")}
          >
            Navegación
          </p>
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                title={sidebarCollapsed ? item.label : undefined}
                onClick={() => setMobileMenuOpen(false)}
                className={navLinkClasses}
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-sidebar-accent"
                      />
                    )}
                    <Icon
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className={[
                        "h-[17px] w-[17px] shrink-0 transition-colors",
                        isActive
                          ? "text-sidebar-accent"
                          : "text-sidebar-muted group-hover:text-sidebar-ink",
                      ].join(" ")}
                    />
                    <span
                      className={
                        sidebarCollapsed ? "truncate lg:sr-only" : "truncate"
                      }
                    >
                      {item.label}
                    </span>
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>

        {/* Aviso institucional al pie */}
        <div
          className={[
            "border-t border-white/[0.08] p-4",
            sidebarCollapsed ? "lg:hidden" : "",
          ].join(" ")}
        >
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.04] p-3.5 text-xs leading-relaxed text-sidebar-muted">
            Estimaciones de apoyo para RR. HH. Las decisiones finales siempre corresponden al
            equipo humano.
          </div>
        </div>
      </aside>

      {/* Columna principal: barra superior translúcida + contenido */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b border-line/80 bg-surface/85 shadow-topbar backdrop-blur-md">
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
                              className="truncate text-muted transition-colors hover:text-brand hover:underline dark:hover:text-brand-300"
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

            <div className="flex shrink-0 items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={isDark ? "Cambiar a modo claro" : "Cambiar a modo oscuro"}
                title={isDark ? "Cambiar a modo claro" : "Cambiar a modo oscuro"}
                className="inline-flex h-9 w-9 items-center justify-center rounded-control border border-line bg-surface text-muted shadow-button transition-all duration-150 hover:border-brand/35 hover:bg-canvas hover:text-ink dark:hover:border-brand-400/40"
              >
                {isDark ? (
                  <Sun
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className="h-4 w-4 text-amber-400 transition-transform duration-200 hover:rotate-12"
                  />
                ) : (
                  <Moon
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className="h-4 w-4 transition-transform duration-200 hover:-rotate-12"
                  />
                )}
              </button>

              {user && (
                <>
                  <Link
                    to="/cuenta"
                    title="Ir a Mi cuenta"
                    className="group flex items-center gap-2.5 rounded-full border border-transparent py-1 pl-1 pr-3 transition-all hover:border-line hover:bg-canvas"
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-600 to-brand-800 text-xs font-semibold text-white shadow-button ring-2 ring-brand-100 dark:from-brand-500 dark:to-brand-700"
                    >
                      {getUserInitials(user.name)}
                    </span>
                    <div className="hidden text-left sm:block">
                      <p className="text-sm font-medium leading-tight text-ink group-hover:text-brand dark:group-hover:text-brand-300">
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
                </>
              )}
            </div>
          </div>
        </header>

        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div
            key={location.pathname}
            className="animate-surface-in mx-auto max-w-6xl space-y-6"
          >
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
