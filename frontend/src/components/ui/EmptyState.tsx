import type { ReactNode } from "react";

/** Contenedor para vistas sin datos, con icono y acción principal opcionales. */
export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  className = "",
}: EmptyStateProps) {
  return (
    <div
      className={[
        "rounded-card border border-dashed border-line bg-gradient-to-b from-surface to-canvas/60 px-6 py-12 text-center shadow-card",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {icon && (
        <div
          aria-hidden="true"
          className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-brand/15 bg-brand-soft text-brand shadow-button dark:border-brand-400/25 dark:text-brand-300"
        >
          {icon}
        </div>
      )}
      <h3 className="text-section-title text-ink">{title}</h3>
      {description && (
        <p className="mx-auto mt-1.5 max-w-lg text-sm text-muted">{description}</p>
      )}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}
