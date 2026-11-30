import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { api } from './api';

const STORAGE_KEY = 'qisso.push.token';

// Without a handler a push that arrives while the app is open is silently dropped.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

/**
 * Registers this device for push (PRD §42) and hands the token to the API.
 *
 * The native device token is preferred — on Android that is the FCM registration
 * token, on iOS the APNs token — so the server talks to the platform rail
 * directly. A build without its own FCM/APNs credentials still works through
 * Expo, which is why the fallback stays.
 */
export async function registerForPush(): Promise<string | null> {
  if (Platform.OS === 'web' || !Device.isDevice) return null;

  try {
    const current = await Notifications.getPermissionsAsync();
    const status =
      current.status === 'granted'
        ? current.status
        : (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return null;

    const platform = Platform.OS === 'ios' ? 'ios' : 'android';
    let token: string | null = null;

    try {
      const device = await Notifications.getDevicePushTokenAsync();
      token = typeof device.data === 'string' ? device.data : null;
    } catch {
      token = null;
    }

    if (!token) {
      const expo = await Notifications.getExpoPushTokenAsync().catch(() => null);
      token = expo?.data ?? null;
    }
    if (!token) return null;

    await api.registerPushToken({ token, platform });
    await AsyncStorage.setItem(STORAGE_KEY, token);
    return token;
  } catch {
    // Simulators, missing FCM/APNs credentials, or a flaky network: push is best-effort.
    return null;
  }
}

/** Forgets the device on sign-out so the next account does not inherit alerts. */
export async function unregisterPush(): Promise<void> {
  const token = await AsyncStorage.getItem(STORAGE_KEY);
  await AsyncStorage.removeItem(STORAGE_KEY);
  if (token) await api.removePushToken(token).catch(() => undefined);
}
