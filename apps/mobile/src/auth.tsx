import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { PublicUser } from '@qisso/shared';
import { api, tokenStore } from './api';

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
  signOut(): Promise<void>;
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
        await tokenStore.set(session.token);
        setUser(session.user);
      },
      async signUp(input) {
        const session = await api.register(input as Parameters<typeof api.register>[0]);
        await tokenStore.set(session.token);
        setUser(session.user);
      },
      async signOut() {
        // Revoke server-side first: the stored token is useless once cleared, but
        // it would otherwise stay valid for its full lifetime on the server.
        await api.logoutEverywhere().catch(() => undefined);
        await tokenStore.set(null);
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
