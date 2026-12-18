/** Tamaños del indicador de carga: sm (16px), md (20px) y lg (28px). */
export type SpinnerSize = "sm" | "md" | "lg";

export interface SpinnerProps {
  size?: SpinnerSize;
  /** Si se define, expone role="status" accesible; si se omite, es decorativo. */
  label?: string;
  className?: string;
}

const SIZE_CLASSES: Record<SpinnerSize, string> = {
  sm: "h-4 w-4 border-2",
  md: "h-5 w-5 border-2",
  lg: "h-7 w-7 border-[3px]",
};

export function Spinner({ size = "md", label, className = "" }: SpinnerProps) {
  const circleClass = [
    "inline-block shrink-0 animate-spin motion-reduce:animate-none rounded-full border-current border-t-transparent",
    SIZE_CLASSES[size],
    className,
  ]
    .filter(Boolean)
    .join(" ");

  if (label) {
    return (
      <span role="status" aria-live="polite" className="inline-flex items-center">
        <span aria-hidden="true" className={circleClass} />
        <span className="sr-only">{label}</span>
      </span>
    );
  }

  return <span aria-hidden="true" className={circleClass} />;
}
