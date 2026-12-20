import { formatPercent1 } from "../../utils/format";

export interface ProbabilityBarProps {
  probability: number;
  isHighRisk: boolean;
  threshold?: number | null;
}

/**
 * Barra compacta de probabilidad [0, 1] con marca vertical opcional del umbral
 * y porcentaje alineado con dígitos tabulares.
 */
export function ProbabilityBar({
  probability,
  isHighRisk,
  threshold = null,
}: ProbabilityBarProps) {
  const clampedPct = Math.max(0, Math.min(100, probability * 100));
  const thresholdPct =
    threshold !== null && Number.isFinite(threshold)
      ? Math.max(0, Math.min(100, threshold * 100))
      : null;

  return (
    <div className="flex items-center gap-3">
      <div
        aria-hidden="true"
        className="relative h-2 w-24 shrink-0 rounded-full bg-line/90"
      >
        <div
          className={[
            "h-full rounded-full transition-all duration-300",
            isHighRisk
              ? "bg-gradient-to-r from-[#dc2626] to-risk-high"
              : "bg-gradient-to-r from-[#10b981] to-risk-low",
          ].join(" ")}
          style={{ width: `${clampedPct}%` }}
        />
        {thresholdPct !== null && (
          <span
            className="absolute -bottom-0.5 -top-0.5 w-0.5 rounded-full bg-ink/75"
            style={{ left: `${thresholdPct}%` }}
          />
        )}
      </div>
      <span className="w-14 text-right font-semibold tabular-nums text-ink">
        {formatPercent1(probability)}
      </span>
    </div>
  );
}
