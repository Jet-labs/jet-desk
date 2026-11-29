import React, { useCallback, useEffect, useRef } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
  Maximize, Music, Pause, Play, SkipBack, SkipForward, Square, Volume1, Volume2, VolumeX,
} from 'lucide-react-native';

import { useConnectivity } from '../../src/contexts/ConnectivityContext';
import { MSG } from '../../src/network/protocol';
import { Theme } from '../../src/constants/theme';
import { useToast } from '../../src/components/ui/Toast';
import { haptic } from '../../src/utils/haptics';

function HoldButton({
  onTap, children, style,
}: { onTap: () => void; children: React.ReactNode; style?: any }) {
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const interval = useRef<ReturnType<typeof setInterval> | null>(null);

  const start = useCallback(() => {
    haptic('light');
    onTap();
    timeout.current = setTimeout(() => { interval.current = setInterval(onTap, 90); }, 400);
  }, [onTap]);

  const stop = useCallback(() => {
    if (timeout.current) { clearTimeout(timeout.current); timeout.current = null; }
    if (interval.current) { clearInterval(interval.current); interval.current = null; }
  }, []);

  useEffect(() => stop, [stop]);

  return (
    <TouchableOpacity style={style} onPressIn={start} onPressOut={stop} activeOpacity={0.6}>
      {children}
    </TouchableOpacity>
  );
}

