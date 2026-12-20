import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button, Card } from "./ui";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/**
 * Límite global de errores de renderizado para evitar pantallas en blanco
 * sin exponer detalles técnicos internos al usuario.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Evita imprimir estados o datos potencialmente sensibles en consola.
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleGoHome = () => {
    window.location.assign("/");
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
        <Card
          as="section"
          padding="lg"
          role="alert"
          aria-labelledby="error-boundary-heading"
          className="w-full max-w-md text-center"
        >
          <div
            aria-hidden="true"
            className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-risk-high/25 bg-risk-high-soft text-risk-high"
          >
            <AlertTriangle strokeWidth={1.5} className="h-5 w-5" />
          </div>
          <h1
            id="error-boundary-heading"
            className="mt-4 font-serif text-xl font-semibold text-ink"
          >
            Ocurrió un problema inesperado
          </h1>
          <p className="mt-2 text-sm text-muted">
            No pudimos mostrar esta vista correctamente. Recarga la página o vuelve al
            panel principal para continuar.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <Button variant="primary" size="md" onClick={this.handleReload}>
              <RefreshCw aria-hidden="true" strokeWidth={1.5} className="h-4 w-4" />
              Recargar página
            </Button>
            <Button variant="secondary" size="md" onClick={this.handleGoHome}>
              Ir al inicio
            </Button>
          </div>
        </Card>
      </div>
    );
  }
}
