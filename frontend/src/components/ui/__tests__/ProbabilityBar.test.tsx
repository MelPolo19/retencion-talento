import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProbabilityBar } from "../ProbabilityBar";

describe("ProbabilityBar", () => {
  it("muestra el porcentaje formateado y la marca de umbral cuando se proporciona", () => {
    const { container } = render(
      <ProbabilityBar probability={0.412} isHighRisk={true} threshold={0.19} />,
    );

    expect(screen.getByText("41.2 %")).toBeInTheDocument();
    const thresholdTick = container.querySelector('[style*="left: 19%"]');
    expect(thresholdTick).not.toBeNull();
  });
});
