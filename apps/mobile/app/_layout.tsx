import { useEffect } from 'react';
import { Platform } from 'react-native';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useAppOpenAd } from '../src/ads';
import { AuthProvider, useAuth } from '../src/auth';
import { CallProvider } from '../src/call';
import { RealtimeProvider } from '../src/realtime';
import { PrefsProvider } from '../src/prefs';
import { registerForPush, unregisterPush } from '../src/push';
import { colors } from '../src/theme';

/** The app opens only after sign in; login is the single public route. */
function AuthGate({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const segments = useSegments();

  useEffect(() => {
    if (loading) return;
    const onLogin = segments[0] === 'login';
    if (!user && !onLogin) router.replace('/login');
    if (user && onLogin) router.replace('/');
  }, [user, loading, segments, router]);

  // App-open ad: the Ad Manager decides whether it runs and for whom.
  const appOpen = useAppOpenAd();
  useEffect(() => {
    if (loading || !user) return;
    void appOpen.show();
  }, [loading, user]);

  // Push registration is per-account: the token leaves the server with the session.
  useEffect(() => {
    if (loading) return;
    if (user) {
      void registerForPush();
    } else {
      void unregisterPush();
    }
  }, [user, loading]);

  return <>{children}</>;
}

function Screens() {
  return (
        <AuthGate>
        <StatusBar style="dark" />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.bg },
          }}
        >
          
          
          
          
          
          
          
          
          
          
          
          
          
          
          
        </Stack>
        </AuthGate>
  );
}

/** Web-only reset: the dark canvas and hidden scrollbars the web app has by default. */
function useWebChrome() {
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const doc = (globalThis as { document?: Document }).document;
    if (!doc) return;
    // The browser build ships no Indic face, so Devanagari fell back to tofu boxes.
    const fonts = doc.createElement('link');
    fonts.rel = 'stylesheet';
    fonts.href =
      'https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@400;500;600&family=Noto+Serif+Devanagari:wght@400;500;600&display=swap';
    doc.head.appendChild(fonts);

    const style = doc.createElement('style');
    style.textContent = `
      html, body, #root { background-color: #0a0b0d; }
      body { margin: 0; -webkit-font-smoothing: antialiased; }
      /* react-native-web writes a system-only stack inline on every text node, so
         Indic glyphs had no face and rendered as boxes. Noto is loaded above; the
         inline style needs !important to be replaced. Serif headings already name
         'Noto Serif Devanagari' inline, so they are left alone. */
      div:not([style*="Noto Serif"]),
      span:not([style*="Noto Serif"]),
      p:not([style*="Noto Serif"]),
      input, textarea, button {
        font-family: 'Noto Sans Devanagari', system-ui, -apple-system, sans-serif !important;
      }
      * { scrollbar-width: none; -ms-overflow-style: none; }
      *::-webkit-scrollbar { width: 0; height: 0; }
    `;
    doc.head.appendChild(style);
    return () => {
      style.remove();
      fonts.remove();
    };
  }, []);
}

export default function RootLayout() {
  useWebChrome();
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <PrefsProvider>
          <RealtimeProvider>
            <CallProvider>
              <Screens />
            </CallProvider>
          </RealtimeProvider>
        </PrefsProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
