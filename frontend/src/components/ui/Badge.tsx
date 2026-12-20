import type { HTMLAttributes, ReactNode } from "react";

/**
 * Variantes semánticas de insignia:
 * - alto: riesgo elevado (rojo ladrillo).
 * - medio: advertencia o estado pendiente (ámbar oscuro).
 * - bajo: riesgo bajo o estado favorable (verde bosque).
 * - neutro: estado sin calcular o etiqueta informativa neutra.
 * - marca: etiqueta destacada en azul marino institucional (roles, factores accionables).
 */
export type BadgeVariant = "alto" | "medio" | "bajo" | "neutro" | "marca";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<BadgeVariant, { pill: string; dot: string }> = {
  alto: {
    pill: "border-risk-high/20 bg-risk-high-soft text-risk-high",
    dot: "bg-risk-high",
  },
  medio: {
    pill: "border-risk-mid/20 bg-risk-mid-soft text-risk-mid",
    dot: "bg-risk-mid",
  },
  bajo: {
    pill: "border-risk-low/20 bg-risk-low-soft text-risk-low",
    dot: "bg-risk-low",
  },
  neutro: {
    pill: "border-line bg-canvas text-muted",
    dot: "bg-muted/60",
  },
  marca: {
    pill: "border-brand/20 bg-brand-soft text-brand dark:border-brand-400/25 dark:text-brand-300",
    dot: "bg-brand-500 dark:bg-brand-300",
  },
};

export function Badge({
  variant = "neutro",
  className = "",
  children,
  ...rest
}: BadgeProps) {
  const styles = VARIANT_CLASSES[variant];
  const classes = [
    "inline-flex items-center gap-1.5 whitespace-nowrap rounded-badge border px-2.5 py-0.5 text-xs font-medium leading-5",
    styles.pill,
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={classes} {...rest}>
      <span
        aria-hidden="true"
        className={["h-1.5 w-1.5 shrink-0 rounded-full", styles.dot].join(" ")}
      />
      {children}
    </span>
  );
}
