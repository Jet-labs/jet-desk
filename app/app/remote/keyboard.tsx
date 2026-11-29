import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput,
  TouchableOpacity, View,
} from 'react-native';
import * as ExpoClipboard from 'expo-clipboard';
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CornerDownLeft, Delete, Eraser,
  Send, Space, TextCursorInput, ClipboardPaste,
} from 'lucide-react-native';

import { useConnectivity } from '../../src/contexts/ConnectivityContext';
import { MSG } from '../../src/network/protocol';
import { Theme } from '../../src/constants/theme';
import { ModifierRow } from '../../src/components/CommandCenter/ModifierRow';
import { useToast } from '../../src/components/ui/Toast';
import { haptic } from '../../src/utils/haptics';

const SHORTCUTS: Array<{ label: string; keys: string[]; wide?: boolean }> = [
  { label: 'Copy', keys: ['ctrl', 'c'] },
  { label: 'Paste', keys: ['ctrl', 'v'] },
  { label: 'Cut', keys: ['ctrl', 'x'] },
  { label: 'Undo', keys: ['ctrl', 'z'] },
  { label: 'Redo', keys: ['ctrl', 'y'] },
  { label: 'Select all', keys: ['ctrl', 'a'] },
  { label: 'Save', keys: ['ctrl', 's'] },
  { label: 'Find', keys: ['ctrl', 'f'] },
  { label: 'Alt + Tab', keys: ['alt', 'tab'] },
  { label: 'Close app', keys: ['alt', 'f4'] },
  { label: 'Show desktop', keys: ['lwin', 'd'] },
  { label: 'File explorer', keys: ['lwin', 'e'] },
  { label: 'Lock PC', keys: ['lwin', 'l'] },
  { label: 'Task view', keys: ['lwin', 'tab'] },
  { label: 'Refresh', keys: ['f5'] },
  { label: 'Fullscreen', keys: ['f11'] },
];

const FUNCTION_KEYS = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12'];

