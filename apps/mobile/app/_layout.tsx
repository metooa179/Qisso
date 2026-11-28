import { useEffect } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from '../src/auth';
import { PrefsProvider, usePrefs } from '../src/prefs';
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
  const { t } = usePrefs();
  return (
        <AuthGate>
        <StatusBar style="dark" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.paper },
            headerShadowVisible: false,
            headerTintColor: colors.ink,
            headerTitleStyle: { fontWeight: '700' },
            contentStyle: { backgroundColor: colors.paper },
          }}
        >
          <Stack.Screen name="index" options={{ title: t('appName') }} />
          <Stack.Screen name="story/[slug]" options={{ title: t('storyColumn') }} />
          <Stack.Screen name="read/[storyId]/[index]" options={{ title: '', headerShown: false }} />
          <Stack.Screen name="library" options={{ title: t('library') }} />
          <Stack.Screen name="coins" options={{ title: t('coins') }} />
          <Stack.Screen name="wallet" options={{ title: t('earnings') }} />
          <Stack.Screen name="write" options={{ title: t('writerDesk') }} />
          <Stack.Screen name="feed" options={{ title: t('updates') }} />
          <Stack.Screen name="chat/[roomId]" options={{ title: t('chatTab') }} />
          <Stack.Screen name="membership" options={{ title: t('membership') }} />
          <Stack.Screen name="notifications" options={{ title: t('notificationsTitle') }} />
          <Stack.Screen name="settings" options={{ title: t('settings') }} />
          <Stack.Screen name="login" options={{ title: t('signIn'), headerShown: false }} />
        </Stack>
        </AuthGate>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <PrefsProvider>
          <Screens />
        </PrefsProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
