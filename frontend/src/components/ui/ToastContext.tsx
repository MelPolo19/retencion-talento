import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

export type ToastVariant = "success" | "info" | "error";

export interface ToastItem {
  id: number;
  message: string;
  variant: ToastVariant;
}

export interface ToastContextValue {
  showToast: (message: string, variant?: ToastVariant) => void;
}

const DEFAULT_TOAST_DURATION_MS = 3500;
const MAX_VISIBLE_TOASTS = 3;

const ToastContext = createContext<ToastContextValue>({
  showToast: () => {},
});

const VARIANT_STYLES: Record<
  ToastVariant,
  { container: string; iconClass: string; Icon: typeof CheckCircle2 }
> = {
  success: {
    container: "border-risk-low/25 bg-surface text-ink",
    iconClass: "bg-risk-low-soft text-risk-low",
    Icon: CheckCircle2,
  },
  info: {
    container: "border-brand/25 bg-surface text-ink dark:border-brand-400/30",
    iconClass: "bg-brand-soft text-brand dark:text-brand-300",
    Icon: Info,
  },
  error: {
    container: "border-risk-high/30 bg-surface text-ink",
    iconClass: "bg-risk-high-soft text-risk-high",
    Icon: AlertCircle,
  },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextIdRef = useRef(1);
  const timersRef = useRef<Map<number, number>>(new Map());

  const dismissToast = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, variant: ToastVariant = "success") => {
      const id = nextIdRef.current++;
      setToasts((prev) => {
        const next = [...prev, { id, message, variant }];
        if (next.length > MAX_VISIBLE_TOASTS) {
          const removed = next.shift();
          if (removed) {
            const oldTimer = timersRef.current.get(removed.id);
            if (oldTimer !== undefined) {
              window.clearTimeout(oldTimer);
              timersRef.current.delete(removed.id);
            }
          }
        }
        return next;
      });

      const timer = window.setTimeout(() => {
        timersRef.current.delete(id);
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, DEFAULT_TOAST_DURATION_MS);
      timersRef.current.set(id, timer);
    },
    [],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const value = useMemo<ToastContextValue>(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-label="Notificaciones"
        className="no-print pointer-events-none fixed bottom-5 right-5 z-50 flex w-full max-w-sm flex-col gap-2.5 px-4 sm:px-0"
      >
        {toasts.map((toast) => {
          const style = VARIANT_STYLES[toast.variant];
          const Icon = style.Icon;
          return (
            <div
              key={toast.id}
              className={[
                "animate-toast-in pointer-events-auto flex items-center gap-3 rounded-xl border px-3.5 py-3 text-sm shadow-tooltip backdrop-blur-md",
                style.container,
              ].join(" ")}
            >
              <span
                aria-hidden="true"
                className={[
                  "flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                  style.iconClass,
                ].join(" ")}
              >
                <Icon strokeWidth={1.75} className="h-4 w-4" />
              </span>
              <p className="min-w-0 flex-1 text-xs font-medium leading-snug text-ink">
                {toast.message}
              </p>
              <button
                type="button"
                aria-label="Cerrar notificación"
                onClick={() => dismissToast(toast.id)}
                className="shrink-0 rounded-md p-1 text-muted transition-colors hover:bg-canvas hover:text-ink"
              >
                <X aria-hidden="true" strokeWidth={1.75} className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}
