import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet, Alert } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { useConnectivity } from '../../../src/contexts/ConnectivityContext';
import { BUILTIN_REMOTES, RemoteConfig, RemoteButton } from '../../../src/constants/remotes';
import { Theme } from '../../../src/constants/theme';
import { connectionManager } from '../../../src/network/ConnectionManager';
import { MSG } from '../../../src/network/protocol';
import { ICON_MAP } from '../../../src/constants/icons';
import { useCustomRemotes } from '../../../src/hooks/useCustomRemotes';

import { RemoteGrid } from '../../../src/components/Remotes/RemoteGrid';
import { CustomHub } from '../../../src/components/Remotes/CustomHub';

function renderIcon(iconName: string | undefined, size: number, color: string, style?: any) {
  if (!iconName) return null;
  const IconComponent = ICON_MAP[iconName];
  if (IconComponent) {
    return <IconComponent size={size} color={color} strokeWidth={2} style={style} />;
  }
  return <Text style={[style, { fontSize: size, color }]}>{iconName}</Text>;
}

const CUSTOM_TAB = { id: 'custom', name: 'Custom', icon: 'LayoutGrid' };

export default function RemotesModule() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string }>();
  const { sendEvent } = useConnectivity();
  const { remotes: customRemotes, refresh } = useCustomRemotes();

  const tabs = useMemo(
    () => [...BUILTIN_REMOTES.map(r => ({ id: r.id, name: r.name, icon: r.icon })), CUSTOM_TAB],
    [],
  );

  const [activeTabId, setActiveTabId] = useState<string>(() => {
    if (params.tab && (BUILTIN_REMOTES.some(r => r.id === params.tab) || params.tab === 'custom')) return params.tab;
    return BUILTIN_REMOTES[0]?.id || 'custom';
  });

  useEffect(() => {
    if (params.tab && (BUILTIN_REMOTES.some(r => r.id === params.tab) || params.tab === 'custom')) {
      setActiveTabId(params.tab);
    }
  }, [params.tab]);

  useEffect(() => {
    if (activeTabId === 'custom') refresh();
  }, [activeTabId, refresh]);

  const handleButtonPress = useCallback((button: RemoteButton, remote: RemoteConfig) => {
    const isCustom = customRemotes.some(cr => cr.id === remote.id);
    const send = () => {
      if (isCustom) {
        connectionManager.send(MSG.REMOTE_ACTION, {
          remoteId: remote.id,
          actionId: button.action,
          value: JSON.stringify(button.payload),
        });
      } else {
        sendEvent(button.action, button.payload);
      }
    };

    if (['system.shutdown', 'system.restart', 'system.sleep'].includes(button.action)) {
      Alert.alert(
        'Confirm action',
        `Send "${button.label}" to the PC?`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Continue', style: 'destructive', onPress: send },
        ],
      );
      return;
    }
    send();
  }, [customRemotes, sendEvent]);

  const handleToggleEnabled = useCallback((remote: RemoteConfig) => {
    connectionManager.send(MSG.REMOTE_CONFIG_PUSH, { ...remote, enabled: !remote.enabled });
  }, []);

  const activeRemote = useMemo(() => {
    if (activeTabId === 'custom') return null;
    return BUILTIN_REMOTES.find(r => r.id === activeTabId) || null;
  }, [activeTabId]);

  return (
    <View style={styles.root}>
      <View style={styles.tabBarWrapper}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.tabBar}
          contentContainerStyle={styles.tabBarContent}
        >
          {tabs.map(tab => {
            const isActive = activeTabId === tab.id;
            return (
              <TouchableOpacity
                key={tab.id}
                style={[styles.tab, isActive && styles.tabActive]}
                onPress={() => setActiveTabId(tab.id)}
                activeOpacity={0.7}
              >
                {renderIcon(tab.icon, 16, isActive ? Theme.colors.accent : Theme.colors.textTertiary, styles.tabIcon)}
                <Text style={[styles.tabLabel, isActive && styles.tabLabelActive]}>{tab.name}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      <View style={styles.content}>
        {activeTabId === 'custom' ? (
          <CustomHub
            customRemotes={customRemotes}
            onToggleEnabled={handleToggleEnabled}
            onCreateNew={() => router.push('/remote/custom/new' as any)}
          />
        ) : activeRemote ? (
          <ScrollView
            style={styles.gridContainer}
            contentContainerStyle={styles.gridContent}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.remoteHeader}>
              <View>
                <Text style={styles.remoteTitle}>{activeRemote.name}</Text>
                <Text style={styles.remoteSub}>Tap a button to send it to the PC</Text>
              </View>
              <TouchableOpacity
                style={styles.newBtn}
                onPress={() => router.push('/remote/custom/new' as any)}
                activeOpacity={0.7}
              >
                <Text style={styles.newBtnText}>+ New</Text>
              </TouchableOpacity>
            </View>
            <RemoteGrid
              remote={activeRemote}
              onButtonPress={(btn) => handleButtonPress(btn, activeRemote)}
            />
          </ScrollView>
        ) : (
          <View style={styles.empty}>
            <Text style={styles.emptyGlyph}>◈</Text>
            <Text style={styles.emptyText}>Select a category</Text>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Theme.colors.background },
  tabBarWrapper: { flexDirection: 'row', alignItems: 'center' },
  tabBar: { flex: 1 },
  tabBarContent: { paddingHorizontal: Theme.spacing.md, paddingTop: Theme.spacing.md, alignItems: 'center', gap: Theme.spacing.sm },
  tab: { flexDirection: 'row', alignItems: 'center', paddingVertical: Theme.spacing.sm, paddingHorizontal: Theme.spacing.md, borderRadius: Theme.radius.full, gap: Theme.spacing.xs },
  tabActive: { backgroundColor: Theme.colors.accentDim },
  tabIcon: { fontSize: 15 },
  tabLabel: { color: Theme.colors.textTertiary, fontSize: Theme.fontSize.sm, fontWeight: Theme.fontWeight.semiBold },
  tabLabelActive: { color: Theme.colors.accent },
  content: { flex: 1, marginTop: Theme.spacing.md },
  gridContainer: { flex: 1 },
  gridContent: { padding: Theme.spacing.md, paddingBottom: Theme.spacing.xxxl },
  remoteHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: Theme.spacing.md },
  remoteTitle: { color: Theme.colors.textPrimary, fontSize: Theme.fontSize.h3, fontWeight: Theme.fontWeight.semiBold },
  remoteSub: { color: Theme.colors.textTertiary, fontSize: Theme.fontSize.sm, marginTop: 2 },
  newBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: Theme.radius.full, borderWidth: 1, borderColor: Theme.colors.accentBorder, backgroundColor: Theme.colors.accentDim },
  newBtnText: { color: Theme.colors.accent, fontSize: Theme.fontSize.sm, fontWeight: Theme.fontWeight.semiBold },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: Theme.spacing.md },
  emptyGlyph: { fontSize: 40, color: Theme.colors.textTertiary },
  emptyText: { color: Theme.colors.textSecondary, fontSize: Theme.fontSize.body, fontWeight: Theme.fontWeight.medium },
});
