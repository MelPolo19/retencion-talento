import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { formatRoleLabel } from "../utils/format";

export function HomePage() {
  const { user } = useAuth();

  return (
    <section aria-labelledby="home-heading" className="space-y-6">
      <div>
        <h2 id="home-heading" className="text-2xl font-semibold text-ink">
          Bienvenido{user ? `, ${user.name}` : ""}
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Desde aquí puedes cargar los archivos CSV de colaboradores, validar su estructura y
          ejecutar el cálculo de riesgo de renuncia. El panel visual de indicadores se
          incorporará en la siguiente entrega.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <article className="flex flex-col justify-between rounded-card border border-line bg-surface p-6 shadow-sm">
          <div>
            <span className="inline-block rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
              Disponible
            </span>
            <h3 className="mt-3 text-lg font-semibold text-ink">
              Carga de datos y cálculo de riesgo
            </h3>
            <p className="mt-2 text-sm text-muted">
              Sube un archivo CSV de empleados, revisa las advertencias o errores de validación y
              ejecuta la estimación del modelo predictivo sobre cada carga.
            </p>
          </div>

          <div className="mt-5">
            <Link
              to="/datasets"
              className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-brand-ink transition-colors hover:bg-brand-hover"
            >
              Ir a cargas CSV
              <span aria-hidden="true">→</span>
            </Link>
          </div>
        </article>

        <article className="flex flex-col justify-between rounded-card border border-line bg-surface p-6 shadow-sm">
          <div>
            <span className="inline-block rounded-full bg-risk-mid-soft px-3 py-1 text-xs font-semibold text-risk-mid">
              Próxima etapa
            </span>
            <h3 className="mt-3 text-lg font-semibold text-ink">
              Panel de riesgo y planes de retención
            </h3>
            <p className="mt-2 text-sm text-muted">
              Próximamente podrás explorar aquí los indicadores globales, los factores
              explicativos por colaborador y los planes sugeridos de retención.
            </p>
          </div>

          {user && (
            <p className="mt-5 text-xs text-muted">
              Sesión activa como <span className="font-semibold text-ink">{user.name}</span> (
              {formatRoleLabel(user.role)}).
            </p>
          )}
        </article>
      </div>
    </section>
  );
}
