import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Button } from "../Button";

describe("Button", () => {
  it("ejecuta onClick en estado habilitado y respeta disabled y loading", async () => {
    const user = userEvent.setup();
    const handleClick = vi.fn();

    const { rerender } = render(
      <Button variant="primary" size="md" onClick={handleClick}>
        Guardar cambios
      </Button>,
    );

    const button = screen.getByRole("button", { name: "Guardar cambios" });
    expect(button).toBeEnabled();
    await user.click(button);
    expect(handleClick).toHaveBeenCalledTimes(1);

    rerender(
      <Button variant="danger" size="sm" loading onClick={handleClick}>
        Guardando…
      </Button>,
    );

    const loadingButton = screen.getByRole("button", { name: "Guardando…" });
    expect(loadingButton).toBeDisabled();
    expect(loadingButton).toHaveAttribute("aria-busy", "true");
    await user.click(loadingButton);
    expect(handleClick).toHaveBeenCalledTimes(1);
  });
});
