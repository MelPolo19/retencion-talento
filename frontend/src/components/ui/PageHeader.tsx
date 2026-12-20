import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";

/** Encabezado estándar de página con título en serif, descripción y acciones opcionales. */
export interface PageHeaderProps {
  title: string;
  description?: string;
  backTo?: string;
  backLabel?: string;
  backState?: unknown;
  badge?: ReactNode;
  actions?: ReactNode;
  headingId?: string;
  /** Nivel semántico del título: h1 o h2 (por defecto h2 dentro de AppLayout). */
  headingLevel?: "h1" | "h2";
  className?: string;
}

export function PageHeader({
  title,
  description,
  backTo,
  backLabel = "Volver",
  backState,
  badge,
  actions,
  headingId,
  headingLevel = "h2",
  className = "",
}: PageHeaderProps) {
  const Heading = headingLevel;

  return (
    <div
      className={[
        "flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="min-w-0">
        {backTo && (
          <Link
            to={backTo}
            state={backState}
            className="mb-2.5 inline-flex items-center gap-1.5 rounded-full border border-line/80 bg-surface px-3 py-1 text-xs font-medium text-muted shadow-button transition-all hover:border-brand/35 hover:text-brand dark:hover:border-brand-400/40 dark:hover:text-brand-300"
          >
            <ArrowLeft aria-hidden="true" strokeWidth={1.75} className="h-3.5 w-3.5" />
            {backLabel}
          </Link>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Heading
            id={headingId}
            className="font-serif text-page-title text-ink sm:text-[2rem]"
          >
            {title}
          </Heading>
          {badge}
        </div>
        {description && (
          <p className="mt-1.5 max-w-3xl text-subtitle text-muted">{description}</p>
        )}
      </div>

      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}
