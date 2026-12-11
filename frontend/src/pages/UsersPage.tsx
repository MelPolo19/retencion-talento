import { Link } from "react-router-dom";

export function UsersPage() {
  return (
    <section aria-labelledby="users-heading" className="space-y-4">
      <div>
        <h2 id="users-heading" className="text-2xl font-semibold text-ink">
          Gestión de usuarios
        </h2>
        <p className="mt-1 text-sm text-muted">
          Administración de cuentas y roles de acceso al sistema.
        </p>
      </div>

      <div className="rounded-card border border-line bg-surface p-8 text-center shadow-sm">
        <span className="inline-block rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
          Próximamente
        </span>
        <h3 className="mt-3 text-lg font-semibold text-ink">
          Módulo de usuarios en construcción
        </h3>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted">
          Aquí los administradores podrán listar cuentas, registrar nuevos usuarios y actualizar
          roles o estados de acceso.
        </p>
        <div className="mt-5">
          <Link
            to="/datasets"
            className="inline-flex items-center rounded-lg border border-brand bg-surface px-4 py-2 text-sm font-semibold text-brand transition-colors hover:bg-brand-soft"
          >
            Ir a cargas CSV
          </Link>
        </div>
      </div>
    </section>
  );
}
