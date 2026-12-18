import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Alert } from "../Alert";

describe("Alert", () => {
  it("asigna role alert para errores y role status para mensajes informativos o de éxito", () => {
    const { rerender } = render(
      <Alert variant="error">No se pudo completar la operación.</Alert>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "No se pudo completar la operación.",
    );

    rerender(
      <Alert variant="success" title="Operación completada">
        Los datos fueron guardados.
      </Alert>,
    );

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Operación completada");
    expect(status).toHaveTextContent("Los datos fueron guardados.");
  });
});
