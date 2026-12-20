import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  api,
  clearStoredToken,
  getStoredToken,
  setStoredToken,
  setUnauthorizedHandler,
  type LoginRequest,
  type UserRole,
} from "../api";

export interface AuthUser {
  id?: number;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthContextValue {
  user: AuthUser | null;
  role: UserRole | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (credentials: LoginRequest) => Promise<void>;
  logout: () => void;
  updateUserName: (name: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  children: ReactNode;
  /** Permite inyectar usuario inicial en pruebas sin llamadas de red. */
  initialUser?: AuthUser | null;
}

export function AuthProvider({ children, initialUser }: AuthProviderProps) {
  const navigate = useNavigate();
  const hasInitialUser = initialUser !== undefined;

  const [user, setUser] = useState<AuthUser | null>(hasInitialUser ? initialUser : null);
  const [isLoading, setIsLoading] = useState<boolean>(() => {
    if (hasInitialUser) {
      return false;
    }
    return getStoredToken() !== null;
  });

  const logout = useCallback(() => {
    clearStoredToken();
    setUser(null);
    navigate("/login", { replace: true });
  }, [navigate]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearStoredToken();
      setUser(null);
      navigate("/login", { replace: true });
    });

    return () => {
      setUnauthorizedHandler(null);
    };
  }, [navigate]);

  useEffect(() => {
    if (hasInitialUser) {
      return;
    }

    const token = getStoredToken();
    if (!token) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;

    api
      .me()
      .then((profile) => {
        if (!cancelled) {
          setUser({
            id: profile.id,
            email: profile.email,
            name: profile.name,
            role: profile.role,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          clearStoredToken();
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [hasInitialUser]);

  const login = useCallback(async (credentials: LoginRequest) => {
    const emailNormalized = credentials.email.trim().toLowerCase();
    const response = await api.login({
      email: emailNormalized,
      password: credentials.password,
    });

    setStoredToken(response.access_token);
    setUser({
      email: emailNormalized,
      name: response.name,
      role: response.role,
    });
  }, []);

  const updateUserName = useCallback((name: string) => {
    setUser((prev) => (prev ? { ...prev, name } : prev));
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      role: user?.role ?? null,
      isAuthenticated: user !== null,
      isLoading,
      login,
      logout,
      updateUserName,
    }),
    [user, isLoading, login, logout, updateUserName],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth debe utilizarse dentro de AuthProvider.");
  }
  return ctx;
}
