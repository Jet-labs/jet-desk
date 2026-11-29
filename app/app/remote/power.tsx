import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import * as ExpoClipboard from 'expo-clipboard';
import {
  Lock, LogOut, Monitor, Moon, Power, RotateCcw, ShieldAlert, Timer, Wifi,
} from 'lucide-react-native';

import { useConnectivity } from '../../src/contexts/ConnectivityContext';
import { useDeviceStore } from '../../src/store/deviceStore';
import { connectionManager } from '../../src/network/ConnectionManager';
import { MSG } from '../../src/network/protocol';
import { Theme } from '../../src/constants/theme';
import { AppButton, SectionHeader } from '../../src/components/ui/primitives';
import { useToast } from '../../src/components/ui/Toast';
import { haptic } from '../../src/utils/haptics';

type PendingPower = { action: 'shutdown' | 'restart'; at: number };

export default function PowerScreen() {
  const { status, sendEvent, serverHello } = useConnectivity();
  const toast = useToast();
  const devices = useDeviceStore(s => s.devices);
  const activeId = useDeviceStore(s => s.activeDeviceId);
  const activeDevice = devices.find(d => d.id === activeId);
  const [pending, setPending] = useState<PendingPower | null>(null);
  const [now, setNow] = useState(Date.now());
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const unsubPending = connectionManager.on(MSG.SYSTEM_POWER_PENDING, (msg: any) => {
      setPending({ action: msg.payload?.action || 'shutdown', at: msg.payload?.at || Date.now() + 10000 });
    });
    const unsubCancelled = connectionManager.on(MSG.SYSTEM_POWER_CANCELLED, () => setPending(null));
    return () => { unsubPending(); unsubCancelled(); };
  }, []);

  useEffect(() => {
    if (!pending) {
      if (tick.current) { clearInterval(tick.current); tick.current = null; }
      return;
    }
    tick.current = setInterval(() => setNow(Date.now()), 250);
    return () => { if (tick.current) { clearInterval(tick.current); tick.current = null; } };
  }, [pending]);

  const remaining = pending ? Math.max(0, Math.ceil((pending.at - now) / 1000)) : 0;

  const action = useCallback((type: string, label: string, confirm?: string) => {
    const run = () => {
      if (sendEvent(type, {})) {
        haptic('heavy');
        toast.show(label, 'success');
      } else {
        toast.show('Not connected', 'error');
      }
    };
    if (confirm) {
      Alert.alert(label, confirm, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Continue', style: 'destructive', onPress: run },
      ]);
    } else {
      run();
    }
  }, [sendEvent, toast]);

  const cancelShutdown = useCallback(() => {
    if (sendEvent(MSG.SYSTEM_POWER_CANCEL, {})) {
      setPending(null);
      haptic('success');
      toast.show('Scheduled power action cancelled', 'success');
    }
  }, [sendEvent, toast]);

  const copyMac = useCallback(async () => {
    const mac = serverHello?.mac || activeDevice?.mac;
    if (!mac) { toast.show('MAC address is not available'); return; }
    await ExpoClipboard.setStringAsync(mac);
    toast.show('MAC address copied', 'success');
  }, [activeDevice?.mac, serverHello, toast]);

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.header}>
        <View style={styles.iconWrap}><ShieldAlert size={22} color={Theme.colors.textSecondary} /></View>
        <View>
          <Text style={styles.eyebrow}>POWER & SESSION</Text>
          <Text style={styles.title}>Control the workstation</Text>
        </View>
      </View>
      <Text style={styles.subtitle}>
        Commands are sent over the paired TLS session. Destructive actions use a 10-second delay so you can cancel.
      </Text>

      {pending && (
        <View style={styles.pendingCard}>
          <View style={styles.pendingTop}>
            <Timer size={20} color={Theme.colors.warning} />
            <View style={{ flex: 1 }}>
              <Text style={styles.pendingTitle}>
                {pending.action === 'restart' ? 'Restart scheduled' : 'Shutdown scheduled'}
              </Text>
              <Text style={styles.pendingBody}>
                Windows will {pending.action} in {remaining}s. You can still cancel.
              </Text>
            </View>
          </View>
          <AppButton label="Cancel power action" icon={Power} variant="primary" onPress={cancelShutdown} fullWidth />
        </View>
      )}

      <SectionHeader title="Instant" />
      <View style={styles.grid}>
        <PowerCard icon={Lock} title="Lock" body="Return to the login screen" onPress={() => action(MSG.SYSTEM_LOCK, 'PC locked')} />
        <PowerCard icon={Monitor} title="Display off" body="Turn monitors off, keep running" onPress={() => action(MSG.SYSTEM_MONITOR_OFF, 'Monitors off')} />
        <PowerCard icon={Moon} title="Sleep" body="Suspend the machine" onPress={() => action(MSG.SYSTEM_SLEEP, 'PC sleeping', 'Put the PC to sleep? Wake it with the power button.')} />
        <PowerCard icon={LogOut} title="Sign out" body="End the Windows session" onPress={() => action(MSG.SYSTEM_SIGNOUT, 'Signing out', 'Sign out of Windows? Unsaved work may be lost.')} />
      </View>

      <SectionHeader title="Destructive" />
      <View style={styles.grid}>
        <PowerCard
          icon={RotateCcw}
          title="Restart"
          body="Reboot the PC after 10 seconds"
          danger
          onPress={() => action(MSG.SYSTEM_RESTART, 'Restart scheduled', 'Restart the PC? Unsaved work may be lost. You will have 10 seconds to cancel.')}
        />
        <PowerCard
          icon={Power}
          title="Shut down"
          body="Power off after 10 seconds"
          danger
          onPress={() => action(MSG.SYSTEM_SHUTDOWN, 'Shutdown scheduled', 'Shut down the PC? Unsaved work may be lost. You will have 10 seconds to cancel.')}
        />
      </View>

      <SectionHeader title="Wake-on-LAN" />
      <View style={styles.card}>
        <View style={styles.wolRow}>
          <View style={styles.wolIcon}><Wifi size={18} color={Theme.colors.accent} /></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.wolTitle}>Wake this PC from sleep</Text>
            <Text style={styles.wolBody}>
              WOL must be sent by another device on the same LAN while this PC is off. The daemon cannot wake itself, so this app does not fake it.
            </Text>
          </View>
        </View>
        <View style={styles.macRow}>
          <Text style={styles.macLabel}>MAC</Text>
          <Text style={styles.macValue}>{activeDevice?.mac || serverHello?.mac || 'Not reported yet'}</Text>
        </View>
        <AppButton label="Copy MAC address" icon={Lock} size="sm" onPress={copyMac} />
        <Text style={styles.note}>
          Enable “Wake on Magic Packet” in Windows network adapter settings and in the BIOS/UEFI. A scheduled task or router can send the magic packet.
        </Text>
      </View>

      {status !== 'connected' && <Text style={styles.offline}>Reconnect to the PC to use power controls.</Text>}
    </ScrollView>
  );
}

