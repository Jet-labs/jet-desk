import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { AlertTriangle, RefreshCw, X } from 'lucide-react-native';
import { useConnectionStore } from '../../store/connectionStore';
import { Theme } from '../../constants/theme';

interface Props {
  onRetry: () => void;
  onLeave: () => void;
  onRepair?: () => void;
}

/**
 * Keeps the remote UI mounted when the transport drops. The old layout
 * redirected to the discovery screen after 500 ms, which lost the user's
 * context during a transient Wi-Fi blip.
 */
export function ConnectionRecovery({ onRetry, onLeave, onRepair }: Props) {
  const status = useConnectionStore(s => s.status);
  const errorMessage = useConnectionStore(s => s.errorMessage);
  const errorCode = useConnectionStore(s => s.errorCode);
  const attempt = useConnectionStore(s => s.reconnectAttempt);
  const maxAttempts = useConnectionStore(s => s.maxReconnectAttempts);
  const opacity = useRef(new Animated.Value(0)).current;

  const visible = status === 'reconnecting' || status === 'error' || status === 'disconnected';

  useEffect(() => {
    Animated.timing(opacity, {
      toValue: visible ? 1 : 0,
      duration: 180,
      useNativeDriver: true,
    }).start();
  }, [visible, opacity]);

  if (!visible) return null;
  const reconnecting = status === 'reconnecting' || status === 'disconnected';
  const isCert = errorCode === 'CERT_MISMATCH';
  const isAuth = errorCode === 'TOKEN_INVALID' || errorCode === 'AUTH_REQUIRED';

  return (
    <Animated.View style={[styles.root, { opacity }]}>
      <View style={styles.card}>
        {reconnecting ? (
          <ActivityIndicator color={Theme.colors.accent} size="large" />
        ) : (
          <AlertTriangle size={34} color={Theme.colors.warning} strokeWidth={1.6} />
        )}

        <Text style={styles.title}>
          {reconnecting ? 'Reconnecting' : isCert ? 'Certificate changed' : 'Connection lost'}
        </Text>
        <Text style={styles.body}>
          {reconnecting
            ? `Attempt ${attempt || 1} of ${maxAttempts}. Keep this screen open; the session resumes automatically.`
            : errorMessage || 'The PC is unreachable. Check that JetDesk is running on the desktop.'}
        </Text>

        {reconnecting ? (
          <TouchableOpacity style={styles.secondaryBtn} onPress={onLeave} activeOpacity={0.7}>
            <X size={16} color={Theme.colors.textSecondary} strokeWidth={2} />
            <Text style={styles.secondaryText}>Leave session</Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.row}>
            <TouchableOpacity style={styles.primaryBtn} onPress={onRetry} activeOpacity={0.75}>
              <RefreshCw size={16} color="#0f0f0f" strokeWidth={2.2} />
              <Text style={styles.primaryText}>Reconnect</Text>
            </TouchableOpacity>
            {isAuth && onRepair && (
              <TouchableOpacity style={styles.secondaryBtn} onPress={onRepair} activeOpacity={0.7}>
                <Text style={styles.secondaryText}>Re-pair</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.secondaryBtn} onPress={onLeave} activeOpacity={0.7}>
              <Text style={styles.secondaryText}>Back</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(15,15,15,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Theme.spacing.lg,
    zIndex: 50,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    alignItems: 'center',
    backgroundColor: Theme.colors.surface,
    borderWidth: 1,
    borderColor: Theme.colors.border,
    borderRadius: Theme.radius.xl,
    padding: Theme.spacing.xl,
    gap: Theme.spacing.md,
  },
  title: {
    color: Theme.colors.textPrimary,
    fontSize: Theme.fontSize.h3,
    fontWeight: Theme.fontWeight.semiBold,
    textAlign: 'center',
  },
  body: {
    color: Theme.colors.textSecondary,
    fontSize: Theme.fontSize.sm,
    lineHeight: 20,
    textAlign: 'center',
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Theme.spacing.sm,
    marginTop: Theme.spacing.sm,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Theme.colors.accent,
    paddingHorizontal: 20,
    height: 46,
    borderRadius: Theme.radius.full,
  },
  primaryText: {
    color: '#0f0f0f',
    fontSize: Theme.fontSize.sm,
    fontWeight: Theme.fontWeight.bold,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    height: 46,
    borderRadius: Theme.radius.full,
    borderWidth: 1,
    borderColor: Theme.colors.border,
    backgroundColor: Theme.colors.surfaceElevated,
  },
  secondaryText: {
    color: Theme.colors.textSecondary,
    fontSize: Theme.fontSize.sm,
    fontWeight: Theme.fontWeight.medium,
  },
});
