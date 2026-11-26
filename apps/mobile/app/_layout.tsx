import { useEffect } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from '../src/auth';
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

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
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
          <Stack.Screen name="index" options={{ title: 'Qisso' }} />
          <Stack.Screen name="story/[slug]" options={{ title: 'कहानी' }} />
          <Stack.Screen name="read/[storyId]/[index]" options={{ title: '', headerShown: false }} />
          <Stack.Screen name="library" options={{ title: 'लाइब्रेरी' }} />
          <Stack.Screen name="coins" options={{ title: 'कॉइन' }} />
          <Stack.Screen name="wallet" options={{ title: 'कमाई' }} />
          <Stack.Screen name="write" options={{ title: 'लेखक डेस्क' }} />
          <Stack.Screen name="feed" options={{ title: 'अपडेट' }} />
          <Stack.Screen name="chat/[roomId]" options={{ title: 'चैट' }} />
          <Stack.Screen name="membership" options={{ title: 'मेंबरशिप' }} />
          <Stack.Screen name="notifications" options={{ title: 'नोटिफ़िकेशन' }} />
          <Stack.Screen name="login" options={{ title: 'साइन इन', headerShown: false }} />
        </Stack>
        </AuthGate>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
