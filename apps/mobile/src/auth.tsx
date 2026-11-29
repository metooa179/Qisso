import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { PublicUser } from '@qisso/shared';
import { api, deviceReady, tokenStore } from './api';

interface AuthValue {
  user: PublicUser | null;
  loading: boolean;
  signIn(email: string, password: string): Promise<void>;
  signUp(input: {
    email: string;
    password: string;
    displayName: string;
    locale?: string;
    contentLocale?: string;
  }): Promise<void>;
  /** Ends this phone only; the reader's other devices stay signed in. */
  signOut(): Promise<void>;
  /** Ends every device. */
  signOutEverywhere(): Promise<void>;
  /** Hides the account and signs every device out; signing in undoes it. */
  deactivate(password: string): Promise<void>;
  refresh(): Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!tokenStore.get()) {
      setUser(null);
      return;
    }
    try {
      setUser(await api.me());
    } catch {
      await tokenStore.set(null);
      setUser(null);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      // The device id comes from secure storage; sending a request before it is
      // read would file the session under a throwaway id.
      await deviceReady;
      await tokenStore.load();
      await refresh();
      setLoading(false);
    })();
  }, [refresh]);

  const value = useMemo<AuthValue>(
    () => ({
      user,
      loading,
      refresh,
      async signIn(email, password) {
        const session = await api.login({ email, password });
        await tokenStore.setSession(session);
        setUser(session.user);
      },
      async signUp(input) {
        const session = await api.register(input as Parameters<typeof api.register>[0]);
        await tokenStore.setSession(session);
        setUser(session.user);
      },
      async signOut() {
        // Revoke server-side first: the stored token is useless once cleared, but
        // it would otherwise stay valid for its full lifetime on the server. Only
        // this phone goes, so a tablet the reader also uses keeps reading.
        await api.logout(tokenStore.getRefresh() ?? undefined).catch(() => undefined);
        await tokenStore.clear();
        setUser(null);
      },
      async signOutEverywhere() {
        await api.logoutEverywhere().catch(() => undefined);
        await tokenStore.clear();
        setUser(null);
      },
      async deactivate(password) {
        await api.deactivateAccount(password);
        await tokenStore.clear();
        setUser(null);
      },
    }),
    [user, loading, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
