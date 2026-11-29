import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TextInput,
  TouchableOpacity, View,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import {
  AppWindow, ChevronRight, Maximize2, Minus, RefreshCw, Search, Star, X,
} from 'lucide-react-native';

import { useConnectivity } from '../../src/contexts/ConnectivityContext';
import { useSettingsStore } from '../../src/store/settingsStore';
import { useConnectionStore } from '../../src/store/connectionStore';
import { connectionManager } from '../../src/network/ConnectionManager';
import { InstalledApp, MSG } from '../../src/network/protocol';
import { Theme } from '../../src/constants/theme';
import { EmptyState, SectionHeader } from '../../src/components/ui/primitives';
import { useToast } from '../../src/components/ui/Toast';
import { haptic } from '../../src/utils/haptics';

interface PCWindow {
  id: string;
  title: string;
  name: string;
  pid?: number;
}

type Tab = 'running' | 'installed';

export default function AppsScreen() {
  const { status, sendEvent } = useConnectivity();
  const { show: showToast } = useToast();
  const quickApps = useSettingsStore(s => s.quickApps);
  const addQuickApp = useSettingsStore(s => s.addQuickApp);
  const removeQuickApp = useSettingsStore(s => s.removeQuickApp);

  const [tab, setTab] = useState<Tab>('running');
  const [windows, setWindows] = useState<PCWindow[]>([]);
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [query, setQuery] = useState('');
  const [loadingWindows, setLoadingWindows] = useState(false);
  const [loadingApps, setLoadingApps] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const fetchWindows = useCallback(() => {
    if (useConnectionStore.getState().status !== 'connected') return;
    setLoadingWindows(true);
    sendEvent(MSG.WINDOWS_LIST, {});
  }, [sendEvent]);

  const fetchApps = useCallback((force = false) => {
    if (useConnectionStore.getState().status !== 'connected') return;
    setLoadingApps(true);
    sendEvent(MSG.APPS_LIST, { refresh: force });
  }, [sendEvent]);

  useEffect(() => {
    const unsubWindows = connectionManager.on(MSG.WINDOWS_LIST_RESPONSE, (msg: any) => {
      setWindows(msg.payload?.windows || []);
      setLoadingWindows(false);
      setRefreshing(false);
    });
    const unsubApps = connectionManager.on(MSG.APPS_LIST_RESPONSE, (msg: any) => {
      setApps(msg.payload?.apps || []);
      setLoadingApps(false);
      setRefreshing(false);
    });
    const unsubLaunch = connectionManager.on(MSG.APPS_LAUNCH_RESPONSE, (msg: any) => {
      if (msg.payload?.ok === false) {
        showToast(msg.payload?.error || 'The PC could not launch that app', 'error');
      }
    });
    return () => { unsubWindows(); unsubApps(); unsubLaunch(); };
  }, [showToast]);

  useFocusEffect(useCallback(() => {
    if (status === 'connected') {
      fetchWindows();
      if (apps.length === 0) fetchApps(false);
    }
  }, [status, fetchWindows, fetchApps, apps.length]));

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (q ? apps.filter(a => a.name.toLowerCase().includes(q)) : apps).slice(0, 120);
  }, [apps, query]);

  const filteredWindows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return windows;
    return windows.filter(w => `${w.title} ${w.name}`.toLowerCase().includes(q));
  }, [windows, query]);

  const quickIds = useMemo(() => new Set(quickApps.map(a => a.appId)), [quickApps]);

  const handleWindowAction = useCallback((action: string, hwnd: string) => {
    sendEvent(action, { hwnd });
    haptic('light');
    if (action === MSG.WINDOWS_CLOSE) {
      setWindows(prev => prev.filter(w => w.id !== hwnd));
      setTimeout(() => fetchWindows(), 500);
    }
    if (action === MSG.WINDOWS_FOCUS) showToast('Window focused');
    if (action === MSG.WINDOWS_MINIMIZE) showToast('Window minimized');
  }, [fetchWindows, sendEvent, showToast]);

  const launch = useCallback((app: InstalledApp) => {
    if (sendEvent(MSG.APPS_LAUNCH, { appId: app.appId })) {
      haptic('success');
      showToast(`Launching ${app.name}`, 'success');
    }
  }, [sendEvent, showToast]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    fetchWindows();
    if (tab === 'installed') fetchApps(true);
    else fetchApps(false);
    setTimeout(() => setRefreshing(false), 6000);
  }, [fetchApps, fetchWindows, tab]);

  if (status !== 'connected') {
    return (
      <View style={styles.centered}>
        <EmptyState icon={AppWindow} title="Not connected" body="Reconnect to launch apps and manage windows." />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.eyebrow}>APPS & WINDOWS</Text>
        <View style={styles.headerRow}>
          <Text style={styles.title}>{tab === 'running' ? `${windows.length} windows` : `${apps.length} apps`}</Text>
          <TouchableOpacity style={styles.iconBtn} onPress={onRefresh} activeOpacity={0.7}>
            <RefreshCw size={16} color={Theme.colors.textSecondary} />
          </TouchableOpacity>
        </View>
        <View style={styles.searchRow}>
          <Search size={16} color={Theme.colors.textTertiary} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search apps and windows…"
            placeholderTextColor={Theme.colors.textTertiary}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            autoCapitalize="none"
            selectionColor={Theme.colors.accent}
          />
          {query ? (
            <TouchableOpacity onPress={() => setQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <X size={15} color={Theme.colors.textTertiary} />
            </TouchableOpacity>
          ) : null}
        </View>
        <View style={styles.tabs}>
          {(['running', 'installed'] as Tab[]).map(value => (
            <TouchableOpacity
              key={value}
              style={[styles.tab, tab === value && styles.tabActive]}
              onPress={() => { setTab(value); haptic('selection'); }}
              activeOpacity={0.7}
            >
              <Text style={[styles.tabText, tab === value && styles.tabTextActive]}>
                {value === 'running' ? 'Running' : 'All apps'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Theme.colors.accent} />}
        showsVerticalScrollIndicator={false}
      >
        {tab === 'running' ? (
          loadingWindows && windows.length === 0 ? (
            <ActivityIndicator color={Theme.colors.accent} style={{ marginTop: 40 }} />
          ) : filteredWindows.length === 0 ? (
            <EmptyState icon={AppWindow} title="No matching windows" body="Open an app on the PC or clear the search." />
          ) : (
            filteredWindows.map(window => (
              <View key={window.id} style={styles.windowCard}>
                <View style={styles.windowTop}>
                  <View style={styles.windowGlyph}><AppWindow size={18} color={Theme.colors.accent} /></View>
                  <View style={styles.windowText}>
                    <Text style={styles.windowTitle} numberOfLines={1}>{window.title}</Text>
                    <Text style={styles.windowMeta} numberOfLines={1}>
                      {window.name}{window.pid ? ` · pid ${window.pid}` : ''}
                    </Text>
                  </View>
                </View>
                <View style={styles.windowActions}>
                  <TouchableOpacity style={styles.windowBtnPrimary} onPress={() => handleWindowAction(MSG.WINDOWS_FOCUS, window.id)} activeOpacity={0.7}>
                    <Maximize2 size={15} color={Theme.colors.accent} />
                    <Text style={[styles.windowBtnText, { color: Theme.colors.accent }]}>Focus</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.windowBtn} onPress={() => handleWindowAction(MSG.WINDOWS_MAXIMIZE, window.id)} activeOpacity={0.7}>
                    <Maximize2 size={15} color={Theme.colors.textSecondary} />
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.windowBtn} onPress={() => handleWindowAction(MSG.WINDOWS_MINIMIZE, window.id)} activeOpacity={0.7}>
                    <Minus size={15} color={Theme.colors.textSecondary} />
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.windowBtn} onPress={() => handleWindowAction(MSG.WINDOWS_CLOSE, window.id)} activeOpacity={0.7}>
                    <X size={15} color={Theme.colors.error} />
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )
        ) : (
          <>
            {quickApps.length > 0 && !query ? (
              <>
                <SectionHeader title="Quick launch" />
                {quickApps.map(app => (
                  <TouchableOpacity key={app.appId} style={styles.appRow} onPress={() => launch(app)} activeOpacity={0.7}>
                    <View style={styles.appGlyph}><Text style={styles.appInitial}>{app.name.slice(0, 1).toUpperCase()}</Text></View>
                    <View style={styles.appText}>
                      <Text style={styles.appName} numberOfLines={1}>{app.name}</Text>
                      <Text style={styles.appMeta}>Pinned</Text>
                    </View>
                    <TouchableOpacity onPress={() => removeQuickApp(app.appId)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                      <Star size={16} color={Theme.colors.accent} fill={Theme.colors.accent} />
                    </TouchableOpacity>
                  </TouchableOpacity>
                ))}
              </>
            ) : null}

            <SectionHeader title={query ? 'Results' : 'Start menu'} action={loadingApps ? 'Loading…' : 'Refresh'} onAction={() => fetchApps(true)} />
            {loadingApps && apps.length === 0 ? (
              <ActivityIndicator color={Theme.colors.accent} style={{ marginTop: 30 }} />
            ) : filteredApps.length === 0 ? (
              <EmptyState icon={AppWindow} title="No matching apps" body="Refresh the app list or try a different search." />
            ) : (
              filteredApps.map(app => {
                const pinned = quickIds.has(app.appId);
                return (
                  <TouchableOpacity key={app.appId} style={styles.appRow} onPress={() => launch(app)} activeOpacity={0.7}>
                    <View style={styles.appGlyph}><Text style={styles.appInitial}>{app.name.slice(0, 1).toUpperCase()}</Text></View>
                    <View style={styles.appText}>
                      <Text style={styles.appName} numberOfLines={1}>{app.name}</Text>
                      <Text style={styles.appMeta} numberOfLines={1}>{app.appId}</Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => {
                        haptic('selection');
                        if (pinned) removeQuickApp(app.appId);
                        else addQuickApp({ appId: app.appId, name: app.name });
                        showToast(pinned ? 'Removed from quick launch' : 'Pinned to Command Center');
                      }}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    >
                      <Star size={17} color={pinned ? Theme.colors.accent : Theme.colors.textDisabled} fill={pinned ? Theme.colors.accent : 'transparent'} />
                    </TouchableOpacity>
                    <ChevronRight size={16} color={Theme.colors.textTertiary} />
                  </TouchableOpacity>
                );
              })
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Theme.colors.background },
  centered: { flex: 1, justifyContent: 'center', backgroundColor: Theme.colors.background },
  header: { paddingHorizontal: Theme.spacing.md, paddingTop: Theme.spacing.md, gap: 8 },
  eyebrow: { color: Theme.colors.textTertiary, fontSize: 10, fontWeight: Theme.fontWeight.bold, letterSpacing: 1.5 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: Theme.colors.textPrimary, fontSize: 24, fontWeight: Theme.fontWeight.bold, letterSpacing: -0.5 },
  iconBtn: {
    width: 36, height: 36, borderRadius: Theme.radius.md, backgroundColor: Theme.colors.surface,
    borderWidth: 1, borderColor: Theme.colors.border, alignItems: 'center', justifyContent: 'center',
  },
  searchRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingHorizontal: 12,
    backgroundColor: Theme.colors.surfaceElevated, borderWidth: 1, borderColor: Theme.colors.border,
    borderRadius: Theme.radius.md,
  },
  searchInput: { flex: 1, color: Theme.colors.textPrimary, fontSize: Theme.fontSize.sm },
  tabs: { flexDirection: 'row', gap: 6, marginTop: 2 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: Theme.radius.md, backgroundColor: Theme.colors.surface, borderWidth: 1, borderColor: Theme.colors.border },
  tabActive: { backgroundColor: Theme.colors.accentDim, borderColor: Theme.colors.accentBorder },
  tabText: { color: Theme.colors.textTertiary, fontSize: Theme.fontSize.sm, fontWeight: Theme.fontWeight.medium },
  tabTextActive: { color: Theme.colors.accent, fontWeight: Theme.fontWeight.semiBold },
  scroll: { flex: 1 },
  content: { padding: Theme.spacing.md, paddingBottom: Theme.spacing.xxl, gap: 8 },
  windowCard: {
    backgroundColor: Theme.colors.surface, borderWidth: 1, borderColor: Theme.colors.border,
    borderRadius: Theme.radius.lg, padding: Theme.spacing.md, gap: Theme.spacing.sm,
  },
  windowTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  windowGlyph: {
    width: 36, height: 36, borderRadius: Theme.radius.md, backgroundColor: Theme.colors.accentDim,
    alignItems: 'center', justifyContent: 'center',
  },
  windowText: { flex: 1 },
  windowTitle: { color: Theme.colors.textPrimary, fontSize: Theme.fontSize.sm, fontWeight: Theme.fontWeight.semiBold },
  windowMeta: { color: Theme.colors.textTertiary, fontSize: 11, marginTop: 2 },
  windowActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  windowBtnPrimary: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 34,
    borderRadius: Theme.radius.md, backgroundColor: Theme.colors.accentDim, borderWidth: 1, borderColor: Theme.colors.accentBorder,
  },
  windowBtn: {
    width: 36, height: 34, alignItems: 'center', justifyContent: 'center',
    borderRadius: Theme.radius.md, backgroundColor: Theme.colors.surfaceElevated, borderWidth: 1, borderColor: Theme.colors.border,
  },
  windowBtnText: { fontSize: 12, fontWeight: Theme.fontWeight.semiBold },
  appRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10,
    backgroundColor: Theme.colors.surface, borderWidth: 1, borderColor: Theme.colors.border,
    borderRadius: Theme.radius.md,
  },
  appGlyph: {
    width: 36, height: 36, borderRadius: Theme.radius.md, backgroundColor: Theme.colors.surfaceElevated,
    borderWidth: 1, borderColor: Theme.colors.border, alignItems: 'center', justifyContent: 'center',
  },
  appInitial: { color: Theme.colors.accent, fontSize: 15, fontWeight: Theme.fontWeight.bold },
  appText: { flex: 1 },
  appName: { color: Theme.colors.textPrimary, fontSize: Theme.fontSize.sm, fontWeight: Theme.fontWeight.medium },
  appMeta: { color: Theme.colors.textTertiary, fontSize: 10, marginTop: 1 },
});
