import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { PageHeader } from "../PageHeader";

describe("PageHeader", () => {
  it("renderiza título, descripción, enlace de regreso y zona de acciones", () => {
    render(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <PageHeader
          title="Cargas CSV"
          description="Sube archivos para evaluar el riesgo."
          backTo="/"
          backLabel="Volver al inicio"
          actions={<button type="button">Actualizar</button>}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { name: "Cargas CSV" })).toBeInTheDocument();
    expect(
      screen.getByText("Sube archivos para evaluar el riesgo."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Volver al inicio" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(screen.getByRole("button", { name: "Actualizar" })).toBeInTheDocument();
  });
});