export default function MediaScreen() {
  const { sendEvent, status } = useConnectivity();
  const toast = useToast();

  const send = useCallback((type: string, label: string) => {
    if (sendEvent(type, {})) {
      haptic('light');
      toast.show(label);
    } else {
      toast.show('Not connected', 'error');
    }
  }, [sendEvent, toast]);

  const key = useCallback((keyName: string, label?: string) => {
    if (sendEvent(MSG.KEY_TAP, { key: keyName })) {
      haptic('light');
      if (label) toast.show(label);
    } else {
      toast.show('Not connected', 'error');
    }
  }, [sendEvent, toast]);

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={styles.headerIcon}><Music size={20} color={Theme.colors.accent} /></View>
        <View>
          <Text style={styles.eyebrow}>MEDIA CONTROLS</Text>
          <Text style={styles.title}>Now playing on the PC</Text>
        </View>
      </View>
      <Text style={styles.subtitle}>
        Works with Spotify, browsers, VLC, Windows Media Player and any app that listens for media keys.
      </Text>

      <View style={styles.volumeStrip}>
        <HoldButton style={styles.volumeBtn} onTap={() => key('volume_down')}>
          <Volume1 size={22} color={Theme.colors.textSecondary} />
          <Text style={styles.volumeLabel}>Vol −</Text>
          <Text style={styles.holdHint}>hold</Text>
        </HoldButton>
        <HoldButton style={[styles.volumeBtn, styles.muteBtn]} onTap={() => key('volume_mute', 'Muted')}>
          <VolumeX size={24} color={Theme.colors.textSecondary} />
          <Text style={styles.volumeLabel}>Mute</Text>
        </HoldButton>
        <HoldButton style={styles.volumeBtn} onTap={() => key('volume_up')}>
          <Volume2 size={22} color={Theme.colors.textSecondary} />
          <Text style={styles.volumeLabel}>Vol +</Text>
          <Text style={styles.holdHint}>hold</Text>
        </HoldButton>
      </View>

      <View style={styles.transport}>
        <TouchableOpacity style={styles.sideBtn} onPress={() => key('media_prev', 'Previous track')} activeOpacity={0.6}>
          <SkipBack size={28} color={Theme.colors.textSecondary} />
        </TouchableOpacity>
        <TouchableOpacity style={styles.playBtn} onPress={() => key('media_play_pause')} activeOpacity={0.75}>
          <Play size={46} color="#171717" fill="#171717" strokeWidth={0} />
        </TouchableOpacity>
        <TouchableOpacity style={styles.sideBtn} onPress={() => key('media_next', 'Next track')} activeOpacity={0.6}>
          <SkipForward size={28} color={Theme.colors.textSecondary} />
        </TouchableOpacity>
      </View>

      <View style={styles.secondaryRow}>
        <TouchableOpacity style={styles.secondaryBtn} onPress={() => key('media_stop', 'Stopped')} activeOpacity={0.65}>
          <Square size={18} color={Theme.colors.textSecondary} />
          <Text style={styles.secondaryLabel}>Stop</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.secondaryBtn} onPress={() => key('f11', 'Toggled fullscreen')} activeOpacity={0.65}>
          <Maximize size={18} color={Theme.colors.textSecondary} />
          <Text style={styles.secondaryLabel}>Fullscreen</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.secondaryBtn} onPress={() => key('space', 'Play / pause')} activeOpacity={0.65}>
          <Pause size={18} color={Theme.colors.textSecondary} />
          <Text style={styles.secondaryLabel}>Play / pause</Text>
        </TouchableOpacity>
      </View>

      {status !== 'connected' && (
        <Text style={styles.offline}>Reconnect to the PC to use media controls.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Theme.colors.background, padding: Theme.spacing.lg, justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerIcon: {
    width: 46, height: 46, borderRadius: Theme.radius.lg, backgroundColor: Theme.colors.accentDim,
    borderWidth: 1, borderColor: Theme.colors.accentBorder, alignItems: 'center', justifyContent: 'center',
  },
  eyebrow: { color: Theme.colors.textTertiary, fontSize: 10, fontWeight: Theme.fontWeight.bold, letterSpacing: 1.5 },
  title: { color: Theme.colors.textPrimary, fontSize: 22, fontWeight: Theme.fontWeight.bold, letterSpacing: -0.4, marginTop: 2 },
  subtitle: { color: Theme.colors.textTertiary, fontSize: Theme.fontSize.sm, lineHeight: 19, marginTop: Theme.spacing.md, marginBottom: Theme.spacing.xl },
  volumeStrip: { flexDirection: 'row', gap: Theme.spacing.sm },
  volumeBtn: {
    flex: 1, height: 76, backgroundColor: Theme.colors.surface, borderRadius: Theme.radius.lg,
    borderWidth: 1, borderColor: Theme.colors.border, justifyContent: 'center', alignItems: 'center', gap: 4,
  },
  muteBtn: { flex: 0.8 },
  volumeLabel: { color: Theme.colors.textSecondary, fontSize: 12, fontWeight: Theme.fontWeight.semiBold },
  holdHint: { color: Theme.colors.textDisabled, fontSize: 9, textTransform: 'uppercase', letterSpacing: 0.8 },
  transport: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Theme.spacing.lg, marginVertical: Theme.spacing.xxl },
  sideBtn: {
    width: 76, height: 76, backgroundColor: Theme.colors.surface, borderRadius: Theme.radius.full,
    borderWidth: 1, borderColor: Theme.colors.border, justifyContent: 'center', alignItems: 'center',
  },
  playBtn: {
    width: 118, height: 118, backgroundColor: Theme.colors.accent, borderRadius: Theme.radius.full,
    justifyContent: 'center', alignItems: 'center', ...Theme.shadow.accent,
  },
  secondaryRow: { flexDirection: 'row', gap: Theme.spacing.sm },
  secondaryBtn: {
    flex: 1, height: 58, backgroundColor: Theme.colors.surface, borderRadius: Theme.radius.lg,
    borderWidth: 1, borderColor: Theme.colors.border, flexDirection: 'row', justifyContent: 'center',
    alignItems: 'center', gap: 8, paddingHorizontal: 6,
  },
  secondaryLabel: { color: Theme.colors.textSecondary, fontSize: 12, fontWeight: Theme.fontWeight.semiBold },
  offline: { color: Theme.colors.warning, fontSize: Theme.fontSize.sm, textAlign: 'center', marginTop: Theme.spacing.xl },
});
