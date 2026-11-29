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
import { api, onSessionExpired, REFRESH_KEY, TOKEN_KEY } from './api';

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
  /** Ends this browser only; other devices keep reading. */
  signOut: () => void;
  /** Ends every device, including this one. */
  signOutEverywhere: () => Promise<void>;
  refresh: () => Promise<void>;
  /** Adopt a session the caller already obtained (phone OTP, Google, Facebook). */
  adoptSession: (session: AuthSession) => void;
  /** Adopt a token pair the server rotated (password change). */
  replaceToken: (session: Pick<AuthSession, 'token' | 'refreshToken'>) => void;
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
      localStorage.removeItem(REFRESH_KEY);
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

  const store = useCallback((session: AuthSession) => {
    localStorage.setItem(TOKEN_KEY, session.token);
    if (session.refreshToken) localStorage.setItem(REFRESH_KEY, session.refreshToken);
  }, []);

  const signIn = useCallback(
    async (email: string, password: string, code?: string) => {
      const session = await api.login({ email, password, code });
      store(session);
      setUser(session.user);
      setSessionExpired(false);
    },
    [store],
  );

  const signUp = useCallback<AuthState['signUp']>(
    async (input) => {
      const session = await api.register(input);
      store(session);
      setUser(session.user);
    },
    [store],
  );

  const adoptSession = useCallback(
    (session: AuthSession) => {
      store(session);
      setUser(session.user);
      setSessionExpired(false);
    },
    [store],
  );

  const replaceToken = useCallback<AuthState['replaceToken']>((session) => {
    localStorage.setItem(TOKEN_KEY, session.token);
    if (session.refreshToken) localStorage.setItem(REFRESH_KEY, session.refreshToken);
  }, []);

  const clearSessionExpired = useCallback(() => setSessionExpired(false), []);

  const clearLocal = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_KEY);
    setUser(null);
  }, []);

  const signOut = useCallback(() => {
    // Clearing the browser copy is not enough: the token stays valid on the server
    // for its full lifetime, so a shared machine keeps a live session behind. Only
    // this device goes — a phone the reader also owns stays signed in.
    const refreshToken = localStorage.getItem(REFRESH_KEY) ?? undefined;
    void api.logout(refreshToken).catch(() => undefined);
    clearLocal();
  }, [clearLocal]);

  const signOutEverywhere = useCallback(async () => {
    await api.logoutEverywhere().catch(() => undefined);
    clearLocal();
  }, [clearLocal]);

  const value = useMemo(
    () => ({
      user,
      loading,
      signIn,
      signUp,
      signOut,
      signOutEverywhere,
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
      signOutEverywhere,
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
