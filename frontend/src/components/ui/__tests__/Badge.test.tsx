import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Badge } from "../Badge";

describe("Badge", () => {
  it("renderiza las variantes de nivel con texto visible", () => {
    render(
      <div>
        <Badge variant="alto">Riesgo elevado</Badge>
        <Badge variant="medio">Pendiente</Badge>
        <Badge variant="bajo">Riesgo bajo</Badge>
        <Badge variant="neutro">Sin calcular</Badge>
      </div>,
    );

    expect(screen.getByText("Riesgo elevado")).toBeInTheDocument();
    expect(screen.getByText("Pendiente")).toBeInTheDocument();
    expect(screen.getByText("Riesgo bajo")).toBeInTheDocument();
    expect(screen.getByText("Sin calcular")).toBeInTheDocument();
  });
});
