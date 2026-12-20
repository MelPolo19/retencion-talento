import type { HTMLAttributes, ReactNode } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from "lucide-react";

/**
 * Variantes de alerta y rol ARIA asignado por defecto:
 * - error: fallo o validación bloqueante (role="alert").
 * - success: confirmación de operación exitosa (role="status").
 * - warning: aviso o estado pendiente (role="status").
 * - info: nota informativa institucional (role="status").
 */
export type AlertVariant = "error" | "success" | "warning" | "info";

export interface AlertProps extends HTMLAttributes<HTMLDivElement> {
  variant?: AlertVariant;
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
}

const VARIANT_STYLES: Record<
  AlertVariant,
  {
    container: string;
    icon: typeof Info;
    defaultRole: "alert" | "status";
  }
> = {
  error: {
    container: "border-risk-high/30 bg-risk-high-soft text-risk-high",
    icon: AlertCircle,
    defaultRole: "alert",
  },
  success: {
    container: "border-risk-low/30 bg-risk-low-soft text-risk-low",
    icon: CheckCircle2,
    defaultRole: "status",
  },
  warning: {
    container: "border-risk-mid/30 bg-risk-mid-soft text-risk-mid",
    icon: AlertTriangle,
    defaultRole: "status",
  },
  info: {
    container: "border-brand/20 bg-brand-soft text-brand dark:border-brand-400/25 dark:text-brand-300",
    icon: Info,
    defaultRole: "status",
  },
};

export function Alert({
  variant = "info",
  title,
  actions,
  role,
  className = "",
  children,
  ...rest
}: AlertProps) {
  const config = VARIANT_STYLES[variant];
  const Icon = config.icon;
  const resolvedRole = role ?? config.defaultRole;

  const classes = [
    "flex flex-wrap items-start justify-between gap-3 rounded-card border px-4 py-3.5 text-sm shadow-card",
    config.container,
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      role={resolvedRole}
      aria-live={resolvedRole === "status" ? "polite" : undefined}
      className={classes}
      {...rest}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span
          aria-hidden="true"
          className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface/80 ring-1 ring-current/15"
        >
          <Icon strokeWidth={1.75} className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          {title && <p className="font-semibold">{title}</p>}
          <div className={title ? "mt-0.5 text-ink" : "font-medium"}>{children}</div>
        </div>
      </div>
      {actions && <div className="shrink-0">{actions}</div>}
    </div>
  );
}
