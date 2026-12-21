import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./auth/AuthContext";
import { ProtectedRoute } from "./auth/ProtectedRoute";
import { AppLayout } from "./components/AppLayout";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Card, Spinner, ToastProvider } from "./components/ui";
import { AccountPage } from "./pages/AccountPage";
import { LoginPage } from "./pages/LoginPage";
import { ThemeProvider } from "./theme/ThemeContext";

const HomePage = lazy(() =>
  import("./pages/HomePage").then((module) => ({ default: module.HomePage })),
);
const DatasetsPage = lazy(() =>
  import("./pages/DatasetsPage").then((module) => ({ default: module.DatasetsPage })),
);
const EmployeesPage = lazy(() =>
  import("./pages/EmployeesPage").then((module) => ({ default: module.EmployeesPage })),
);
const EmployeeDetailPage = lazy(() =>
  import("./pages/EmployeeDetailPage").then((module) => ({
    default: module.EmployeeDetailPage,
  })),
);
const EmployeeHistoryPage = lazy(() =>
  import("./pages/EmployeeHistoryPage").then((module) => ({
    default: module.EmployeeHistoryPage,
  })),
);
const UsersPage = lazy(() =>
  import("./pages/UsersPage").then((module) => ({ default: module.UsersPage })),
);
const AuditLogsPage = lazy(() =>
  import("./pages/AuditLogsPage").then((module) => ({
    default: module.AuditLogsPage,
  })),
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((module) => ({
    default: module.SettingsPage,
  })),
);

function RouteLoadingFallback() {
  return (
    <Card
      role="status"
      aria-live="polite"
      className="flex items-center gap-3 text-sm text-muted"
    >
      <Spinner size="sm" className="text-brand" />
      Cargando vista…
    </Card>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      <Route
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route
          path="/"
          element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <HomePage />
            </Suspense>
          }
        />
        <Route path="/cuenta" element={<AccountPage />} />
        <Route
          path="/datasets"
          element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <DatasetsPage />
            </Suspense>
          }
        />
        <Route
          path="/datasets/:datasetId/employees"
          element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <EmployeesPage />
            </Suspense>
          }
        />
        <Route
          path="/datasets/:datasetId/employees/:employeeId"
          element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <EmployeeDetailPage />
            </Suspense>
          }
        />
        <Route
          path="/historial"
          element={
            <Suspense fallback={<RouteLoadingFallback />}>
              <EmployeeHistoryPage />
            </Suspense>
          }
        />
        <Route
          path="/usuarios"
          element={
            <ProtectedRoute allowedRoles={["admin"]}>
              <Suspense fallback={<RouteLoadingFallback />}>
                <UsersPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/auditoria"
          element={
            <ProtectedRoute allowedRoles={["admin"]}>
              <Suspense fallback={<RouteLoadingFallback />}>
                <AuditLogsPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/parametros"
          element={
            <ProtectedRoute allowedRoles={["admin"]}>
              <Suspense fallback={<RouteLoadingFallback />}>
                <SettingsPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <AppRoutes />
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
