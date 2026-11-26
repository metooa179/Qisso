import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { usePrefs } from '../lib/prefs';
import { Spinner } from './UI';

/**
 * Qisso is closed to anonymous visitors: every app route sits behind this gate,
 * and the sign-in wall remembers where the visitor was headed.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const { t } = usePrefs();
  const location = useLocation();

  if (loading) return <Spinner label={t('checkingSignIn')} />;
  if (!user) {
    return <Navigate to="/login" replace state={{ next: location.pathname + location.search }} />;
  }
  return <>{children}</>;
}
