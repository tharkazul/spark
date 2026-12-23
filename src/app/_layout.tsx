import '../global.css';
import { useTheme } from '@/hooks/use-theme';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter, useSegments } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme, View, ActivityIndicator, DeviceEventEmitter, AppState } from 'react-native';
import { startUsageStats } from '../services/analytics';
import React, { useEffect } from 'react';
import { AppProviders } from '../context/AppProviders';
import { useUser } from '../context/UserStore';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { KeyboardMotionProvider } from '../context/KeyboardMotionContext';
import { registerForPushNotificationsAsync, setupNotificationListeners } from '../services/notificationService';
import { OfflineBanner } from '../components/ui/OfflineBanner';

import { useFonts } from 'expo-font';
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans';
import {
  Rajdhani_500Medium,
  Rajdhani_600SemiBold,
  Rajdhani_700Bold,
} from '@expo-google-fonts/rajdhani';

SplashScreen.preventAutoHideAsync().catch(() => {});

function PushNotificationListener() {
  const { isAuthenticated, user } = useUser();
  // A new athlete is asked at the end of onboarding, where the coach says what for.
  const onboarded = Boolean(user?.onboarding_completed);
  useEffect(() => {
    if (isAuthenticated && onboarded) registerForPushNotificationsAsync();
  }, [isAuthenticated, onboarded]);
  useEffect(() => {
    if (isAuthenticated) {
      const cleanup = setupNotificationListeners((notification) => {
        const data = notification?.request?.content?.data;
        if (
          data?.type === 'coach' ||
          data?.type === 'message' ||
          (typeof data?.url === 'string' && data.url.includes('coach'))
        ) {
          DeviceEventEmitter.emit('COACH_NOTIFICATION_RECEIVED');
        }
      });
      return cleanup;
    }
  }, [isAuthenticated]);
  return null;
}

function HealthKitAutoSyncListener() {
  const { isAuthenticated } = useUser();
  useEffect(() => {
    if (!isAuthenticated) return;
    const { autoSyncAppleHealthOnForeground } = require('../services/appleHealthService');
    autoSyncAppleHealthOnForeground();

    const subscription = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState === 'active') {
        autoSyncAppleHealthOnForeground();
      }
    });

    return () => {
      subscription.remove();
    };
  }, [isAuthenticated]);

  return null;
}

export default function RootLayout() {
    const theme = useTheme();
  const colorScheme = useColorScheme();

  const [fontsLoaded, fontError] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
    'PlusJakartaSans-Regular': PlusJakartaSans_400Regular,
    'PlusJakartaSans-Medium': PlusJakartaSans_500Medium,
    'PlusJakartaSans-SemiBold': PlusJakartaSans_600SemiBold,
    'PlusJakartaSans-Bold': PlusJakartaSans_700Bold,
    'PlusJakartaSans-ExtraBold': PlusJakartaSans_800ExtraBold,
    Rajdhani_500Medium,
    Rajdhani_600SemiBold,
    Rajdhani_700Bold,
    'Rajdhani-Medium': Rajdhani_500Medium,
    'Rajdhani-SemiBold': Rajdhani_600SemiBold,
    'Rajdhani-Bold': Rajdhani_700Bold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded, fontError]);

  useEffect(() => {
    startUsageStats();
  }, []);

  if (!fontsLoaded && !fontError) {
    return (
      <View className="flex-1 bg-theme-bg items-center justify-center">
        <ActivityIndicator size="large" color={theme.tint} />
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
        {/* Dark clock and battery icons on the light theme: Android otherwise keeps them white */}
        <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
        <AppProviders>
          <KeyboardProvider>
            <KeyboardMotionProvider>
              <PushNotificationListener />
              <HealthKitAutoSyncListener />
              <OfflineBanner />
              <Stack screenOptions={{ headerShown: false }}>
                <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                <Stack.Screen
                  name="activity/[id]"
                  options={{
                    headerShown: false,
                    presentation: 'card',
                    animation: 'slide_from_right',
                  }}
                />
                <Stack.Screen
                  name="athlete/[id]"
                  options={{
                    headerShown: false,
                    presentation: 'card',
                    animation: 'slide_from_right',
                  }}
                />
                <Stack.Screen name="login" options={{ headerShown: false }} />
                <Stack.Screen name="onboarding" options={{ headerShown: false }} />
                <Stack.Screen name="+not-found" options={{ headerShown: false }} />
              </Stack>
            </KeyboardMotionProvider>
          </KeyboardProvider>
        </AppProviders>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
