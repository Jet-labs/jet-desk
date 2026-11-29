import React, { useCallback } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import * as ExpoClipboard from 'expo-clipboard';
import {
  Activity, Copy, Fingerprint, Gauge, Info, LogOut, RefreshCw, Ruler, ShieldCheck,
  Smartphone, Trash2, Wifi,
} from 'lucide-react-native';

import { useConnectivity } from '../../src/contexts/ConnectivityContext';
import { MSG } from '../../src/network/protocol';
import { useDeviceStore } from '../../src/store/deviceStore';
import { useSettingsStore } from '../../src/store/settingsStore';
import { Theme } from '../../src/constants/theme';
import { AppButton, SectionHeader, StatusPill } from '../../src/components/ui/primitives';
import { useToast } from '../../src/components/ui/Toast';
import { haptic } from '../../src/utils/haptics';

function Row({ icon: Icon, label, value }: { icon: any; label: string; value: string }) {
  return (
    <View style={styles.row}>
      <View style={styles.rowIcon}><Icon size={16} color={Theme.colors.textTertiary} /></View>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue} numberOfLines={1}>{value}</Text>
    </View>
  );
}

function ToggleRow({ label, hint, value, onValueChange }: { label: string; hint: string; value: boolean; onValueChange: (v: boolean) => void }) {
  return (
    <View style={styles.toggleRow}>
      <View style={styles.toggleText}>
        <Text style={styles.toggleLabel}>{label}</Text>
        <Text style={styles.toggleHint}>{hint}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={(next) => { haptic('selection'); onValueChange(next); }}
        trackColor={{ false: Theme.colors.surfaceElevated, true: Theme.colors.accentMuted }}
        thumbColor={value ? Theme.colors.accent : Theme.colors.textSecondary}
      />
    </View>
  );
}

