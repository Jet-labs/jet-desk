import React, { useCallback, useMemo, useState } from 'react';
import {
  Alert, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  AppWindow, Camera, ChevronRight, Clipboard, Globe, Keyboard, LayoutGrid, Lock,
  Monitor, Moon, MousePointer2, Music, Play, Plus, Power, Terminal, VolumeX, Zap,
  Activity, RefreshCw, Settings,
} from 'lucide-react-native';

import { useConnectivity } from '../../src/contexts/ConnectivityContext';
import { useConnectionStore } from '../../src/store/connectionStore';
import { useDeviceStore } from '../../src/store/deviceStore';
import { useSettingsStore, FavoriteAction } from '../../src/store/settingsStore';
import { useCustomRemotes } from '../../src/hooks/useCustomRemotes';
import { BUILTIN_REMOTES, RemoteConfig } from '../../src/constants/remotes';
import { ICON_MAP } from '../../src/constants/icons';
import { Theme } from '../../src/constants/theme';
import { ActionTile, SectionHeader, StatusPill } from '../../src/components/ui/primitives';
import { useToast } from '../../src/components/ui/Toast';
import { haptic } from '../../src/utils/haptics';

interface QuickAction {
  id: string;
  label: string;
  hint: string;
  action: string;
  payload: any;
  Icon: any;
  color?: string;
}

const QUICK_ACTIONS: QuickAction[] = [
  { id: 'lock', label: 'Lock PC', hint: 'Windows login', action: 'system.lock', payload: {}, Icon: Lock },
  { id: 'desktop', label: 'Show desktop', hint: 'Win + D', action: 'input.shortcut', payload: { keys: ['lwin', 'd'] }, Icon: Monitor },
  { id: 'tasks', label: 'Task view', hint: 'Win + Tab', action: 'input.shortcut', payload: { keys: ['lwin', 'tab'] }, Icon: LayoutGrid },
  { id: 'screenshot', label: 'Screenshot', hint: 'Print Screen', action: 'input.key.tap', payload: { key: 'printscreen' }, Icon: Camera },
  { id: 'mute', label: 'Mute', hint: 'Toggle audio', action: 'input.key.tap', payload: { key: 'volume_mute' }, Icon: VolumeX },
  { id: 'play', label: 'Play / pause', hint: 'Media transport', action: 'input.key.tap', payload: { key: 'media_play_pause' }, Icon: Play },
  { id: 'copy', label: 'Copy', hint: 'Ctrl + C', action: 'input.shortcut', payload: { keys: ['ctrl', 'c'] }, Icon: Clipboard },
  { id: 'paste', label: 'Paste', hint: 'Ctrl + V', action: 'input.shortcut', payload: { keys: ['ctrl', 'v'] }, Icon: Clipboard },
  { id: 'sleep', label: 'Sleep PC', hint: 'Low power', action: 'system.sleep', payload: {}, Icon: Moon },
  { id: 'monitor-off', label: 'Monitors off', hint: 'Display only', action: 'system.monitor.off', payload: {}, Icon: Monitor },
  { id: 'refresh', label: 'Refresh page', hint: 'F5', action: 'input.key.tap', payload: { key: 'f5' }, Icon: RefreshCw },
  { id: 'play-pause', label: 'Play / pause', hint: 'Media', action: 'input.key.tap', payload: { key: 'media_play_pause' }, Icon: Play },
];

const FAVORITE_ICONS: Record<string, any> = {
  lock: Lock, desktop: Monitor, tasks: LayoutGrid, screenshot: Camera, mute: VolumeX,
  play: Play, copy: Clipboard, paste: Clipboard, sleep: Moon, 'monitor-off': Monitor,
  refresh: RefreshCw, 'play-pause': Play,
};

function renderRemoteIcon(name: string | undefined, color = Theme.colors.accent) {
  const Icon = name ? ICON_MAP[name] : undefined;
  return Icon ? <Icon size={20} color={color} strokeWidth={2} /> : <Zap size={20} color={color} strokeWidth={2} />;
}

