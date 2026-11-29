/**
 * Command Center layout — persistent bottom dock + full module drawer.
 *
 * Unlike the previous hidden-tab drawer, the four most-used surfaces
 * (Home, Trackpad, Keyboard, Media) are always one tap away. Everything else
 * lives in the "More" drawer.
 */

import React, { useState, useCallback, useEffect } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { Tabs, useRouter, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useConnectivity } from '../../src/contexts/ConnectivityContext';
import { useDeviceStore } from '../../src/store/deviceStore';
import { useConnectionStore } from '../../src/store/connectionStore';
import { connectionManager } from '../../src/network/ConnectionManager';
import { MSG } from '../../src/network/protocol';
import { useToast } from '../../src/components/ui/Toast';
import { TopBar } from '../../src/components/CommandCenter/TopBar';
import { NavigationDrawer, MODULES } from '../../src/components/CommandCenter/NavigationDrawer';
import { CommandDock } from '../../src/components/CommandCenter/CommandDock';
import { ConnectionRecovery } from '../../src/components/CommandCenter/ConnectionRecovery';
import { Theme } from '../../src/constants/theme';

export const unstable_settings = {
  initialRouteName: 'home',
};

export default function CommandCenterLayout() {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { disconnect, connect, cancelConnect } = useConnectivity();
  const status = useConnectionStore(s => s.status);
  const manualDisconnect = useConnectionStore(s => s.manualDisconnect);
  const errorCode = useConnectionStore(s => s.errorCode);
  const latencyMs = useConnectionStore(s => s.latencyMs);
  const { show: showToast } = useToast();

  const devices = useDeviceStore(s => s.devices);
  const activeDeviceId = useDeviceStore(s => s.activeDeviceId);
  const activeDevice = devices.find(d => d.id === activeDeviceId);

  const [drawerOpen, setDrawerOpen] = useState(false);

  const activeModule = MODULES.find(m => pathname.includes(`/${m.key}`))?.key || 'home';
  const activeLabel = MODULES.find(m => m.key === activeModule)?.label || 'Command Center';
  const isIndividualRemote = pathname.includes('/remote/custom/') && pathname.split('/').length > 3;

  useEffect(() => {
    if (status === 'disconnected' && manualDisconnect) {
      router.replace('/');
    }
  }, [status, manualDisconnect, router]);

  useEffect(() => {
    const unsubscribe = connectionManager.on(MSG.ERROR, (msg: any) => {
      const code = msg.payload?.code;
      // The Screen module shows a dedicated capture error.
      if (code === 'SCREEN_UNAVAILABLE') return;
      showToast(msg.payload?.message || 'The PC rejected that command', 'error');
    });
    return unsubscribe;
  }, [showToast]);

  const handleDisconnect = useCallback(() => {
    Alert.alert(
      'Disconnect',
      `Disconnect from ${activeDevice?.hostname || 'this PC'}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: () => { disconnect(); router.replace('/'); },
        },
      ],
    );
  }, [activeDevice?.hostname, disconnect, router]);

  const handleModuleSelect = useCallback((key: string) => {
    setDrawerOpen(false);
    if (key !== activeModule) {
      setTimeout(() => router.replace(`/remote/${key}` as any), 40);
    }
  }, [activeModule, router]);

  const handleRetry = useCallback(() => {
    if (!activeDeviceId) return;
    cancelConnect();
    setTimeout(() => connect(activeDeviceId), 300);
  }, [activeDeviceId, cancelConnect, connect]);

  const handleRepair = useCallback(() => {
    if (!activeDevice) return;
    const certChanged = errorCode === 'CERT_MISMATCH';
    if (certChanged) {
      // The old pin is unusable. Remove the stale record so the pairing screen
      // creates one fresh device instead of leaving a duplicate behind.
      useDeviceStore.getState().removeDevice(activeDevice.id);
    }
    router.replace({
      pathname: '/pair',
      params: {
        ip: activeDevice.ip,
        fingerprint: certChanged ? '' : activeDevice.certFingerprint,
        hostname: activeDevice.hostname,
        manual: certChanged || !activeDevice.certFingerprint ? 'true' : 'false',
      },
    } as any);
  }, [activeDevice, errorCode, router]);

  const shouldShowRecovery =
    status === 'reconnecting' ||
    status === 'error' ||
    (status === 'disconnected' && !manualDisconnect);

  return (
    <View style={styles.root}>
      {!isIndividualRemote && (
        <TopBar
          deviceName={activeDevice?.hostname || 'Connected'}
          onDisconnect={handleDisconnect}
          onMenuPress={() => setDrawerOpen(true)}
          activeModuleLabel={activeLabel}
          latencyMs={latencyMs}
        />
      )}

      <View style={styles.content}>
        <Tabs
          tabBar={() => null}
          screenOptions={{
            headerShown: false,
            sceneStyle: { backgroundColor: Theme.colors.background },
          }}
        >
          <Tabs.Screen name="home"      options={{ title: 'Command Center' }} />
          <Tabs.Screen name="mouse"     options={{ title: 'Trackpad' }} />
          <Tabs.Screen name="keyboard"  options={{ title: 'Keyboard' }} />
          <Tabs.Screen name="media"     options={{ title: 'Media' }} />
          <Tabs.Screen name="apps"      options={{ title: 'Apps' }} />
          <Tabs.Screen name="screen"    options={{ title: 'Screen' }} />
          <Tabs.Screen name="clipboard" options={{ title: 'Clipboard' }} />
          <Tabs.Screen name="telemetry" options={{ title: 'System' }} />
          <Tabs.Screen name="terminal"  options={{ title: 'Terminal' }} />
          <Tabs.Screen name="custom"    options={{ title: 'Remotes' }} />
          <Tabs.Screen name="power"     options={{ title: 'Power' }} />
          <Tabs.Screen name="settings"  options={{ title: 'Settings' }} />
        </Tabs>
      </View>

      {!isIndividualRemote && (
        <CommandDock onMore={() => setDrawerOpen(true)} />
      )}

      <NavigationDrawer
        visible={drawerOpen}
        activeModule={activeModule}
        onSelect={handleModuleSelect}
        onClose={() => setDrawerOpen(false)}
      />

      {shouldShowRecovery && (
        <ConnectionRecovery
          onRetry={handleRetry}
          onLeave={() => { disconnect(); router.replace('/'); }}
          onRepair={errorCode === 'CERT_MISMATCH' || errorCode === 'TOKEN_INVALID' ? handleRepair : undefined}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Theme.colors.background,
  },
  content: {
    flex: 1,
  },
});
