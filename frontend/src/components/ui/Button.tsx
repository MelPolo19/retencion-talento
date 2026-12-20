import { forwardRef, type ButtonHTMLAttributes } from "react";
import { Spinner } from "./Spinner";

/**
 * Variantes de botón:
 * - primary: acción principal sólida en azul marino.
 * - outline: acción secundaria destacada con borde y texto en azul marino de marca.
 * - secondary: acción secundaria plana con borde neutro fino.
 * - ghost: acción discreta sin borde ni fondo inicial.
 * - link: acción textual clicable en azul marino de marca (ideal para tablas).
 * - danger: acción destructiva o de confirmación crítica en rojo ladrillo.
 */
export type ButtonVariant =
  | "primary"
  | "outline"
  | "secondary"
  | "ghost"
  | "link"
  | "danger";

/** Tamaños disponibles: sm (compacto) y md (estándar). */
export type ButtonSize = "sm" | "md";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "border border-brand-800/20 bg-gradient-to-b from-brand-600 to-brand-700 text-brand-ink shadow-button hover:from-brand-600 hover:to-brand-800 active:scale-[0.99] dark:border-brand-400/30 dark:from-brand-500 dark:to-brand-600 dark:hover:from-brand-400 dark:hover:to-brand-600",
  outline:
    "border border-brand/35 bg-surface text-brand shadow-button hover:border-brand/60 hover:bg-brand-soft/75 active:scale-[0.99] dark:border-brand-400/40 dark:text-brand-300 dark:hover:border-brand-300/60 dark:hover:bg-brand-soft",
  secondary:
    "border border-line bg-surface text-ink shadow-button hover:border-brand/35 hover:bg-canvas active:scale-[0.99] dark:hover:border-brand-400/40",
  ghost:
    "border border-transparent bg-transparent text-ink hover:bg-canvas",
  link:
    "border border-transparent bg-transparent text-brand underline-offset-4 hover:bg-brand-soft/75 hover:text-brand-hover hover:underline dark:text-brand-300 dark:hover:text-brand-200",
  danger:
    "border border-transparent bg-gradient-to-b from-risk-high to-[#991b1b] text-white shadow-button hover:from-[#a31f15] hover:to-[#7f1d1d] active:scale-[0.99] dark:from-[#dc2626] dark:to-[#b91c1c]",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "gap-1.5 px-3 py-1.5 text-xs",
  md: "gap-2 px-4 py-2 text-sm",
};

/** Genera las clases de botón para reutilizar el mismo estilo en enlaces (Link). */
export function buttonClasses({
  variant = "primary",
  size = "md",
  className = "",
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}): string {
  return [
    "inline-flex items-center justify-center rounded-control font-medium transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-55",
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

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

  const classes = buttonClasses({ variant, size, className });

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
