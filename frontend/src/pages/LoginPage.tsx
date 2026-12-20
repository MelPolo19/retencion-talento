import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { isApiError } from "../api";
import { useAuth } from "../auth/AuthContext";
import { Alert, Button, Card, PasswordInput } from "../components/ui";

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
    <div className="grid min-h-screen bg-canvas lg:grid-cols-12">
      {/* Panel izquierdo institucional en azul marino sólido (solo pantallas anchas) */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-sidebar p-10 text-sidebar-ink lg:col-span-5 lg:flex xl:col-span-6 xl:p-14">
        {/* Patrón geométrico sutil en líneas finas (opacidad 6%) */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.06]"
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
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control border border-white/25 bg-sidebar-surface"
          >
            <span className="font-serif text-[15px] font-semibold tracking-[0.03em] text-white">
              RT
            </span>
          </div>
          <p className="text-xs font-medium text-sidebar-muted">
            PY-RT-002 · Gestión de RR. HH.
          </p>
        </div>

        <div className="relative z-10 my-auto max-w-lg py-10">
          <h1 className="font-serif text-3xl font-semibold leading-tight tracking-[-0.01em] text-white xl:text-[2.25rem]">
            Sistema de Retención Prescriptiva de Talento
          </h1>

          <ol className="mt-10 divide-y divide-sidebar-border border-y border-sidebar-border">
            {SYSTEM_HIGHLIGHTS.map((item) => (
              <li key={item.number} className="flex items-baseline gap-5 py-4">
                <span
                  aria-hidden="true"
                  className="shrink-0 font-sans text-xs font-medium tabular-nums text-sidebar-accent"
                >
                  {item.number}
                </span>
                <span className="text-sm leading-relaxed text-sidebar-ink/90">
                  {item.text}
                </span>
              </li>
            ))}
          </ol>
        </div>

        <p className="relative z-10 text-xs text-sidebar-muted">
          Plataforma de apoyo analítico para la gestión del talento humano.
        </p>
      </aside>

      {/* Panel derecho con la tarjeta del formulario (en móvil, solo el formulario) */}
      <main className="flex flex-1 items-center justify-center bg-canvas px-4 py-10 sm:px-6 lg:col-span-7 lg:px-10 xl:col-span-6">
        <Card
          as="section"
          padding="lg"
          aria-labelledby="login-heading"
          className="w-full max-w-md"
        >
          <div
            aria-hidden="true"
            className="mb-5 flex h-9 w-9 items-center justify-center rounded-control border border-brand/25 bg-brand-soft lg:hidden"
          >
            <span className="font-serif text-[15px] font-semibold tracking-[0.03em] text-brand">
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
                className="mt-1.5 block w-full rounded-control border border-line bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-muted/70 transition-colors focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas"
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
                className="block w-full rounded-control border border-line bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-muted/70 transition-colors focus:border-brand disabled:cursor-not-allowed disabled:bg-canvas"
              />
            </div>

            <Button
              type="submit"
              variant="primary"
              size="md"
              loading={submitting}
              className="mt-2 w-full"
            >
              {submitting ? "Iniciando sesión…" : "Ingresar"}
            </Button>
          </form>

          <div className="mt-6 space-y-2 border-t border-line pt-4 text-xs text-muted">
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
