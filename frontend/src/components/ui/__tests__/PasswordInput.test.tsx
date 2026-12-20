import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { PasswordInput } from "../PasswordInput";

describe("PasswordInput", () => {
  it("alterna entre contraseña oculta y visible y vuelve a ocultar cuando cambia resetVisibilityTrigger", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <div>
        <label htmlFor="pw-field">Clave</label>
        <PasswordInput id="pw-field" resetVisibilityTrigger={0} />
      </div>,
    );

    const input = screen.getByLabelText("Clave");
    const toggle = screen.getByRole("button", { name: "Mostrar contraseña" });

    expect(input).toHaveAttribute("type", "password");
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    await user.click(toggle);
    expect(input).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: "Ocultar contraseña" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    rerender(
      <div>
        <label htmlFor="pw-field">Clave</label>
        <PasswordInput id="pw-field" resetVisibilityTrigger={1} />
      </div>,
    );

    expect(input).toHaveAttribute("type", "password");
    expect(screen.getByRole("button", { name: "Mostrar contraseña" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
});