function PowerCard({
  icon: Icon, title, body, danger, onPress,
}: { icon: any; title: string; body: string; danger?: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity
      style={[styles.cardBtn, danger && styles.cardDanger]}
      onPress={onPress}
      activeOpacity={0.7}
    >
      <View style={[styles.cardIcon, danger && { backgroundColor: Theme.colors.errorDim }]}>
        <Icon size={20} color={danger ? Theme.colors.error : Theme.colors.textPrimary} strokeWidth={1.7} />
      </View>
      <Text style={[styles.cardTitle, danger && { color: Theme.colors.error }]}>{title}</Text>
      <Text style={styles.cardBody}>{body}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Theme.colors.background },
  content: { padding: Theme.spacing.md, paddingBottom: Theme.spacing.xxl },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: Theme.spacing.sm },
  iconWrap: {
    width: 46, height: 46, borderRadius: Theme.radius.lg, backgroundColor: Theme.colors.surface,
    borderWidth: 1, borderColor: Theme.colors.border, alignItems: 'center', justifyContent: 'center',
  },
  eyebrow: { color: Theme.colors.textTertiary, fontSize: 10, fontWeight: Theme.fontWeight.bold, letterSpacing: 1.5 },
  title: { color: Theme.colors.textPrimary, fontSize: 22, fontWeight: Theme.fontWeight.bold, letterSpacing: -0.4, marginTop: 2 },
  subtitle: { color: Theme.colors.textTertiary, fontSize: Theme.fontSize.sm, lineHeight: 19, marginBottom: Theme.spacing.md },
  pendingCard: {
    backgroundColor: 'rgba(245,166,35,0.08)', borderWidth: 1, borderColor: 'rgba(245,166,35,0.35)',
    borderRadius: Theme.radius.xl, padding: Theme.spacing.md, gap: Theme.spacing.md,
  },
  pendingTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  pendingTitle: { color: Theme.colors.warning, fontSize: Theme.fontSize.body, fontWeight: Theme.fontWeight.bold },
  pendingBody: { color: Theme.colors.textSecondary, fontSize: Theme.fontSize.sm, lineHeight: 18, marginTop: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Theme.spacing.sm },
  cardBtn: {
    flex: 1, minWidth: 155, backgroundColor: Theme.colors.surface, borderWidth: 1,
    borderColor: Theme.colors.border, borderRadius: Theme.radius.xl, padding: Theme.spacing.md, gap: 8,
  },
  cardDanger: { borderColor: 'rgba(229,72,77,0.3)', backgroundColor: 'rgba(229,72,77,0.05)' },
  cardIcon: {
    width: 40, height: 40, borderRadius: Theme.radius.md, backgroundColor: Theme.colors.surfaceElevated,
    alignItems: 'center', justifyContent: 'center',
  },
  cardTitle: { color: Theme.colors.textPrimary, fontSize: Theme.fontSize.body, fontWeight: Theme.fontWeight.semiBold },
  cardBody: { color: Theme.colors.textTertiary, fontSize: 11, lineHeight: 16 },
  card: {
    backgroundColor: Theme.colors.surface, borderWidth: 1, borderColor: Theme.colors.border,
    borderRadius: Theme.radius.xl, padding: Theme.spacing.md, gap: Theme.spacing.sm,
  },
  wolRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  wolIcon: {
    width: 36, height: 36, borderRadius: Theme.radius.md, backgroundColor: Theme.colors.accentDim,
    alignItems: 'center', justifyContent: 'center',
  },
  wolTitle: { color: Theme.colors.textPrimary, fontSize: Theme.fontSize.sm, fontWeight: Theme.fontWeight.semiBold },
  wolBody: { color: Theme.colors.textTertiary, fontSize: 11, lineHeight: 16, marginTop: 2 },
  macRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4 },
  macLabel: { color: Theme.colors.textTertiary, fontSize: 11, letterSpacing: 1, textTransform: 'uppercase' },
  macValue: { color: Theme.colors.textSecondary, fontSize: 12, fontFamily: 'monospace' },
  note: { color: Theme.colors.textDisabled, fontSize: 10, lineHeight: 15 },
  offline: { color: Theme.colors.warning, fontSize: Theme.fontSize.sm, textAlign: 'center', marginTop: Theme.spacing.xl },
});
