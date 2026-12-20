import type { HTMLAttributes, ReactNode } from "react";

export type CardElement = "div" | "section" | "article" | "aside";
export type CardPadding = "none" | "sm" | "md" | "lg";

export interface CardProps extends HTMLAttributes<HTMLElement> {
  /** Elemento HTML semántico raíz: div, section, article o aside. */
  as?: CardElement;
  /** Espaciado interno: none (0), sm (16px), md (20-24px) o lg (24-32px). */
  padding?: CardPadding;
  children: ReactNode;
}

const PADDING_CLASSES: Record<CardPadding, string> = {
  none: "",
  sm: "p-4",
  md: "p-5 sm:p-6",
  lg: "p-6 sm:p-8",
};

/** Tarjeta elevada con borde fino y sombra suave. */
export function Card({
  as = "div",
  padding = "md",
  className = "",
  children,
  ...rest
}: CardProps) {
  const Component = as;
  const classes = [
    "rounded-card border border-line/90 bg-surface shadow-card transition-shadow duration-200",
    PADDING_CLASSES[padding],
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <Component className={classes} {...rest}>
      {children}
    </Component>
  );
}