export default function SettingsScreen() {
  const router = useRouter();
  const {
    status, latencyMs, serverHello, challengeFingerprint, disconnect,
    sendEvent,
  } = useConnectivity();
  const activeDeviceId = useDeviceStore(s => s.activeDeviceId);
  const devices = useDeviceStore(s => s.devices);
  const removeDevice = useDeviceStore(s => s.removeDevice);
  const activeDevice = devices.find(d => d.id === activeDeviceId);
  const settings = useSettingsStore();
  const toast = useToast();

  const set = useCallback(<K extends keyof typeof settings>(key: K, value: (typeof settings)[K]) => {
    (settings.patch as any)({ [key]: value });
  }, [settings]);

  const copyFingerprint = useCallback(async () => {
    const fingerprint = challengeFingerprint || activeDevice?.certFingerprint || '';
    if (!fingerprint) { toast.show('No fingerprint available'); return; }
    await ExpoClipboard.setStringAsync(fingerprint);
    toast.show('Certificate fingerprint copied', 'success');
  }, [activeDevice?.certFingerprint, challengeFingerprint, toast]);

  const forget = useCallback(() => {
    if (!activeDevice) return;
    Alert.alert(
      'Forget device',
      `Remove ${activeDevice.hostname} and its session token from this phone? The PC keeps its own paired-device entry until you remove it in the console.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Forget', style: 'destructive', onPress: () => {
            // Revoke on the PC too, not just locally.
            sendEvent(MSG.AUTH_REVOKE_SELF, {});
            setTimeout(() => {
              disconnect();
              removeDevice(activeDevice.id);
              router.replace('/');
            }, 200);
          },
        },
      ],
    );
  }, [activeDevice, disconnect, removeDevice, router]);

  const goDevices = useCallback(() => {
    router.replace('/');
  }, [router]);

  const setStepper = (key: 'screenFps' | 'screenQuality' | 'screenScale', delta: number) => {
    const value = settings[key] + delta;
    if (key === 'screenScale') set(key, Math.max(0.2, Math.min(1, Math.round(value * 10) / 10)));
    else if (key === 'screenFps') set(key, Math.max(1, Math.min(30, Math.round(value))));
    else set(key, Math.max(10, Math.min(95, Math.round(value))));
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.header}>
        <Text style={styles.eyebrow}>SESSION & DEVICE</Text>
        <Text style={styles.title}>{activeDevice?.hostname || 'JetDesk'}</Text>
        <View style={styles.pills}>
          <StatusPill label={status} color={status === 'connected' ? Theme.colors.success : Theme.colors.warning} />
          <StatusPill label={latencyMs != null ? `${latencyMs} ms` : 'latency —'} color={Theme.colors.accent} />
        </View>
      </View>

      <View style={styles.card}>
        <Row icon={Smartphone} label="Device IP" value={activeDevice?.ip || '—'} />
        <Row icon={ShieldCheck} label="Daemon" value={serverHello?.daemonVersion || activeDevice?.daemonVersion || '—'} />
        <Row icon={Wifi} label="Platform" value={serverHello?.platform || 'windows'} />
        <Row icon={Gauge} label="Capabilities" value={`${serverHello?.capabilities?.length || 0} features`} />
        <Row icon={Fingerprint} label="Fingerprint" value={challengeFingerprint || activeDevice?.certFingerprint || '—'} />
        <TouchableOpacity style={styles.copyBtn} onPress={copyFingerprint} activeOpacity={0.7}>
          <Copy size={15} color={Theme.colors.accent} />
          <Text style={styles.copyText}>Copy full certificate fingerprint</Text>
        </TouchableOpacity>
      </View>

      <SectionHeader title="Connection" />
      <View style={styles.card}>
        <Row icon={Activity} label="Status" value={status} />
        <Row icon={Info} label="Protocol" value="JetDesk v1 · NDJSON over TLS 1.2+" />
        <View style={styles.actionsRow}>
          <AppButton label="Devices" icon={RefreshCw} onPress={goDevices} size="sm" style={{ flex: 1 }} />
          <AppButton label="Disconnect" icon={LogOut} variant="danger" onPress={() => { disconnect(); router.replace('/'); }} size="sm" style={{ flex: 1 }} />
        </View>
        <AppButton label="Forget this device" icon={Trash2} variant="ghost" onPress={forget} size="sm" />
      </View>

      <SectionHeader title="Experience" />
      <View style={styles.card}>
        <ToggleRow label="Haptic feedback" hint="Vibrate on key actions" value={settings.haptics} onValueChange={v => set('haptics', v)} />
        <ToggleRow label="Automatic reconnect" hint="Retry with exponential backoff" value={settings.reconnectAutomatically} onValueChange={v => set('reconnectAutomatically', v)} />
        <ToggleRow label="Auto-connect on launch" hint="Open the last PC when the app starts" value={settings.autoConnectOnLaunch} onValueChange={v => set('autoConnectOnLaunch', v)} />
        <ToggleRow label="Gesture hints" hint="Show trackpad hints" value={settings.showGestureHints} onValueChange={v => set('showGestureHints', v)} />
        <ToggleRow label="Keep screen awake" hint="While the Screen tab is open" value={settings.keepScreenAwake} onValueChange={v => set('keepScreenAwake', v)} />
        <ToggleRow label="Clipboard auto-sync" hint="Mirror PC clipboard text while the Clipboard screen is open" value={settings.clipboardAutoSync} onValueChange={v => set('clipboardAutoSync', v)} />
      </View>

      <SectionHeader title="Trackpad" />
      <View style={styles.card}>
        <View style={styles.stepperRow}>
          <Text style={styles.stepperLabel}>Sensitivity</Text>
          <View style={styles.stepper}>
            <TouchableOpacity style={styles.stepBtn} onPress={() => set('trackpadSensitivity', Math.max(0.5, Math.round((settings.trackpadSensitivity - 0.1) * 10) / 10))}><Text style={styles.stepText}>−</Text></TouchableOpacity>
            <Text style={styles.stepValue}>{settings.trackpadSensitivity.toFixed(1)}×</Text>
            <TouchableOpacity style={styles.stepBtn} onPress={() => set('trackpadSensitivity', Math.min(5, Math.round((settings.trackpadSensitivity + 0.1) * 10) / 10))}><Text style={styles.stepText}>+</Text></TouchableOpacity>
          </View>
        </View>
        <View style={styles.stepperRow}>
          <Text style={styles.stepperLabel}>Gyroscope</Text>
          <View style={styles.stepper}>
            <TouchableOpacity style={styles.stepBtn} onPress={() => set('gyroSensitivity', Math.max(10, settings.gyroSensitivity - 5))}><Text style={styles.stepText}>−</Text></TouchableOpacity>
            <Text style={styles.stepValue}>{settings.gyroSensitivity}</Text>
            <TouchableOpacity style={styles.stepBtn} onPress={() => set('gyroSensitivity', Math.min(100, settings.gyroSensitivity + 5))}><Text style={styles.stepText}>+</Text></TouchableOpacity>
          </View>
        </View>
        <ToggleRow label="Invert scroll" hint="Natural scrolling direction" value={settings.invertScroll} onValueChange={v => set('invertScroll', v)} />
      </View>

      <SectionHeader title="Screen stream" />
      <View style={styles.card}>
        <View style={styles.stepperRow}>
          <Text style={styles.stepperLabel}>FPS</Text>
          <View style={styles.stepper}>
            <TouchableOpacity style={styles.stepBtn} onPress={() => setStepper('screenFps', -1)}><Text style={styles.stepText}>−</Text></TouchableOpacity>
            <Text style={styles.stepValue}>{settings.screenFps}</Text>
            <TouchableOpacity style={styles.stepBtn} onPress={() => setStepper('screenFps', 1)}><Text style={styles.stepText}>+</Text></TouchableOpacity>
          </View>
        </View>
        <View style={styles.stepperRow}>
          <Text style={styles.stepperLabel}>Quality</Text>
          <View style={styles.stepper}>
            <TouchableOpacity style={styles.stepBtn} onPress={() => setStepper('screenQuality', -10)}><Text style={styles.stepText}>−</Text></TouchableOpacity>
            <Text style={styles.stepValue}>{settings.screenQuality}%</Text>
            <TouchableOpacity style={styles.stepBtn} onPress={() => setStepper('screenQuality', 10)}><Text style={styles.stepText}>+</Text></TouchableOpacity>
          </View>
        </View>
        <View style={styles.stepperRow}>
          <Text style={styles.stepperLabel}>Scale</Text>
          <View style={styles.stepper}>
            <TouchableOpacity style={styles.stepBtn} onPress={() => setStepper('screenScale', -0.1)}><Text style={styles.stepText}>−</Text></TouchableOpacity>
            <Text style={styles.stepValue}>{settings.screenScale.toFixed(1)}×</Text>
            <TouchableOpacity style={styles.stepBtn} onPress={() => setStepper('screenScale', 0.1)}><Text style={styles.stepText}>+</Text></TouchableOpacity>
          </View>
        </View>
        <Text style={styles.note}>Higher settings reduce latency but increase Wi-Fi bandwidth. The PC console enforces the same limits.</Text>
      </View>

      <SectionHeader title="Diagnostics" />
      <View style={styles.card}>
        <AppButton
          label="Ping the PC"
          icon={Ruler}
          size="sm"
          onPress={() => {
            if (sendEvent('ping', { t: Date.now() })) toast.show('Ping sent');
          }}
        />
        <View style={styles.actionsRow}>
          <AppButton
            label="Lock PC"
            icon={ShieldCheck}
            size="sm"
            style={{ flex: 1 }}
            onPress={() => { sendEvent('system.lock', {}); toast.show('PC locked'); }}
          />
          <AppButton
            label="System info"
            icon={Info}
            size="sm"
            style={{ flex: 1 }}
            onPress={() => { sendEvent('system.info', {}); toast.show('Requested system info'); }}
          />
        </View>
      </View>

      <Text style={styles.footer}>
        JetDesk {serverHello?.daemonVersion ? `daemon ${serverHello.daemonVersion}` : ''} · app v{(Constants.expoConfig as any)?.version || '1.1.0'}{'\n'}
        The session token is stored on this phone only; revoke it from the desktop console.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Theme.colors.background },
  content: { padding: Theme.spacing.md, paddingBottom: Theme.spacing.xxl },
  header: { paddingVertical: Theme.spacing.sm, gap: 6 },
  eyebrow: { color: Theme.colors.textTertiary, fontSize: 10, fontWeight: Theme.fontWeight.bold, letterSpacing: 1.5 },
  title: { color: Theme.colors.textPrimary, fontSize: 24, fontWeight: Theme.fontWeight.bold, letterSpacing: -0.5 },
  pills: { flexDirection: 'row', gap: 8, marginTop: 2 },
  card: {
    backgroundColor: Theme.colors.surface, borderWidth: 1, borderColor: Theme.colors.border,
    borderRadius: Theme.radius.xl, padding: Theme.spacing.md, gap: 10,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowIcon: { width: 28, height: 28, borderRadius: 14, backgroundColor: Theme.colors.surfaceElevated, alignItems: 'center', justifyContent: 'center' },
  rowLabel: { color: Theme.colors.textTertiary, fontSize: Theme.fontSize.sm, width: 96 },
  rowValue: { flex: 1, color: Theme.colors.textPrimary, fontSize: Theme.fontSize.sm, textAlign: 'right', fontVariant: ['tabular-nums'] },
  copyBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, marginTop: 2 },
  copyText: { color: Theme.colors.accent, fontSize: Theme.fontSize.sm, fontWeight: Theme.fontWeight.medium },
  actionsRow: { flexDirection: 'row', gap: 8 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14, paddingVertical: 6 },
  toggleText: { flex: 1 },
  toggleLabel: { color: Theme.colors.textPrimary, fontSize: Theme.fontSize.sm, fontWeight: Theme.fontWeight.medium },
  toggleHint: { color: Theme.colors.textTertiary, fontSize: 11, marginTop: 1 },
  stepperRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14, paddingVertical: 4 },
  stepperLabel: { color: Theme.colors.textSecondary, fontSize: Theme.fontSize.sm },
  stepper: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: Theme.colors.border, borderRadius: Theme.radius.md, overflow: 'hidden' },
  stepBtn: { width: 40, height: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: Theme.colors.surfaceElevated },
  stepText: { color: Theme.colors.textPrimary, fontSize: 18, fontWeight: Theme.fontWeight.medium },
  stepValue: { width: 70, textAlign: 'center', color: Theme.colors.textPrimary, fontSize: Theme.fontSize.sm, fontVariant: ['tabular-nums'] },
  note: { color: Theme.colors.textDisabled, fontSize: 11, lineHeight: 16, marginTop: 2 },
  footer: { color: Theme.colors.textDisabled, fontSize: 11, textAlign: 'center', lineHeight: 17, marginTop: Theme.spacing.xl },
});
