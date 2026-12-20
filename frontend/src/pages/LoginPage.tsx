import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { Moon, Sun } from "lucide-react";
import { isApiError } from "../api";
import { useAuth } from "../auth/AuthContext";
import { Alert, Button, Card, PasswordInput } from "../components/ui";
import { useTheme } from "../theme/ThemeContext";

interface LocationState {
  from?: { pathname?: string };
}

const SYSTEM_HIGHLIGHTS = [
  {
    number: "01",
    text: "Estima el riesgo de renuncia de cada colaborador mediante modelos de IA.",
  },
  {
    number: "02",
    text: "Explica los factores principales que influyen en cada predicción.",
  },
  {
    number: "03",
    text: "Sugiere planes de retención orientados a la gestión de RR. HH.",
  },
] as const;

export function LoginPage() {
  const { isAuthenticated, isLoading: authLoading, login } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as LocationState | null;
  const redirectTarget =
    state?.from?.pathname && state.from.pathname !== "/login" ? state.from.pathname : "/";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    document.title = "Iniciar sesión · Retención de Talento";
  }, []);

  if (!authLoading && isAuthenticated) {
    return <Navigate to={redirectTarget} replace />;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage("Ingresa tu correo electrónico y tu contraseña.");
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErrorMessage("Ingresa un correo electrónico válido.");
      return;
    }

    setSubmitting(true);
    try {
      await login({ email: trimmedEmail, password });
      navigate(redirectTarget, { replace: true });
    } catch (error) {
      if (isApiError(error)) {
        setErrorMessage(error.detail);
      } else {
        setErrorMessage("No se pudo iniciar sesión. Inténtalo nuevamente.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-canvas bg-[radial-gradient(ellipse_at_top_right,_rgba(25,60,110,0.06),_transparent_60%)] lg:grid-cols-12">
      {/* Panel izquierdo institucional en azul marino con profundidad sutil (pantallas anchas) */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-[#081326] via-[#0f2342] to-[#173664] p-10 text-sidebar-ink lg:col-span-5 lg:flex xl:col-span-6 xl:p-14">
        {/* Resplandores radiales sutiles */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-brand-400/20 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-28 -left-20 h-80 w-80 rounded-full bg-sky-400/10 blur-3xl"
        />

        {/* Patrón geométrico sutil en líneas finas */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.045]"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <pattern
              id="login-grid-pattern"
              width="48"
              height="48"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M 48 0 L 0 0 0 48"
                fill="none"
                stroke="#ffffff"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#login-grid-pattern)" />
        </svg>

        <div className="relative z-10 flex items-center gap-3">
          <div
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-white/10 shadow-sm backdrop-blur-sm"
          >
            <span className="font-serif text-[16px] font-semibold tracking-[0.04em] text-white">
              RT
            </span>
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wide text-white/95">
              PY-RT-002 · Analítica de Talento
            </p>
            <p className="text-[11px] text-sidebar-muted">
              Plataforma ejecutiva para RR. HH.
            </p>
          </div>
        </div>

        <div className="relative z-10 my-auto max-w-lg py-10">
          <span className="inline-flex items-center rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-[11px] font-medium tracking-wide text-sidebar-accent backdrop-blur-sm">
            Deep Learning · SHAP · IA Generativa
          </span>

          <h1 className="mt-5 font-serif text-3xl font-semibold leading-tight tracking-[-0.015em] text-white xl:text-[2.45rem]">
            Sistema de Retención Prescriptiva de Talento
          </h1>

          <p className="mt-3 text-sm leading-relaxed text-sidebar-muted">
            Del diagnóstico predictivo a la acción concreta en un flujo claro, explicable y
            auditado para equipos de Gestión Humana.
          </p>

          <ol className="mt-8 space-y-3">
            {SYSTEM_HIGHLIGHTS.map((item) => (
              <li
                key={item.number}
                className="flex items-start gap-4 rounded-xl border border-white/[0.08] bg-white/[0.04] px-4 py-3.5 backdrop-blur-sm transition-colors hover:bg-white/[0.07]"
              >
                <span
                  aria-hidden="true"
                  className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-400/20 font-sans text-[11px] font-semibold tabular-nums text-sidebar-accent ring-1 ring-white/15"
                >
                  {item.number}
                </span>
                <span className="text-sm leading-relaxed text-sidebar-ink/95">
                  {item.text}
                </span>
              </li>
            ))}
          </ol>
        </div>

        <p className="relative z-10 text-xs text-sidebar-muted/90">
          Plataforma de apoyo analítico para la gestión del talento humano.
        </p>
      </aside>

      {/* Panel derecho con la tarjeta elevada del formulario */}
      <main className="relative flex flex-1 items-center justify-center px-4 py-10 sm:px-6 lg:col-span-7 lg:px-10 xl:col-span-6">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={isDark ? "Cambiar a modo claro" : "Cambiar a modo oscuro"}
          title={isDark ? "Cambiar a modo claro" : "Cambiar a modo oscuro"}
          className="absolute right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-control border border-line bg-surface text-muted shadow-button transition-all duration-150 hover:border-brand/35 hover:bg-canvas hover:text-ink dark:hover:border-brand-400/40 sm:right-6 sm:top-6"
        >
          {isDark ? (
            <Sun aria-hidden="true" strokeWidth={1.75} className="h-4 w-4 text-amber-400" />
          ) : (
            <Moon aria-hidden="true" strokeWidth={1.75} className="h-4 w-4" />
          )}
        </button>

        <Card
          as="section"
          padding="lg"
          aria-labelledby="login-heading"
          className="animate-surface-in w-full max-w-md border-line/80 shadow-card-hover"
        >
          <div
            aria-hidden="true"
            className="mb-5 flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-brand-600 to-brand-800 shadow-button lg:hidden"
          >
            <span className="font-serif text-[16px] font-semibold tracking-[0.04em] text-white">
              RT
            </span>
          </div>

          <h2 id="login-heading" className="font-serif text-page-title text-ink">
            Iniciar sesión
          </h2>
          <p className="mt-1.5 text-sm text-muted">
            Accede con tu cuenta institucional para cargar archivos de colaboradores y
            estimar el riesgo de renuncia.
          </p>

          {errorMessage && (
            <Alert variant="error" className="mt-5">
              {errorMessage}
            </Alert>
          )}

          <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
            <div>
              <label htmlFor="login-email" className="block text-label text-ink">
                Correo electrónico
              </label>
              <input
                id="login-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                disabled={submitting}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="usuario@empresa.com"
                className="mt-1.5 block w-full rounded-control border border-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-muted/70 shadow-button transition-colors hover:border-brand/40 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-label text-ink">
                Contraseña
              </label>
              <PasswordInput
                id="login-password"
                name="password"
                autoComplete="current-password"
                required
                disabled={submitting}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Ingresa tu contraseña"
                wrapperClassName="mt-1.5"
                className="block w-full rounded-control border border-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-muted/70 shadow-button transition-colors hover:border-brand/40 focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas"
              />
            </div>

            <Button
              type="submit"
              variant="primary"
              size="md"
              loading={submitting}
              className="mt-2 w-full py-2.5"
            >
              {submitting ? "Iniciando sesión…" : "Ingresar"}
            </Button>
          </form>

          <div className="mt-6 space-y-2 border-t border-line/80 pt-4 text-xs text-muted">
            <p>Tu sesión se mantiene solo mientras esta pestaña permanezca abierta.</p>
            <p>
              Las estimaciones son de apoyo para el análisis y la decisión final siempre
              corresponde a RR. HH.
            </p>
          </div>
        </Card>
      </main>
    </div>
  );
}
