/**
 * Pair Screen — PIN entry for device pairing
 *
 * Modes:
 *   QR scan (PIN included) → auto-pairs immediately
 *   Manual / no PIN        → shows 6-digit PIN input
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import * as Linking from 'expo-linking';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X, Monitor } from 'lucide-react-native';

import { useDeviceStore } from '../src/store/deviceStore';
import { useConnectivity } from '../src/contexts/ConnectivityContext';
import { Theme } from '../src/constants/theme';

export default function PairScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    ip: string;
    fingerprint: string;
    hostname: string;
    pin?: string;
    pairingId?: string;
    manual?: string;
    data?: string;
  }>();

  const [pin, setPin]             = useState('');
  const [isPairing, setIsPairing] = useState(false);
  const [autoPairing, setAutoPairing] = useState(false);
  const didConnect   = useRef(false);
  const didAutoPair  = useRef(false);

  const {
    connect, pair, status, challengeReady, challengeFingerprint, challengeHostname,
    cancelConnect, errorMessage, errorCode,
  } = useConnectivity();
  const { addDevice, setActiveDevice, updateDevice, getActiveDevice } = useDeviceStore();

  // Support both the in-app scanner and external `jetdesk://pair?data=...`
  // deep links opened from a camera/QR app.
  const deepLink = useMemo(() => {
    if (!params.data) return null;
    try {
      let raw = decodeURIComponent(params.data);
      if (!raw.trim().startsWith('{')) {
        const parsedLink = Linking.parse(raw);
        const linked = parsedLink.queryParams?.data;
        if (typeof linked === 'string') raw = linked;
      }
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }, [params.data]);

  const ip = params.ip || deepLink?.ip || '';
  const linkFingerprint = params.fingerprint || deepLink?.fingerprint || '';
  const linkHostname = params.hostname || deepLink?.hostname || ip;
  const linkPin = params.pin || deepLink?.pin;
  const linkPairingId = params.pairingId || deepLink?.pairingId;

  const [localFingerprint, setLocalFingerprint] = useState(linkFingerprint);
  const [localHostname, setLocalHostname] = useState(linkHostname);
  const [activePairingId, setActivePairingId] = useState<string | undefined>(linkPairingId);
  const qrPin = linkPin;

  // Auto-connect on mount (once). Manual entry has no fingerprint yet, so use
  // a temporary IP-based id; ConnectionManager migrates it after the TLS
  // challenge reveals the real certificate fingerprint.
  useEffect(() => {
    if (ip && !didConnect.current) {
      didConnect.current = true;
      const deviceId = linkFingerprint || `ip:${ip}`;
      addDevice({
        id: deviceId,
        hostname: linkHostname || ip,
        ip,
        certFingerprint: linkFingerprint,
        pairingId: linkPairingId,
      });
      setActiveDevice(deviceId);
      setTimeout(() => connect(deviceId), 250);
    }
  }, [ip, linkFingerprint, linkHostname, linkPairingId]);

  // The challenge carries the authoritative hostname/fingerprint.
  useEffect(() => {
    const active = getActiveDevice();
    if (!active) return;
    const patch: any = {};
    if (challengeFingerprint) {
      patch.certFingerprint = challengeFingerprint;
      setLocalFingerprint(challengeFingerprint);
    }
    if (challengeHostname) {
      patch.hostname = challengeHostname;
      setLocalHostname(challengeHostname);
    }
    if (Object.keys(patch).length) updateDevice(active.id, patch);
  }, [challengeFingerprint, challengeHostname]);

  // Auto-pair when QR includes PIN and challenge is ready
  useEffect(() => {
    if (qrPin && challengeReady && !didAutoPair.current && !isPairing) {
      didAutoPair.current = true;
      setAutoPairing(true);
      handleAutoPair(qrPin);
    }
  }, [qrPin, challengeReady]);

  // Navigate on success
  useEffect(() => {
    if (status === 'connected') router.replace('/remote/home' as any);
  }, [status]);

  const handleClose = () => {
    cancelConnect();
    setAutoPairing(false);
    router.back();
  };

  const handleCancelAttempt = () => {
    cancelConnect();
    setIsPairing(false);
    setAutoPairing(false);
    didConnect.current = false;
    didAutoPair.current = false;
  };

  const handleRetry = () => {
    const deviceId = activeDeviceId();
    cancelConnect();
    setIsPairing(false);
    setAutoPairing(false);
    didAutoPair.current = false;
    setTimeout(() => connect(deviceId), 300);
  };

  // Abort a pending attempt if the screen unmounts without connecting
  // (e.g. system back gesture). Success navigates to /remote first, so a
  // connected status must NOT be cancelled here.
  const statusRef = useRef(status);
  statusRef.current = status;
  const cancelRef = useRef(cancelConnect);
  cancelRef.current = cancelConnect;
  useEffect(() => {
    return () => {
      if (statusRef.current !== 'connected') {
        cancelRef.current();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeDeviceId = () => getActiveDevice()?.id || localFingerprint || `ip:${ip}`;

  const handleAutoPair = async (autoPin: string) => {
    setIsPairing(true);
    try {
      await pair({
        deviceName: `Phone-${Date.now().toString(36)}`,
        pin: autoPin,
        pairingId: activePairingId,
      });
    } catch (error: any) {
      const reason = typeof error === 'string' ? error : error?.message || 'Pairing failed';
      // An expired QR invite must not block manual PIN entry. Clear it on the
      // device and fall back to the legacy one-time PIN.
      setActivePairingId(undefined);
      const active = getActiveDevice();
      if (active) updateDevice(active.id, { pairingId: undefined });
      setAutoPairing(false);
      didAutoPair.current = false;
      Alert.alert('Auto-pair failed', reason + '\nEnter the 6-digit PIN from the PC console instead.');
    } finally {
      setIsPairing(false);
    }
  };

  const handlePair = async () => {
    if (pin.length < 6) {
      Alert.alert('Invalid PIN', 'Please enter the 6-digit PIN from your PC screen.');
      return;
    }
    if (!challengeReady) {
      Alert.alert('Not Ready', 'Waiting for connection to PC. Please wait…');
      return;
    }
    setIsPairing(true);
    try {
      await pair({
        deviceName: `Phone-${Date.now().toString(36)}`,
        pin,
        pairingId: activePairingId,
      });
    } catch (error: any) {
      const reason = typeof error === 'string' ? error : error?.message || 'Pairing failed';
      // Do not keep retrying an expired QR invite.
      setActivePairingId(undefined);
      const active = getActiveDevice();
      if (active) updateDevice(active.id, { pairingId: undefined });
      Alert.alert('Pairing failed', reason);
    } finally {
      setIsPairing(false);
    }
  };

  // ── Auto-pair loading state ─────────────────────────────────────────
  if (autoPairing) {
    return (
      <View style={styles.autoPairRoot}>
        <ActivityIndicator color={Theme.colors.accent} size="large" />
        <Text style={styles.autoPairTitle}>Pairing…</Text>
        <Text style={styles.autoPairSub}>{localHostname || ip}</Text>
        <TouchableOpacity style={styles.cancelGhostBtn} onPress={handleCancelAttempt} activeOpacity={0.7}>
          <Text style={styles.cancelGhostBtnText}>Cancel</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const isConnecting = status === 'connecting' || status === 'authenticating' || status === 'reconnecting';

  // ── Status indicator color ─────────────────────────────────────────
  const dotColor =
    challengeReady || status === 'authenticating' ? Theme.colors.success :
    status === 'connecting'                        ? Theme.colors.warning :
    Theme.colors.textTertiary;

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={[styles.content, { paddingTop: insets.top + 16 }]}>

        {/* Close */}
        <TouchableOpacity style={styles.closeBtn} onPress={handleClose} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
          <X size={16} color={Theme.colors.textSecondary} strokeWidth={2.5} />
        </TouchableOpacity>

        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.title}>Enter PIN</Text>
          <Text style={styles.subtitle}>Type the 6-digit code shown on your PC screen</Text>
        </View>

        {/* Device card */}
        <View style={styles.deviceCard}>
          <View style={styles.deviceIconCell}>
            <Monitor size={22} color={Theme.colors.textSecondary} strokeWidth={2} />
          </View>
          <View style={styles.deviceTextCol}>
            <Text style={styles.deviceName}>{localHostname || 'Unknown PC'}</Text>
            <Text style={styles.deviceIp}>{ip || ''}</Text>
          </View>
          <View style={[styles.statusDot, { backgroundColor: dotColor }]} />
        </View>

        {/* PIN input */}
        <View style={styles.pinWrap}>
          <TextInput
            style={styles.pinInput}
            placeholder="· · · · · ·"
            placeholderTextColor={Theme.colors.textTertiary}
            keyboardType="number-pad"
            maxLength={6}
            value={pin}
            onChangeText={setPin}
            autoFocus
            textAlign="center"
            editable={!isPairing}
            selectionColor={Theme.colors.accent}
          />
        </View>

        {/* Connect button */}
        <TouchableOpacity
          style={[styles.connectBtn, (pin.length < 6 || isPairing) && styles.connectBtnDisabled]}
          onPress={handlePair}
          disabled={pin.length < 6 || isPairing}
          activeOpacity={0.8}
        >
          {isPairing
            ? <ActivityIndicator color="#FFF" />
            : <Text style={styles.connectBtnText}>Connect</Text>
          }
        </TouchableOpacity>

        {/* Cancel attempt */}
        {isConnecting && !isPairing && (
          <TouchableOpacity style={styles.cancelGhostBtn} onPress={handleCancelAttempt} activeOpacity={0.7}>
            <Text style={styles.cancelGhostBtnText}>Cancel</Text>
          </TouchableOpacity>
        )}

        {/* Status hints */}
        {status === 'connecting'                 && <Text style={styles.hint}>Establishing connection…</Text>}
        {status === 'authenticating' && !challengeReady && <Text style={styles.hint}>Waiting for handshake…</Text>}
        {challengeReady              && <Text style={[styles.hint, styles.hintSuccess]}>Ready — enter the PIN</Text>}
        {status === 'error'          && <Text style={[styles.hint, styles.hintError]}>{errorMessage || 'Connection error. Check IP and try again.'}</Text>}
        {status === 'error'          && errorCode === 'CERT_MISMATCH' && (
          <Text style={[styles.hint, styles.hintError]}>
            If you reinstalled JetDesk on the PC, remove the saved device and pair again.
          </Text>
        )}
        {status === 'error'          && !challengeReady && (
          <TouchableOpacity style={styles.cancelGhostBtn} onPress={handleRetry} activeOpacity={0.7}>
            <Text style={styles.cancelGhostBtnText}>Retry connection</Text>
          </TouchableOpacity>
        )}

      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Theme.colors.background,
  },
  autoPairRoot: {
    flex: 1,
    backgroundColor: Theme.colors.background,
    justifyContent: 'center',
    alignItems: 'center',
    gap: Theme.spacing.md,
  },
  autoPairTitle: {
    color: Theme.colors.textPrimary,
    fontSize: Theme.fontSize.h2,
    fontWeight: Theme.fontWeight.bold,
  },
  autoPairSub: {
    color: Theme.colors.textSecondary,
    fontSize: Theme.fontSize.body,
  },

  content: {
    flex: 1,
    paddingHorizontal: Theme.spacing.md,
  },

  // Close
  closeBtn: {
    alignSelf: 'flex-end',
    width: 40,
    height: 40,
    borderRadius: Theme.radius.full,
    backgroundColor: Theme.colors.surfaceElevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Theme.colors.border,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: Theme.spacing.xl,
  },
  closeGlyph: {
    color: Theme.colors.textSecondary,
    fontSize: 16,
    fontWeight: Theme.fontWeight.bold,
  },

  // Header
  header: {
    marginBottom: Theme.spacing.xl,
  },
  title: {
    color: Theme.colors.textPrimary,
    fontSize: Theme.fontSize.h1,
    fontWeight: Theme.fontWeight.extraBold,
    letterSpacing: -0.5,
    marginBottom: Theme.spacing.sm,
  },
  subtitle: {
    color: Theme.colors.textSecondary,
    fontSize: Theme.fontSize.body,
    lineHeight: 22,
  },

  // Device card
  deviceCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Theme.colors.surface,
    borderRadius: Theme.radius.lg,
    padding: Theme.spacing.md,
    marginBottom: Theme.spacing.xl,
    borderWidth: 1,
    borderColor: Theme.colors.border,
    gap: Theme.spacing.md,
  },
  deviceIconCell: {
    width: 44,
    height: 44,
    borderRadius: Theme.radius.sm,
    backgroundColor: Theme.colors.surfaceElevated,
    borderWidth: 1,
    borderColor: Theme.colors.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  deviceEmoji: {
    fontSize: 22,
  },
  deviceTextCol: {
    flex: 1,
  },
  deviceName: {
    color: Theme.colors.textPrimary,
    fontSize: Theme.fontSize.body,
    fontWeight: Theme.fontWeight.semiBold,
  },
  deviceIp: {
    color: Theme.colors.textTertiary,
    fontSize: Theme.fontSize.sm,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },

  // PIN
  pinWrap: {
    marginBottom: Theme.spacing.lg,
  },
  pinInput: {
    backgroundColor: Theme.colors.surface,
    borderRadius: Theme.radius.lg,
    height: 80,
    fontSize: 40,
    fontWeight: Theme.fontWeight.bold,
    letterSpacing: 14,
    color: Theme.colors.accent,
    borderWidth: 1,
    borderColor: Theme.colors.border,
    paddingHorizontal: Theme.spacing.md,
  },

  // Connect button
  connectBtn: {
    backgroundColor: Theme.colors.accent,
    height: 56,
    borderRadius: Theme.radius.lg,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: Theme.spacing.lg,
    ...Theme.shadow.accent,
  },
  connectBtnDisabled: {
    opacity: 0.3,
    shadowOpacity: 0,
    elevation: 0,
  },
  connectBtnText: {
    color: '#FFF',
    fontSize: Theme.fontSize.body,
    fontWeight: Theme.fontWeight.bold,
  },

  // Cancel attempt
  cancelGhostBtn: {
    height: 48,
    borderRadius: Theme.radius.lg,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: Theme.spacing.lg,
    borderWidth: 1,
    borderColor: Theme.colors.borderLight,
    backgroundColor: Theme.colors.surface,
  },
  cancelGhostBtnText: {
    color: Theme.colors.textSecondary,
    fontSize: Theme.fontSize.body,
    fontWeight: Theme.fontWeight.semiBold,
  },

  // Status hints
  hint: {
    color: Theme.colors.textSecondary,
    fontSize: Theme.fontSize.sm,
    textAlign: 'center',
    fontWeight: Theme.fontWeight.medium,
  },
  hintSuccess: {
    color: Theme.colors.success,
  },
  hintError: {
    color: Theme.colors.error,
  },
});