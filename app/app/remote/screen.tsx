import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, LayoutChangeEvent, Pressable, StyleSheet, Text, TouchableOpacity, View,
} from 'react-native';
import { Image } from 'expo-image';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  Cast, Eye, Monitor, MousePointerClick, Play, Settings2, Square,
} from 'lucide-react-native';

import { useConnectivity } from '../../src/contexts/ConnectivityContext';
import { useSettingsStore } from '../../src/store/settingsStore';
import { connectionManager } from '../../src/network/ConnectionManager';
import { MSG } from '../../src/network/protocol';
import { Theme } from '../../src/constants/theme';
import { useToast } from '../../src/components/ui/Toast';
import { haptic } from '../../src/utils/haptics';

interface LayoutSize { width: number; height: number }

export default function ScreenScreen() {
  const router = useRouter();
  const {
    status, currentFrame, screenMeta, startScreenStream, stopScreenStream,
    openProjectionSettings, latencyMs,
  } = useConnectivity();
  const settings = useSettingsStore();
  const { show: showToast } = useToast();

  const [streaming, setStreaming] = useState(false);
  const [tapToClick, setTapToClick] = useState(true);
  const [layout, setLayout] = useState<LayoutSize>({ width: 0, height: 0 });
  const [waiting, setWaiting] = useState(false);
  const waitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const streamingRef = useRef(false);
  const longPressRef = useRef(false);

  useEffect(() => { streamingRef.current = streaming; }, [streaming]);

  const clearWait = useCallback(() => {
    if (waitTimer.current) { clearTimeout(waitTimer.current); waitTimer.current = null; }
    setWaiting(false);
  }, []);

  const stop = useCallback(() => {
    stopScreenStream();
    setStreaming(false);
    clearWait();
  }, [clearWait, stopScreenStream]);

  const start = useCallback(() => {
    if (status !== 'connected') { showToast('Reconnect to the PC first', 'error'); return; }
    const ok = startScreenStream(settings.screenFps, settings.screenQuality, settings.screenScale);
    if (!ok) { showToast('Could not start the stream', 'error'); return; }
    setStreaming(true);
    setWaiting(true);
    haptic('medium');
    if (waitTimer.current) clearTimeout(waitTimer.current);
    waitTimer.current = setTimeout(() => {
      setWaiting(false);
      showToast('No frames yet. Check that the PC display is active.', 'error');
    }, 8000);
  }, [settings.screenFps, settings.screenQuality, settings.screenScale, startScreenStream, status, showToast]);

  useEffect(() => {
    if (currentFrame) clearWait();
  }, [currentFrame, clearWait]);

  // Screen mirroring should not dim/lock the phone while the user is watching
  // or controlling the desktop.
  useEffect(() => {
    const keepAwake = streaming || settings.keepScreenAwake;
    if (keepAwake) {
      void activateKeepAwakeAsync('jetdesk-screen').catch(() => { /* unsupported */ });
    } else {
      void deactivateKeepAwake('jetdesk-screen').catch(() => { /* ignore */ });
    }
    return () => {
      void deactivateKeepAwake('jetdesk-screen').catch(() => { /* ignore */ });
    };
  }, [streaming, settings.keepScreenAwake]);

  useEffect(() => {
    const unsubscribe = connectionManager.on(MSG.ERROR, (msg: any) => {
      if (msg.payload?.code === 'SCREEN_UNAVAILABLE') {
        setStreaming(false);
        clearWait();
        showToast(msg.payload.message || 'Screen capture failed', 'error');
      }
    });
    return unsubscribe;
  }, [clearWait, showToast]);

  // Stop the stream when leaving the screen; tabs stay mounted otherwise.
  useFocusEffect(useCallback(() => {
    return () => {
      if (streamingRef.current) {
        stopScreenStream();
        setStreaming(false);
      }
    };
  }, [stopScreenStream]));

  useEffect(() => {
    if (status !== 'connected' && streaming) {
      setStreaming(false);
      clearWait();
    }
  }, [status, streaming, clearWait]);

  useEffect(() => () => {
    if (waitTimer.current) clearTimeout(waitTimer.current);
    stopScreenStream();
  }, [stopScreenStream]);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setLayout({ width, height });
  }, []);

  const handleTap = useCallback((event: any) => {
    if (longPressRef.current) { longPressRef.current = false; return; }
    if (!screenMeta || !tapToClick) return;
    const { locationX, locationY } = event.nativeEvent;
    const sourceW = screenMeta.sourceWidth || screenMeta.width;
    const sourceH = screenMeta.sourceHeight || screenMeta.height;
    if (!layout.width || !layout.height || !sourceW || !sourceH) return;

    const scale = Math.min(layout.width / sourceW, layout.height / sourceH);
    const displayW = sourceW * scale;
    const displayH = sourceH * scale;
    const offsetX = (layout.width - displayW) / 2;
    const offsetY = (layout.height - displayH) / 2;
    const insideX = locationX - offsetX;
    const insideY = locationY - offsetY;
    if (insideX < 0 || insideY < 0 || insideX > displayW || insideY > displayH) return;

    const x = Math.round((insideX / displayW) * sourceW);
    const y = Math.round((insideY / displayH) * sourceH);
    connectionManager.send(MSG.MOUSE_MOVE_ABS, { x, y });
    setTimeout(() => connectionManager.send(MSG.MOUSE_CLICK, { button: 'left' }), 18);
    haptic('light');
  }, [layout.height, layout.width, screenMeta, tapToClick]);

  const handleLongPress = useCallback((event: any) => {
    longPressRef.current = true;
    if (!screenMeta || !tapToClick) return;
    const { locationX, locationY } = event.nativeEvent;
    const sourceW = screenMeta.sourceWidth || screenMeta.width;
    const sourceH = screenMeta.sourceHeight || screenMeta.height;
    const scale = Math.min(layout.width / sourceW, layout.height / sourceH);
    const displayW = sourceW * scale;
    const displayH = sourceH * scale;
    const offsetX = (layout.width - displayW) / 2;
    const offsetY = (layout.height - displayH) / 2;
    const insideX = locationX - offsetX;
    const insideY = locationY - offsetY;
    if (insideX < 0 || insideY < 0 || insideX > displayW || insideY > displayH) return;
    connectionManager.send(MSG.MOUSE_MOVE_ABS, {
      x: Math.round((insideX / displayW) * sourceW),
      y: Math.round((insideY / displayH) * sourceH),
    });
    setTimeout(() => connectionManager.send(MSG.MOUSE_CLICK, { button: 'right' }), 18);
    haptic('medium');
  }, [layout.height, layout.width, screenMeta, tapToClick]);

  const aspect = screenMeta ? (screenMeta.sourceWidth || 16) / (screenMeta.sourceHeight || 9) : 16 / 9;
  const metaLabel = useMemo(() => {
    if (!screenMeta) return '—';
    return `${screenMeta.sourceWidth}×${screenMeta.sourceHeight} · ${screenMeta.format.toUpperCase()} · ${screenMeta.captureMs} ms`;
  }, [screenMeta]);

  if (status !== 'connected') {
    return (
      <View style={styles.center}>
        <Monitor size={44} color={Theme.colors.textDisabled} strokeWidth={1.4} />
        <Text style={styles.centerTitle}>Screen offline</Text>
        <Text style={styles.centerBody}>Reconnect to the PC to start a live session.</Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.toolbar}>
        <View style={styles.toolbarText}>
          <Text style={styles.eyebrow}>LIVE SCREEN</Text>
          <Text style={styles.statusText}>
            {streaming ? (waiting ? 'Starting…' : `${settings.screenFps} fps · ${settings.screenQuality}% · ${latencyMs ?? '—'} ms`) : 'Paused'}
          </Text>
        </View>
        <TouchableOpacity
          style={[styles.toolBtn, streaming && styles.toolBtnActive]}
          onPress={streaming ? stop : start}
          activeOpacity={0.7}
        >
          {streaming ? <Square size={15} color={Theme.colors.accent} /> : <Play size={15} color={Theme.colors.accent} />}
          <Text style={styles.toolBtnText}>{streaming ? 'Stop' : 'Start'}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.iconBtn, tapToClick && styles.iconBtnActive]}
          onPress={() => { setTapToClick(v => !v); haptic('selection'); }}
          activeOpacity={0.7}
          accessibilityLabel="Toggle tap to click"
        >
          <MousePointerClick size={16} color={tapToClick ? Theme.colors.accent : Theme.colors.textSecondary} />
        </TouchableOpacity>
        <TouchableOpacity style={styles.iconBtn} onPress={() => router.replace('/remote/settings' as any)} activeOpacity={0.7}>
          <Settings2 size={16} color={Theme.colors.textSecondary} />
        </TouchableOpacity>
      </View>

      <View style={styles.stage} onLayout={onLayout}>
        {streaming && currentFrame ? (
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={handleTap}
            onLongPress={handleLongPress}
            delayLongPress={420}
          >
            <Image
              source={{ uri: currentFrame }}
              style={styles.image}
              contentFit="contain"
              cachePolicy="none"
              transition={0}
              recyclingKey="jetdesk-screen"
            />
          </Pressable>
        ) : (
          <View style={styles.idle}>
            {streaming ? <ActivityIndicator color={Theme.colors.accent} size="large" /> : <Eye size={44} color={Theme.colors.textDisabled} strokeWidth={1.3} />}
            <Text style={styles.idleTitle}>{streaming ? 'Waiting for first frame' : 'Screen mirror is paused'}</Text>
            <Text style={styles.idleBody}>
              {streaming ? 'The PC is capturing the display. This usually takes under a second.' : 'Start the stream to view and control the PC display. Tap the image to click; long-press for right-click.'}
            </Text>
            {!streaming && (
              <TouchableOpacity style={styles.startBtn} onPress={start} activeOpacity={0.75}>
                <Monitor size={18} color="#0f0f0f" />
                <Text style={styles.startText}>Start stream</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>

      <View style={styles.footer}>
        <Text style={styles.meta}>{metaLabel}</Text>
        <TouchableOpacity style={styles.projectionBtn} onPress={openProjectionSettings} activeOpacity={0.7}>
          <Cast size={15} color={Theme.colors.textSecondary} />
          <Text style={styles.projectionText}>Projection settings</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  toolbar: {
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: Theme.spacing.md,
    paddingVertical: 8, backgroundColor: '#111', borderBottomWidth: 1, borderBottomColor: Theme.colors.borderSubtle,
  },
  toolbarText: { flex: 1 },
  eyebrow: { color: Theme.colors.textTertiary, fontSize: 9, fontWeight: Theme.fontWeight.bold, letterSpacing: 1.5 },
  statusText: { color: Theme.colors.textSecondary, fontSize: 11, marginTop: 1 },
  toolBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 34,
    borderRadius: Theme.radius.md, backgroundColor: Theme.colors.accentDim,
    borderWidth: 1, borderColor: Theme.colors.accentBorder,
  },
  toolBtnActive: { backgroundColor: 'rgba(62,207,142,0.14)' },
  toolBtnText: { color: Theme.colors.accent, fontSize: 12, fontWeight: Theme.fontWeight.semiBold },
  iconBtn: {
    width: 34, height: 34, borderRadius: Theme.radius.md, alignItems: 'center', justifyContent: 'center',
    backgroundColor: Theme.colors.surface, borderWidth: 1, borderColor: Theme.colors.border,
  },
  iconBtnActive: { backgroundColor: Theme.colors.accentDim, borderColor: Theme.colors.accentBorder },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  image: { width: '100%', height: '100%' },
  idle: { alignItems: 'center', justifyContent: 'center', padding: Theme.spacing.xl, gap: 10, maxWidth: 520 },
  idleTitle: { color: Theme.colors.textSecondary, fontSize: Theme.fontSize.h3, fontWeight: Theme.fontWeight.semiBold, textAlign: 'center' },
  idleBody: { color: Theme.colors.textTertiary, fontSize: Theme.fontSize.sm, lineHeight: 20, textAlign: 'center' },
  startBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: Theme.colors.accent,
    paddingHorizontal: 26, height: 48, borderRadius: Theme.radius.full, marginTop: Theme.spacing.sm,
  },
  startText: { color: '#0f0f0f', fontSize: Theme.fontSize.sm, fontWeight: Theme.fontWeight.bold },
  footer: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    paddingHorizontal: Theme.spacing.md, paddingVertical: 8, backgroundColor: '#111',
    borderTopWidth: 1, borderTopColor: Theme.colors.borderSubtle,
  },
  meta: { color: Theme.colors.textDisabled, fontSize: 10, fontVariant: ['tabular-nums'] },
  projectionBtn: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  projectionText: { color: Theme.colors.textSecondary, fontSize: 11 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: Theme.spacing.xl, backgroundColor: Theme.colors.background },
  centerTitle: { color: Theme.colors.textSecondary, fontSize: Theme.fontSize.h3, fontWeight: Theme.fontWeight.semiBold },
  centerBody: { color: Theme.colors.textTertiary, fontSize: Theme.fontSize.sm, textAlign: 'center' },
});
