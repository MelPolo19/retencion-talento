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
        "rounded-card border border-dashed border-line bg-surface px-6 py-10 text-center",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {icon && (
        <div
          aria-hidden="true"
          className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-control border border-brand/15 bg-brand-soft text-brand"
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
