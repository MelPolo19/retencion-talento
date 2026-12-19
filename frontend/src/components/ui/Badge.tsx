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

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  alto: "border-risk-high/25 bg-risk-high-soft text-risk-high",
  medio: "border-risk-mid/25 bg-risk-mid-soft text-risk-mid",
  bajo: "border-risk-low/25 bg-risk-low-soft text-risk-low",
  neutro: "border-line bg-canvas text-muted",
  marca: "border-brand/25 bg-brand-soft text-brand",
};

export function Badge({
  variant = "neutro",
  className = "",
  children,
  ...rest
}: BadgeProps) {
  const classes = [
    "inline-flex items-center gap-1 whitespace-nowrap rounded-badge border px-2 py-0.5 text-xs font-medium leading-5",
    VARIANT_CLASSES[variant],
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={classes} {...rest}>
      {children}
    </span>
  );
}
