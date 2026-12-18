import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EmptyState } from "../EmptyState";

describe("EmptyState", () => {
  it("muestra título, descripción y acción opcional", () => {
    render(
      <EmptyState
        title="Sin registros disponibles"
        description="Carga un archivo CSV para comenzar."
        action={<button type="button">Subir archivo</button>}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Sin registros disponibles" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Carga un archivo CSV para comenzar."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Subir archivo" })).toBeInTheDocument();
  });
});
