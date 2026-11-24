import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '../src/auth';
import { colors } from '../src/theme';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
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
          <Stack.Screen name="index" options={{ title: 'कथा' }} />
          <Stack.Screen name="story/[slug]" options={{ title: 'कहानी' }} />
          <Stack.Screen name="read/[storyId]/[index]" options={{ title: '', headerShown: false }} />
          <Stack.Screen name="library" options={{ title: 'लाइब्रेरी' }} />
          <Stack.Screen name="wallet" options={{ title: 'बटुआ' }} />
          <Stack.Screen name="write" options={{ title: 'लेखक डेस्क' }} />
          <Stack.Screen name="login" options={{ title: 'साइन इन' }} />
        </Stack>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
