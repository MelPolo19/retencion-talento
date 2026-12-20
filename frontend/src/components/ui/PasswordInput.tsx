import {
  forwardRef,
  useEffect,
  useState,
  type InputHTMLAttributes,
} from "react";
import { Eye, EyeOff } from "lucide-react";

export interface PasswordInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  /** Clases aplicadas al contenedor relativo que envuelve input y botón. */
  wrapperClassName?: string;
  /** Incrementar este contador vuelve a ocultar la contraseña tras un envío. */
  resetVisibilityTrigger?: number;
}

/**
 * Campo de contraseña reutilizable con botón accesible para mostrar/ocultar.
 * Mantiene el input sin controlar cuando se usa con ref (nunca guarda la clave en estado).
 */
export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  function PasswordInput(
    {
      className = "",
      wrapperClassName = "",
      disabled = false,
      resetVisibilityTrigger,
      ...rest
    },
    ref,
  ) {
    const [visible, setVisible] = useState(false);

    useEffect(() => {
      if (disabled) {
        setVisible(false);
      }
    }, [disabled]);

    useEffect(() => {
      if (resetVisibilityTrigger !== undefined) {
        setVisible(false);
      }
    }, [resetVisibilityTrigger]);

    return (
      <div className={["relative", wrapperClassName].filter(Boolean).join(" ")}>
        <input
          ref={ref}
          type={visible ? "text" : "password"}
          disabled={disabled}
          className={[className, "pr-10"].filter(Boolean).join(" ")}
          {...rest}
        />
        <button
          type="button"
          disabled={disabled}
          aria-label={visible ? "Ocultar contraseña" : "Mostrar contraseña"}
          aria-pressed={visible}
          onClick={() => setVisible((prev) => !prev)}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted transition-colors hover:bg-canvas hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
        >
          {visible ? (
            <EyeOff aria-hidden="true" strokeWidth={1.5} className="h-4 w-4" />
          ) : (
            <Eye aria-hidden="true" strokeWidth={1.5} className="h-4 w-4" />
          )}
        </button>
      </div>
    );
  },
);
