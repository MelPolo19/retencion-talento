import { forwardRef, type ButtonHTMLAttributes } from "react";
import { Spinner } from "./Spinner";

/**
 * Variantes de botón:
 * - primary: acción principal sólida en azul marino.
 * - secondary: acción secundaria plana con borde fino.
 * - ghost: acción discreta sin borde ni fondo inicial.
 * - danger: acción destructiva o de confirmación crítica en rojo ladrillo.
 */
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

/** Tamaños disponibles: sm (compacto) y md (estándar). */
export type ButtonSize = "sm" | "md";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "border border-transparent bg-brand text-brand-ink hover:bg-brand-hover",
  secondary:
    "border border-line bg-surface text-ink hover:border-brand/40 hover:bg-canvas",
  ghost:
    "border border-transparent bg-transparent text-ink hover:bg-canvas",
  danger:
    "border border-transparent bg-risk-high text-white hover:bg-[#911c14]",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "gap-1.5 px-3 py-1.5 text-xs",
  md: "gap-2 px-4 py-2 text-sm",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "primary",
    size = "md",
    loading = false,
    disabled = false,
    type = "button",
    className = "",
    children,
    ...rest
  },
  ref,
) {
  const isDisabled = disabled || loading;

  const classes = [
    "inline-flex items-center justify-center rounded-control font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-55",
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={classes}
      {...rest}
    >
      {loading && <Spinner size="sm" />}
      {children}
    </button>
  );
});
