import { useEffect, useRef, useState } from "react";

export interface AnimatedNumberProps {
  value: number;
  durationMs?: number;
  format?: (val: number) => string;
}

function shouldSkipAnimation(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Anima suavemente cambios de valor numérico (ease-out cúbico) respetando
 * prefers-reduced-motion y sin causar demoras en entornos de prueba sin matchMedia.
 */
export function AnimatedNumber({
  value,
  durationMs = 380,
  format = (v) => String(Math.round(v)),
}: AnimatedNumberProps) {
  const [displayValue, setDisplayValue] = useState(value);
  const currentRef = useRef(value);
  const mountedRef = useRef(false);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      currentRef.current = value;
      setDisplayValue(value);
      return;
    }

    if (
      !Number.isFinite(value) ||
      !Number.isFinite(currentRef.current) ||
      currentRef.current === value ||
      shouldSkipAnimation()
    ) {
      currentRef.current = value;
      setDisplayValue(value);
      return;
    }

    const from = currentRef.current;
    const to = value;
    const startTime = performance.now();
    let rafId = 0;

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = from + (to - from) * eased;
      currentRef.current = next;
      setDisplayValue(next);

      if (progress < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        currentRef.current = to;
        setDisplayValue(to);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [value, durationMs]);

  return <>{format(displayValue)}</>;
}