export default function CommandCenterHome() {
  const router = useRouter();
  const { sendEvent, serverHello, latencyMs, status } = useConnectivity();
  const devices = useDeviceStore(s => s.devices);
  const activeDeviceId = useDeviceStore(s => s.activeDeviceId);
  const activeDevice = devices.find(d => d.id === activeDeviceId);
  const reconnectAttempt = useConnectionStore(s => s.reconnectAttempt);
  const { favorites, recentActions, toggleFavorite, recordRecent, quickApps } = useSettingsStore();
  const { remotes: customRemotes, refresh: refreshRemotes } = useCustomRemotes();
  const toast = useToast();
  const [refreshing, setRefreshing] = useState(false);

  const hostname = serverHello?.hostname || activeDevice?.hostname || 'Your PC';
  const daemonVersion = serverHello?.daemonVersion || activeDevice?.daemonVersion || '—';

  const favoriteIds = useMemo(() => new Set(favorites.map(f => f.id)), [favorites]);

  const perform = useCallback((action: FavoriteAction | QuickAction, options?: { confirm?: string; success?: string }) => {
    if (sendEvent(action.action, action.payload)) {
      recordRecent({
        id: action.id,
        label: action.label,
        action: action.action,
        payload: action.payload,
      });
      haptic('light');
      if (options?.success) toast.show(options.success, 'success');
    } else {
      toast.show('Not connected to the PC', 'error');
    }
  }, [recordRecent, sendEvent, toast]);

  const runQuickAction = useCallback((item: QuickAction) => {
    if (item.action === 'system.sleep') {
      Alert.alert('Sleep PC', 'Put the PC to sleep? You can wake it with the power button.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sleep', style: 'destructive', onPress: () => perform(item as any) },
      ]);
      return;
    }
    perform(item as any);
  }, [perform]);

  const toggleQuickFavorite = useCallback((item: QuickAction) => {
    toggleFavorite({
      id: item.id,
      label: item.label,
      icon: item.id,
      action: item.action,
      payload: item.payload,
      source: 'system',
    });
    haptic('success');
    toast.show(favoriteIds.has(item.id) ? 'Removed from quick actions' : 'Added to quick actions');
  }, [favoriteIds, toast, toggleFavorite]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    refreshRemotes();
    setTimeout(() => setRefreshing(false), 700);
  }, [refreshRemotes]);

  const openBuiltin = useCallback((remote: RemoteConfig) => {
    router.push({ pathname: '/remote/custom', params: { tab: remote.id } } as any);
  }, [router]);

  const openCustom = useCallback((remote: RemoteConfig) => {
    router.push(`/remote/custom/${remote.id}` as any);
  }, [router]);

  const quickToShow: Array<QuickAction | FavoriteAction> = favorites.length
    ? favorites
    : QUICK_ACTIONS.slice(0, 6);

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Theme.colors.accent} />}
    >
      <View style={styles.hero}>
        <View style={styles.heroTop}>
          <View>
            <Text style={styles.eyebrow}>COMMAND CENTER</Text>
            <Text style={styles.heroTitle}>{hostname}</Text>
            <Text style={styles.heroSub}>
              {status === 'connected' ? 'Connected' : 'Session inactive'} · v{daemonVersion}
            </Text>
          </View>
          <View style={styles.heroPills}>
            <StatusPill
              label={latencyMs != null ? `${latencyMs} ms` : 'live'}
              color={latencyMs == null || latencyMs < 80 ? Theme.colors.success : latencyMs < 180 ? Theme.colors.warning : Theme.colors.error}
            />
            {reconnectAttempt > 0 && (
              <StatusPill label={`retry ${reconnectAttempt}`} color={Theme.colors.warning} />
            )}
          </View>
        </View>
      </View>

      <SectionHeader title="Quick access" />
      <View style={styles.grid}>
        <ActionTile icon={MousePointer2} label="Trackpad" hint="Pointer & gestures" onPress={() => router.replace('/remote/mouse' as any)} />
        <ActionTile icon={Keyboard} label="Keyboard" hint="Type & shortcuts" onPress={() => router.replace('/remote/keyboard' as any)} />
        <ActionTile icon={AppWindow} label="Apps & windows" hint="Launch / switch" onPress={() => router.replace('/remote/apps' as any)} />
        <ActionTile icon={Monitor} label="Screen" hint="Live view + tap" onPress={() => router.replace('/remote/screen' as any)} />
        <ActionTile icon={Music} label="Media" hint="Volume & transport" onPress={() => router.replace('/remote/media' as any)} />
        <ActionTile icon={Clipboard} label="Clipboard" hint="Two-way text" onPress={() => router.replace('/remote/clipboard' as any)} />
      </View>

      <SectionHeader
        title={favorites.length ? 'Quick actions · long-press to edit' : 'Quick actions'}
        action={favorites.length ? 'Defaults' : undefined}
        onAction={() => { favorites.forEach(f => toggleFavorite(f)); toast.show('Quick actions reset'); }}
      />
      <View style={styles.grid}>
        {quickToShow.map(item => {
          const Icon = (item as QuickAction).Icon || FAVORITE_ICONS[(item as FavoriteAction).icon || ''] || Zap;
          const isFav = favoriteIds.has(item.id);
          return (
            <ActionTile
              key={item.id}
              icon={Icon as any}
              label={item.label}
              hint={(item as QuickAction).hint || (isFav ? 'Favorite' : 'Tap to run')}
              accent={isFav}
              badge={isFav ? '★' : undefined}
              onPress={() => perform(item as any)}
              onLongPress={() => {
                if (favorites.some(f => f.id === item.id)) {
                  toggleFavorite(favorites.find(f => f.id === item.id)!);
                  toast.show('Removed from quick actions');
                } else {
                  toggleFavorite({
                    id: item.id,
                    label: item.label,
                    icon: (item as FavoriteAction).icon || item.id,
                    action: item.action,
                    payload: item.payload,
                  });
                  toast.show('Added to quick actions');
                }
              }}
            />
          );
        })}
      </View>

      <SectionHeader title="Power" action="All controls" onAction={() => router.replace('/remote/power' as any)} />
      <View style={styles.powerRow}>
        <TouchableOpacity style={styles.powerBtn} onPress={() => perform({ id: 'lock', label: 'Lock PC', action: 'system.lock', payload: {} } as any)}>
          <Lock size={18} color={Theme.colors.textSecondary} />
          <Text style={styles.powerLabel}>Lock</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.powerBtn}
          onPress={() => Alert.alert('Sleep PC', 'Put the PC to sleep?', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Sleep', style: 'destructive', onPress: () => perform({ id: 'sleep', label: 'Sleep PC', action: 'system.sleep', payload: {} } as any) },
          ])}
        >
          <Moon size={18} color={Theme.colors.textSecondary} />
          <Text style={styles.powerLabel}>Sleep</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.powerBtn} onPress={() => perform({ id: 'monitor-off', label: 'Monitors off', action: 'system.monitor.off', payload: {} } as any)}>
          <Monitor size={18} color={Theme.colors.textSecondary} />
          <Text style={styles.powerLabel}>Display off</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.powerBtn, styles.powerDanger]} onPress={() => router.replace('/remote/power' as any)}>
          <Power size={18} color={Theme.colors.error} />
          <Text style={[styles.powerLabel, { color: Theme.colors.error }]}>Power</Text>
        </TouchableOpacity>
      </View>

      <SectionHeader title="Remotes" action="Manage" onAction={() => router.replace('/remote/custom' as any)} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.remoteRow}>
        {BUILTIN_REMOTES.map(remote => (
          <TouchableOpacity key={remote.id} style={styles.remoteCard} onPress={() => openBuiltin(remote)} activeOpacity={0.72}>
            <View style={styles.remoteIcon}>{renderRemoteIcon(remote.icon)}</View>
            <Text style={styles.remoteName} numberOfLines={1}>{remote.name}</Text>
            <Text style={styles.remoteMeta}>{remote.buttons.length} buttons</Text>
          </TouchableOpacity>
        ))}
        {customRemotes.filter(remote => remote.enabled !== false).map(remote => (
          <TouchableOpacity key={remote.id} style={styles.remoteCard} onPress={() => openCustom(remote)} activeOpacity={0.72}>
            <View style={styles.remoteIcon}>{renderRemoteIcon(remote.icon)}</View>
            <Text style={styles.remoteName} numberOfLines={1}>{remote.name}</Text>
            <Text style={styles.remoteMeta}>Custom · {remote.buttons.length}</Text>
          </TouchableOpacity>
        ))}
        <TouchableOpacity style={[styles.remoteCard, styles.remoteAdd]} onPress={() => router.push('/remote/custom/new' as any)} activeOpacity={0.7}>
          <View style={[styles.remoteIcon, styles.remoteAddIcon]}><Plus size={20} color={Theme.colors.accent} /></View>
          <Text style={styles.remoteName}>New remote</Text>
          <Text style={styles.remoteMeta}>Build a layout</Text>
        </TouchableOpacity>
      </ScrollView>

      {quickApps.length > 0 && (
        <>
          <SectionHeader title="Quick launch" action="Apps" onAction={() => router.replace('/remote/apps' as any)} />
          <View style={styles.grid}>
            {quickApps.map(app => (
              <TouchableOpacity
                key={app.appId}
                style={styles.appRow}
                onPress={() => {
                  sendEvent('system.apps.launch', { appId: app.appId });
                  haptic('light');
                  toast.show(`Launching ${app.name}`);
                }}
              >
                <View style={styles.appGlyph}><AppWindow size={18} color={Theme.colors.accent} /></View>
                <Text style={styles.appName} numberOfLines={1}>{app.name}</Text>
                <ChevronRight size={16} color={Theme.colors.textTertiary} />
              </TouchableOpacity>
            ))}
          </View>
        </>
      )}

      {recentActions.length > 0 && (
        <>
          <SectionHeader title="Recent actions" />
          <View style={styles.recentList}>
            {recentActions.slice(0, 5).map(item => (
              <TouchableOpacity key={`${item.id}-${item.at}`} style={styles.recentRow} onPress={() => perform(item as any)}>
                <View style={styles.recentIcon}><Activity size={15} color={Theme.colors.textTertiary} /></View>
                <Text style={styles.recentLabel} numberOfLines={1}>{item.label}</Text>
                <Text style={styles.recentTime}>{new Date(item.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </>
      )}

      <SectionHeader title="More" />
      <View style={styles.grid}>
        <ActionTile icon={Terminal} label="Terminal" hint="Allowed commands" onPress={() => router.replace('/remote/terminal' as any)} />
        <ActionTile icon={Activity} label="System monitor" hint="CPU, RAM, GPU" onPress={() => router.replace('/remote/telemetry' as any)} />
        <ActionTile icon={Settings} label="Settings" hint="Device & stream" onPress={() => router.replace('/remote/settings' as any)} />
        <ActionTile icon={Globe} label="Projection" hint="Windows cast settings" onPress={() => sendEvent('system.open_cast', {})} />
      </View>

      <Text style={styles.footer}>Long-press a quick action to pin it here. Everything runs over the paired TLS session.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Theme.colors.background },
  content: { padding: Theme.spacing.md, paddingBottom: Theme.spacing.xxl },
  hero: { paddingVertical: Theme.spacing.sm },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
  eyebrow: { color: Theme.colors.textTertiary, fontSize: 10, letterSpacing: 1.6, fontWeight: Theme.fontWeight.bold },
  heroTitle: { color: Theme.colors.textPrimary, fontSize: 26, fontWeight: Theme.fontWeight.bold, letterSpacing: -0.6, marginTop: 4 },
  heroSub: { color: Theme.colors.textTertiary, fontSize: Theme.fontSize.sm, marginTop: 3 },
  heroPills: { gap: 6, alignItems: 'flex-end' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Theme.spacing.sm },
  powerRow: { flexDirection: 'row', gap: Theme.spacing.sm },
  powerBtn: {
    flex: 1, alignItems: 'center', gap: 6, paddingVertical: 12,
    backgroundColor: Theme.colors.surface, borderWidth: 1, borderColor: Theme.colors.border,
    borderRadius: Theme.radius.lg,
  },
  powerDanger: { borderColor: 'rgba(229,72,77,0.3)', backgroundColor: 'rgba(229,72,77,0.05)' },
  powerLabel: { color: Theme.colors.textSecondary, fontSize: 11, fontWeight: Theme.fontWeight.semiBold },
  remoteRow: { gap: Theme.spacing.sm, paddingVertical: 2 },
  remoteCard: {
    width: 132, backgroundColor: Theme.colors.surface, borderWidth: 1, borderColor: Theme.colors.border,
    borderRadius: Theme.radius.lg, padding: Theme.spacing.md, gap: 8,
  },
  remoteIcon: {
    width: 38, height: 38, borderRadius: Theme.radius.md, backgroundColor: Theme.colors.accentDim,
    borderWidth: 1, borderColor: Theme.colors.accentMuted, alignItems: 'center', justifyContent: 'center',
  },
  remoteAdd: { borderStyle: 'dashed' },
  remoteAddIcon: { backgroundColor: 'transparent' },
  remoteName: { color: Theme.colors.textPrimary, fontSize: Theme.fontSize.sm, fontWeight: Theme.fontWeight.semiBold },
  remoteMeta: { color: Theme.colors.textTertiary, fontSize: 11 },
  appRow: {
    flex: 1, minWidth: 200, flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: Theme.colors.surface, borderWidth: 1, borderColor: Theme.colors.border,
    borderRadius: Theme.radius.lg, padding: Theme.spacing.sm + 4,
  },
  appGlyph: {
    width: 34, height: 34, borderRadius: Theme.radius.md, backgroundColor: Theme.colors.accentDim,
    alignItems: 'center', justifyContent: 'center',
  },
  appName: { flex: 1, color: Theme.colors.textPrimary, fontSize: Theme.fontSize.sm, fontWeight: Theme.fontWeight.medium },
  recentList: { gap: 4 },
  recentRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 12,
    backgroundColor: Theme.colors.surface, borderWidth: 1, borderColor: Theme.colors.borderSubtle,
    borderRadius: Theme.radius.md,
  },
  recentIcon: { width: 26, height: 26, borderRadius: 13, backgroundColor: Theme.colors.surfaceElevated, alignItems: 'center', justifyContent: 'center' },
  recentLabel: { flex: 1, color: Theme.colors.textSecondary, fontSize: Theme.fontSize.sm },
  recentTime: { color: Theme.colors.textDisabled, fontSize: 11, fontVariant: ['tabular-nums'] },
  footer: { color: Theme.colors.textDisabled, fontSize: 11, textAlign: 'center', marginTop: Theme.spacing.xl, lineHeight: 16 },
});
