/**
 * Root Layout — Providers, Error Boundary, font loading
 */

import React, { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import 'react-native-reanimated';

import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { PermissionsProvider } from '../src/contexts/PermissionsContext';
import { ConnectivityProvider } from '../src/contexts/ConnectivityContext';
import { ToastProvider } from '../src/components/ui/Toast';
import { useDeviceStore } from '../src/store/deviceStore';
import { useSettingsStore } from '../src/store/settingsStore';
import { Theme } from '../src/constants/theme';

function AppContent() {
  const loadDevices = useDeviceStore(s => s.loadDevices);
  const loadSettings = useSettingsStore(s => s.load);

  useEffect(() => {
    loadDevices();
    loadSettings();
  }, [loadDevices, loadSettings]);

  return (
    <PermissionsProvider>
      <ConnectivityProvider>
        <ToastProvider>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: Theme.colors.background },
            animation: 'fade',
          }}
        >
          <Stack.Screen name="index" />
          <Stack.Screen
            name="pair"
            options={{
              presentation: 'modal',
              animation: 'slide_from_bottom',
            }}
          />
          <Stack.Screen
            name="scanner"
            options={{
              presentation: 'fullScreenModal',
              animation: 'fade',
            }}
          />
          <Stack.Screen
            name="remote"
            options={{
              animation: 'fade',
              gestureEnabled: false,
            }}
          />
        </Stack>
        <StatusBar style="light" />
        </ToastProvider>
      </ConnectivityProvider>
    </PermissionsProvider>
  );
}

export default function RootLayout() {
  // Intentionally do not gate the UI on remote font downloads. The previous
  // blocking `useFonts` splash could hang forever if an asset was missing and
  // wasted startup time on every launch. The design system uses system fonts.
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ErrorBoundary>
        <AppContent />
      </ErrorBoundary>
    </GestureHandlerRootView>
  );
}
