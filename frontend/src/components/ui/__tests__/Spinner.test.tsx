import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Spinner } from "../Spinner";

describe("Spinner", () => {
  it("expone role status con etiqueta accesible cuando recibe label", () => {
    render(<Spinner size="md" label="Cargando información" />);

    expect(screen.getByRole("status")).toHaveTextContent("Cargando información");
  });

  it("se oculta a lectores de pantalla cuando es decorativo sin label", () => {
    const { container } = render(<Spinner size="sm" />);

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(container.firstChild).toHaveAttribute("aria-hidden", "true");
  });
});
