import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Card } from "../Card";

describe("Card", () => {
  it("renderiza su contenido y respeta el elemento semántico y atributos ARIA", () => {
    render(
      <Card as="section" aria-labelledby="card-title">
        <h2 id="card-title">Resumen general</h2>
        <p>Contenido principal</p>
      </Card>,
    );

    const region = screen.getByRole("region", { name: "Resumen general" });
    expect(region).toBeInTheDocument();
    expect(screen.getByText("Contenido principal")).toBeInTheDocument();
  });
});
