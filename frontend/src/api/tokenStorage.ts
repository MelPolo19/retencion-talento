/**
 * Almacenamiento del token JWT en memoria con respaldo en sessionStorage.
 * Nunca se persiste en localStorage ni se registra en consola.
 */

const SESSION_STORAGE_KEY = "retencion_talento_session_token";

let memoryToken: string | null = null;

function readSessionStorage(): string | null {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) {
      return null;
    }
    return window.sessionStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeSessionStorage(token: string | null): void {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) {
      return;
    }
    if (token === null) {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, token);
    }
  } catch {
    // Si sessionStorage no está disponible, se mantiene solo en memoria.
  }
}

export function getStoredToken(): string | null {
  if (memoryToken !== null) {
    return memoryToken;
  }
  const restored = readSessionStorage();
  if (restored) {
    memoryToken = restored;
  }
  return memoryToken;
}

export function setStoredToken(token: string): void {
  memoryToken = token;
  writeSessionStorage(token);
}

export function clearStoredToken(): void {
  memoryToken = null;
  writeSessionStorage(null);
}
