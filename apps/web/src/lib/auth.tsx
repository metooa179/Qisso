import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { AuthSession, PublicUser } from '@qisso/shared';
import { api, onSessionExpired, TOKEN_KEY } from './api';

interface AuthState {
  user: PublicUser | null;
  loading: boolean;
  /** `code` is the 6-digit authenticator code when the account has 2FA on. */
  signIn: (email: string, password: string, code?: string) => Promise<void>;
  signUp: (input: {
    email: string;
    password: string;
    displayName: string;
    role: 'READER' | 'WRITER';
    locale?: string;
    contentLocale?: string;
  }) => Promise<void>;
  signOut: () => void;
  refresh: () => Promise<void>;
  /** Adopt a session the caller already obtained (phone OTP, Google, Facebook). */
  adoptSession: (session: AuthSession) => void;
  /** Swap the stored token after the server rotated it (password change). */
  replaceToken: (token: string) => void;
  /** True when the last sign-out was the server rejecting the token, not the user. */
  sessionExpired: boolean;
  clearSessionExpired: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);

  const refresh = useCallback(async () => {
    if (!localStorage.getItem(TOKEN_KEY)) {
      setUser(null);
      return;
    }
    try {
      setUser(await api.me());
    } catch {
      localStorage.removeItem(TOKEN_KEY);
      setUser(null);
    }
  }, []);

  useEffect(() => {
    void refresh().finally(() => setLoading(false));
  }, [refresh]);

  // Any 401 on a signed-in request ends the session here too, so the router bounces
  // to the sign-in wall instead of leaving a shell whose every call fails.
  useEffect(
    () =>
      onSessionExpired(() => {
        setUser(null);
        setSessionExpired(true);
      }),
    [],
  );

  const signIn = useCallback(async (email: string, password: string, code?: string) => {
    const session = await api.login({ email, password, code });
    localStorage.setItem(TOKEN_KEY, session.token);
    setUser(session.user);
    setSessionExpired(false);
  }, []);

  const signUp = useCallback<AuthState['signUp']>(async (input) => {
    const session = await api.register(input);
    localStorage.setItem(TOKEN_KEY, session.token);
    setUser(session.user);
  }, []);

  const adoptSession = useCallback((session: AuthSession) => {
    localStorage.setItem(TOKEN_KEY, session.token);
    setUser(session.user);
    setSessionExpired(false);
  }, []);

  const replaceToken = useCallback((token: string) => {
    localStorage.setItem(TOKEN_KEY, token);
  }, []);

  const clearSessionExpired = useCallback(() => setSessionExpired(false), []);

  const signOut = useCallback(() => {
    // Clearing the browser copy is not enough: the token stays valid on the server
    // for its full lifetime, so a shared machine keeps a live session behind.
    void api.logoutEverywhere().catch(() => undefined);
    localStorage.removeItem(TOKEN_KEY);
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      signIn,
      signUp,
      signOut,
      refresh,
      adoptSession,
      replaceToken,
      sessionExpired,
      clearSessionExpired,
    }),
    [
      user,
      loading,
      signIn,
      signUp,
      signOut,
      refresh,
      adoptSession,
      replaceToken,
      sessionExpired,
      clearSessionExpired,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
