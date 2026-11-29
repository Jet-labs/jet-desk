import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import * as ExpoClipboard from 'expo-clipboard';
import { Clipboard as ClipboardIcon, Download, RefreshCw, Send, Upload } from 'lucide-react-native';

import { useConnectivity } from '../../src/contexts/ConnectivityContext';
import { useSettingsStore } from '../../src/store/settingsStore';
import { Theme } from '../../src/constants/theme';
import { AppButton, SectionHeader } from '../../src/components/ui/primitives';
import { useToast } from '../../src/components/ui/Toast';
import { haptic } from '../../src/utils/haptics';

export default function ClipboardScreen() {
  const {
    status, clipboardContent, clipboardUpdatedAt, setRemoteClipboard, getRemoteClipboard,
  } = useConnectivity();
  const settings = useSettingsStore();
  const toast = useToast();
  const [localText, setLocalText] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status === 'connected') getRemoteClipboard();
  }, [status, getRemoteClipboard]);

  // Opt-in mirror: keep the phone clipboard aligned with the PC clipboard.
  useEffect(() => {
    if (!settings.clipboardAutoSync) return;
    if (!clipboardContent) return;
    ExpoClipboard.setStringAsync(clipboardContent).catch(() => { /* phone clipboard unavailable */ });
  }, [clipboardContent, settings.clipboardAutoSync]);

  const copyFromRemote = useCallback(async () => {
    if (!clipboardContent) { toast.show('The PC clipboard is empty'); return; }
    await ExpoClipboard.setStringAsync(clipboardContent);
    haptic('success');
    toast.show('Copied the PC clipboard to this phone', 'success');
  }, [clipboardContent, toast]);

  const pushToRemote = useCallback(async (text: string, label: string) => {
    if (!text.trim()) { toast.show('Nothing to send'); return; }
    setBusy(true);
    const ok = setRemoteClipboard(text);
    setTimeout(() => {
      setBusy(false);
      if (ok) {
        haptic('success');
        toast.show(label, 'success');
        setTimeout(() => getRemoteClipboard(), 450);
      } else {
        toast.show('Not connected', 'error');
      }
    }, 250);
  }, [getRemoteClipboard, setRemoteClipboard, toast]);

  const pasteFromPhone = useCallback(async () => {
    const text = await ExpoClipboard.getStringAsync();
    setLocalText(text || '');
    haptic('light');
  }, []);

  const sendPhoneClipboard = useCallback(async () => {
    const text = await ExpoClipboard.getStringAsync();
    if (!text) { toast.show('The phone clipboard is empty'); return; }
    await pushToRemote(text, 'Phone clipboard sent to PC');
  }, [pushToRemote, toast]);

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.header}>
        <View style={styles.iconWrap}><ClipboardIcon size={22} color={Theme.colors.accent} /></View>
        <View>
          <Text style={styles.eyebrow}>CLIPBOARD BRIDGE</Text>
          <Text style={styles.title}>Two-way text sync</Text>
        </View>
      </View>
      <Text style={styles.subtitle}>
        The PC watches the Windows clipboard natively and only reads it when the sequence number changes.
      </Text>

      <SectionHeader title="Currently on PC" action="Refresh" onAction={() => getRemoteClipboard()} />
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Text style={styles.cardMeta}>
            {clipboardUpdatedAt ? `Updated ${new Date(clipboardUpdatedAt).toLocaleTimeString()}` : 'Waiting for clipboard data'}
          </Text>
          <TouchableOpacity onPress={() => getRemoteClipboard()} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <RefreshCw size={15} color={Theme.colors.textTertiary} />
          </TouchableOpacity>
        </View>
        <View style={styles.preview}>
          <Text style={clipboardContent ? styles.previewText : styles.previewEmpty} numberOfLines={10}>
            {clipboardContent || 'The PC clipboard is empty or not readable yet.'}
          </Text>
        </View>
        <AppButton
          label="Copy to this phone"
          icon={Download}
          variant="primary"
          onPress={copyFromRemote}
          disabled={!clipboardContent}
          fullWidth
        />
      </View>

      <SectionHeader title="Send to PC" action="Paste phone clipboard" onAction={pasteFromPhone} />
      <View style={styles.card}>
        <TextInput
          style={styles.input}
          placeholder="Type or paste text here…"
          placeholderTextColor={Theme.colors.textTertiary}
          multiline
          value={localText}
          onChangeText={setLocalText}
          textAlignVertical="top"
          selectionColor={Theme.colors.accent}
        />
        <View style={styles.row}>
          <AppButton
            label="Send text"
            icon={Upload}
            variant="primary"
            onPress={() => pushToRemote(localText, 'Text copied to the PC clipboard')}
            disabled={!localText.trim() || busy}
            style={{ flex: 1 }}
          />
          <AppButton
            label="Send phone clipboard"
            icon={Send}
            onPress={sendPhoneClipboard}
            disabled={busy}
            style={{ flex: 1 }}
          />
        </View>
      </View>

      <SectionHeader title="Automation" />
      <View style={styles.card}>
        <View style={styles.toggleRow}>
          <View style={styles.toggleText}>
            <Text style={styles.toggleLabel}>Clipboard auto-sync</Text>
            <Text style={styles.toggleHint}>
              When enabled, text copied on the PC is written to this phone's clipboard automatically. Leave it off for sensitive text.
            </Text>
          </View>
          <Switch
            value={settings.clipboardAutoSync}
            onValueChange={(next) => { haptic('selection'); settings.patch({ clipboardAutoSync: next }); }}
            trackColor={{ false: Theme.colors.surfaceElevated, true: Theme.colors.accentMuted }}
            thumbColor={settings.clipboardAutoSync ? Theme.colors.accent : Theme.colors.textSecondary}
          />
        </View>
        <Text style={styles.note}>
          The daemon caps clipboard payloads at 256 KiB. Large images or files are intentionally not transferred.
        </Text>
      </View>

      {status !== 'connected' && (
        <Text style={styles.offline}>Reconnect to the PC to exchange clipboard text.</Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Theme.colors.background },
  content: { padding: Theme.spacing.md, paddingBottom: Theme.spacing.xxl },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: Theme.spacing.sm },
  iconWrap: {
    width: 46, height: 46, borderRadius: Theme.radius.lg, backgroundColor: Theme.colors.accentDim,
    borderWidth: 1, borderColor: Theme.colors.accentBorder, alignItems: 'center', justifyContent: 'center',
  },
  eyebrow: { color: Theme.colors.textTertiary, fontSize: 10, fontWeight: Theme.fontWeight.bold, letterSpacing: 1.5 },
  title: { color: Theme.colors.textPrimary, fontSize: 22, fontWeight: Theme.fontWeight.bold, letterSpacing: -0.4, marginTop: 2 },
  subtitle: { color: Theme.colors.textTertiary, fontSize: Theme.fontSize.sm, lineHeight: 19, marginBottom: Theme.spacing.md },
  card: {
    backgroundColor: Theme.colors.surface, borderWidth: 1, borderColor: Theme.colors.border,
    borderRadius: Theme.radius.xl, padding: Theme.spacing.md, gap: Theme.spacing.sm,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardMeta: { color: Theme.colors.textTertiary, fontSize: 11 },
  preview: {
    minHeight: 110, backgroundColor: Theme.colors.surfaceElevated, borderRadius: Theme.radius.md,
    borderWidth: 1, borderColor: Theme.colors.borderSubtle, padding: Theme.spacing.md,
  },
  previewText: { color: Theme.colors.textPrimary, fontSize: Theme.fontSize.sm, lineHeight: 20 },
  previewEmpty: { color: Theme.colors.textTertiary, fontSize: Theme.fontSize.sm, fontStyle: 'italic' },
  input: {
    minHeight: 120, backgroundColor: Theme.colors.surfaceElevated, borderRadius: Theme.radius.md,
    borderWidth: 1, borderColor: Theme.colors.borderSubtle, padding: Theme.spacing.md,
    color: Theme.colors.textPrimary, fontSize: Theme.fontSize.sm, lineHeight: 20,
  },
  row: { flexDirection: 'row', gap: Theme.spacing.sm },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  toggleText: { flex: 1 },
  toggleLabel: { color: Theme.colors.textPrimary, fontSize: Theme.fontSize.sm, fontWeight: Theme.fontWeight.medium },
  toggleHint: { color: Theme.colors.textTertiary, fontSize: 11, lineHeight: 16, marginTop: 2 },
  note: { color: Theme.colors.textDisabled, fontSize: 11, lineHeight: 16 },
  offline: { color: Theme.colors.warning, fontSize: Theme.fontSize.sm, textAlign: 'center', marginTop: Theme.spacing.xl },
});