export default function KeyboardScreen() {
  const { sendEvent, status } = useConnectivity();
  const toast = useToast();
  const [text, setText] = useState('');
  const inputRef = useRef<TextInput>(null);

  const tap = useCallback((key: string, modifiers: string[] = []) => {
    sendEvent(MSG.KEY_TAP, { key, modifiers });
    haptic('light');
  }, [sendEvent]);

  const down = useCallback((key: string) => { sendEvent(MSG.KEY_DOWN, { key }); }, [sendEvent]);
  const up = useCallback((key: string) => { sendEvent(MSG.KEY_UP, { key }); }, [sendEvent]);

  const sendText = useCallback((withEnter = false) => {
    if (!text) return;
    if (sendEvent(MSG.KEY_TYPE, { text })) {
      if (withEnter) setTimeout(() => sendEvent(MSG.KEY_TAP, { key: 'enter' }), 30);
      setText('');
      haptic('success');
      toast.show(withEnter ? 'Sent text + Enter' : 'Text sent', 'success');
    } else {
      toast.show('Not connected', 'error');
    }
  }, [sendEvent, text, toast]);

  const pasteAndSend = useCallback(async () => {
    try {
      const clipboard = await ExpoClipboard.getStringAsync();
      if (!clipboard) { toast.show('Phone clipboard is empty'); return; }
      setText(clipboard);
      if (sendEvent(MSG.KEY_TYPE, { text: clipboard })) {
        haptic('success');
        toast.show('Clipboard sent to PC', 'success');
      }
    } catch (error) {
      toast.show('Could not read the phone clipboard', 'error');
    }
  }, [sendEvent, toast]);

  if (status !== 'connected') {
    return (
      <View style={styles.disconnected}>
        <TextCursorInput size={40} color={Theme.colors.textDisabled} strokeWidth={1.4} />
        <Text style={styles.disconnectedTitle}>Keyboard unavailable</Text>
        <Text style={styles.disconnectedBody}>Reconnect to the PC to send keystrokes.</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.hero}>
          <Text style={styles.eyebrow}>REMOTE KEYBOARD</Text>
          <Text style={styles.title}>Type to your PC</Text>
          <Text style={styles.subtitle}>Text is sent as Unicode keystrokes. Use the phone keyboard, paste, or shortcuts below.</Text>
        </View>

        <View style={styles.composer}>
          <TextInput
            ref={inputRef}
            style={styles.input}
            value={text}
            onChangeText={setText}
            placeholder="Type here, then send…"
            placeholderTextColor={Theme.colors.textTertiary}
            multiline
            autoCorrect={false}
            autoCapitalize="sentences"
            selectionColor={Theme.colors.accent}
            textAlignVertical="top"
          />
          <View style={styles.composerActions}>
            <TouchableOpacity style={styles.ghostBtn} onPress={pasteAndSend} activeOpacity={0.7}>
              <ClipboardPaste size={16} color={Theme.colors.textSecondary} />
              <Text style={styles.ghostText}>Paste</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.ghostBtn} onPress={() => setText('')} activeOpacity={0.7}>
              <Eraser size={16} color={Theme.colors.textSecondary} />
              <Text style={styles.ghostText}>Clear</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.sendBtn, !text && styles.disabled]}
              onPress={() => sendText(false)}
              disabled={!text}
              activeOpacity={0.75}
            >
              <Send size={16} color="#0f0f0f" />
              <Text style={styles.sendText}>Send</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.sendBtn, styles.sendEnter, !text && styles.disabled]}
              onPress={() => sendText(true)}
              disabled={!text}
              activeOpacity={0.75}
            >
              <CornerDownLeft size={16} color={Theme.colors.accent} />
              <Text style={[styles.sendText, { color: Theme.colors.accent }]}>+ Enter</Text>
            </TouchableOpacity>
          </View>
        </View>

        <Text style={styles.sectionLabel}>MODIFIERS</Text>
        <ModifierRow onKeyTap={tap} onKeyDown={down} onKeyUp={up} />

        <Text style={styles.sectionLabel}>KEYS</Text>
        <View style={styles.keyGrid}>
          <RepeatKey label="⌫" icon={Delete} onTap={() => tap('backspace')} />
          <Key label="Tab" onPress={() => tap('tab')} />
          <Key label="Esc" onPress={() => tap('escape')} />
          <Key label="Enter" icon={CornerDownLeft} onPress={() => tap('enter')} />
          <Key label="Space" icon={Space} onPress={() => tap('space')} />
          <Key label="Del" onPress={() => tap('delete')} />
          <Key label="Home" onPress={() => tap('home')} />
          <Key label="End" onPress={() => tap('end')} />
        </View>

        <Text style={styles.sectionLabel}>ARROWS</Text>
        <View style={styles.arrowPad}>
          <View style={styles.arrowRow}>
            <View style={styles.arrowSpacer} />
            <RepeatKey label="" icon={ArrowUp} onTap={() => tap('up')} />
            <View style={styles.arrowSpacer} />
          </View>
          <View style={styles.arrowRow}>
            <RepeatKey label="" icon={ArrowLeft} onTap={() => tap('left')} />
            <RepeatKey label="" icon={ArrowDown} onTap={() => tap('down')} />
            <RepeatKey label="" icon={ArrowRight} onTap={() => tap('right')} />
          </View>
        </View>

        <Text style={[styles.sectionLabel, { marginTop: Theme.spacing.lg }]}>SHORTCUTS</Text>
        <View style={styles.shortcutGrid}>
          {SHORTCUTS.map(shortcut => (
            <TouchableOpacity
              key={shortcut.label}
              style={styles.shortcut}
              onPress={() => {
                sendEvent(MSG.KEY_SHORTCUT, { keys: shortcut.keys });
                haptic('light');
              }}
              activeOpacity={0.65}
            >
              <Text style={styles.shortcutLabel}>{shortcut.label}</Text>
              <Text style={styles.shortcutKeys}>{shortcut.keys.join(' + ')}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={[styles.sectionLabel, { marginTop: Theme.spacing.lg }]}>FUNCTION KEYS</Text>
        <View style={styles.fnRow}>
          {FUNCTION_KEYS.map(key => (
            <TouchableOpacity key={key} style={styles.fnKey} onPress={() => tap(key)} activeOpacity={0.6}>
              <Text style={styles.fnKeyText}>{key.toUpperCase()}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.hint}>
          Tip: the modifier row holds Ctrl/Alt/Win for key taps such as Esc, Tab and arrows. Use the shortcut buttons for combinations like Ctrl+C. Plain text in the composer is typed without modifiers.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Key({ label, icon: Icon, onPress }: { label: string; icon?: any; onPress: () => void }) {
  return (
    <TouchableOpacity style={styles.key} onPress={onPress} activeOpacity={0.6}>
      {Icon ? <Icon size={18} color={Theme.colors.textSecondary} /> : <Text style={styles.keyText}>{label}</Text>}
      {Icon ? <Text style={styles.keySub}>{label}</Text> : null}
    </TouchableOpacity>
  );
}

function RepeatKey({ label, icon: Icon, onTap }: { label: string; icon: any; onTap: () => void }) {
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const interval = useRef<ReturnType<typeof setInterval> | null>(null);

  const start = useCallback(() => {
    haptic('light');
    onTap();
    timeout.current = setTimeout(() => {
      interval.current = setInterval(onTap, 70);
    }, 350);
  }, [onTap]);

  const stop = useCallback(() => {
    if (timeout.current) { clearTimeout(timeout.current); timeout.current = null; }
    if (interval.current) { clearInterval(interval.current); interval.current = null; }
  }, []);

  useEffect(() => stop, [stop]);

  return (
    <TouchableOpacity
      style={styles.key}
      onPressIn={start}
      onPressOut={stop}
      activeOpacity={0.6}
    >
      <Icon size={20} color={Theme.colors.textSecondary} />
      {label ? <Text style={styles.keySub}>{label}</Text> : null}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Theme.colors.background },
  scroll: { flex: 1 },
  content: { padding: Theme.spacing.md, paddingBottom: Theme.spacing.xxl },
  hero: { marginBottom: Theme.spacing.md },
  eyebrow: { color: Theme.colors.textTertiary, fontSize: 10, fontWeight: Theme.fontWeight.bold, letterSpacing: 1.5 },
  title: { color: Theme.colors.textPrimary, fontSize: 24, fontWeight: Theme.fontWeight.bold, letterSpacing: -0.5, marginTop: 3 },
  subtitle: { color: Theme.colors.textTertiary, fontSize: Theme.fontSize.sm, lineHeight: 19, marginTop: 4 },
  composer: {
    backgroundColor: Theme.colors.surface, borderWidth: 1, borderColor: Theme.colors.border,
    borderRadius: Theme.radius.xl, padding: Theme.spacing.md, gap: Theme.spacing.sm,
  },
  input: {
    minHeight: 96, maxHeight: 180, color: Theme.colors.textPrimary, fontSize: Theme.fontSize.body,
    lineHeight: 22, padding: 0,
  },
  composerActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  ghostBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, height: 36,
    borderRadius: Theme.radius.md, backgroundColor: Theme.colors.surfaceElevated,
    borderWidth: 1, borderColor: Theme.colors.border,
  },
  ghostText: { color: Theme.colors.textSecondary, fontSize: 12, fontWeight: Theme.fontWeight.medium },
  sendBtn: {
    marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 6, height: 38,
    paddingHorizontal: 16, borderRadius: Theme.radius.full, backgroundColor: Theme.colors.accent,
  },
  sendEnter: { backgroundColor: Theme.colors.accentDim, borderWidth: 1, borderColor: Theme.colors.accentBorder, marginLeft: 0 },
  sendText: { color: '#0f0f0f', fontSize: 13, fontWeight: Theme.fontWeight.bold },
  disabled: { opacity: 0.35 },
  sectionLabel: {
    color: Theme.colors.textTertiary, fontSize: 10, fontWeight: Theme.fontWeight.bold,
    letterSpacing: 1.4, marginTop: Theme.spacing.lg, marginBottom: Theme.spacing.sm,
  },
  keyGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  key: {
    flexGrow: 1, minWidth: 72, height: 56, backgroundColor: Theme.colors.surface,
    borderWidth: 1, borderColor: Theme.colors.border, borderRadius: Theme.radius.md,
    alignItems: 'center', justifyContent: 'center', gap: 2, paddingHorizontal: 8,
  },
  keyText: { color: Theme.colors.textPrimary, fontSize: 14, fontWeight: Theme.fontWeight.medium },
  keySub: { color: Theme.colors.textTertiary, fontSize: 9, letterSpacing: 0.6, textTransform: 'uppercase' },
  arrowPad: { alignItems: 'center', gap: 8 },
  arrowRow: { flexDirection: 'row', gap: 8 },
  arrowSpacer: { width: 72, height: 56 },
  shortcutGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  shortcut: {
    flexGrow: 1, minWidth: 140, backgroundColor: Theme.colors.surface, borderWidth: 1,
    borderColor: Theme.colors.border, borderRadius: Theme.radius.md, padding: 10, gap: 2,
  },
  shortcutLabel: { color: Theme.colors.textPrimary, fontSize: 13, fontWeight: Theme.fontWeight.medium },
  shortcutKeys: { color: Theme.colors.textTertiary, fontSize: 10, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
  fnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  fnKey: {
    flexGrow: 1, minWidth: 48, height: 40, alignItems: 'center', justifyContent: 'center',
    backgroundColor: Theme.colors.surface, borderWidth: 1, borderColor: Theme.colors.border,
    borderRadius: Theme.radius.sm,
  },
  fnKeyText: { color: Theme.colors.textSecondary, fontSize: 11, fontWeight: Theme.fontWeight.semiBold },
  hint: { color: Theme.colors.textDisabled, fontSize: 11, lineHeight: 16, marginTop: Theme.spacing.lg, textAlign: 'center' },
  disconnected: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: Theme.spacing.xl, backgroundColor: Theme.colors.background },
  disconnectedTitle: { color: Theme.colors.textSecondary, fontSize: Theme.fontSize.h3, fontWeight: Theme.fontWeight.semiBold },
  disconnectedBody: { color: Theme.colors.textTertiary, fontSize: Theme.fontSize.sm, textAlign: 'center' },
});
