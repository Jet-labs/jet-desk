import React from 'react';
import {
  ActivityIndicator, StyleSheet, Text, TouchableOpacity, View, ViewStyle,
} from 'react-native';
import { LucideIcon } from 'lucide-react-native';
import { Theme } from '../../constants/theme';
import { haptic } from '../../utils/haptics';

// ─── Button ─────────────────────────────────────────────────────────────────

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md' | 'lg';

interface AppButtonProps {
  label?: string;
  icon?: LucideIcon;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  loading?: boolean;
  fullWidth?: boolean;
  style?: ViewStyle;
  accessibilityLabel?: string;
}

export function AppButton({
  label, icon: Icon, onPress, variant = 'secondary', size = 'md',
  disabled, loading, fullWidth, style, accessibilityLabel,
}: AppButtonProps) {
  const height = size === 'sm' ? 38 : size === 'lg' ? 56 : 48;
  const iconSize = size === 'sm' ? 16 : 18;
  const palette = variant === 'primary'
    ? { bg: Theme.colors.accent, border: Theme.colors.accent, fg: '#0f0f0f' }
    : variant === 'danger'
      ? { bg: Theme.colors.errorDim, border: 'rgba(229,72,77,0.35)', fg: Theme.colors.error }
      : variant === 'ghost'
        ? { bg: 'transparent', border: 'transparent', fg: Theme.colors.textSecondary }
        : { bg: Theme.colors.surface, border: Theme.colors.border, fg: Theme.colors.textPrimary };

  return (
    <TouchableOpacity
      onPress={() => { if (!disabled && !loading) { haptic('light'); onPress?.(); } }}
      disabled={disabled || loading}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || label}
      style={[
        styles.button,
        {
          height,
          backgroundColor: palette.bg,
          borderColor: palette.border,
          opacity: disabled ? 0.4 : 1,
          paddingHorizontal: size === 'sm' ? 12 : 18,
          borderRadius: size === 'lg' ? Theme.radius.full : Theme.radius.md,
        },
        fullWidth && { alignSelf: 'stretch' },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={palette.fg} />
      ) : (
        <>
          {Icon && <Icon size={iconSize} color={palette.fg} strokeWidth={2} />}
          {label && <Text style={[styles.buttonLabel, { color: palette.fg, fontSize: size === 'sm' ? 13 : 14 }]}>{label}</Text>}
        </>
      )}
    </TouchableOpacity>
  );
}

// ─── Section header ─────────────────────────────────────────────────────────

export function SectionHeader({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {action && onAction && (
        <TouchableOpacity onPress={onAction} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Text style={styles.sectionAction}>{action}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ─── Action tile ────────────────────────────────────────────────────────────

interface ActionTileProps {
  icon: LucideIcon;
  label: string;
  hint?: string;
  onPress: () => void;
  onLongPress?: () => void;
  accent?: boolean;
  badge?: string;
}

export function ActionTile({ icon: Icon, label, hint, onPress, onLongPress, accent, badge }: ActionTileProps) {
  return (
    <TouchableOpacity
      style={[styles.tile, accent && styles.tileAccent]}
      onPress={() => { haptic('light'); onPress(); }}
      onLongPress={onLongPress ? () => { haptic('medium'); onLongPress(); } : undefined}
      delayLongPress={400}
      activeOpacity={0.72}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={onLongPress ? 'Long press to favorite' : undefined}
    >
      <View style={[styles.tileIcon, accent && styles.tileIconAccent]}>
        <Icon size={20} color={accent ? Theme.colors.accent : Theme.colors.textSecondary} strokeWidth={2} />
      </View>
      <View style={styles.tileText}>
        <Text style={styles.tileLabel} numberOfLines={1}>{label}</Text>
        {hint ? <Text style={styles.tileHint} numberOfLines={1}>{hint}</Text> : null}
      </View>
      {badge ? <Text style={styles.tileBadge}>{badge}</Text> : null}
    </TouchableOpacity>
  );
}

// ─── Status pill ────────────────────────────────────────────────────────────

export function StatusPill({ label, color = Theme.colors.success }: { label: string; color?: string }) {
  return (
    <View style={[styles.pill, { borderColor: `${color}55`, backgroundColor: `${color}18` }]}>
      <View style={[styles.pillDot, { backgroundColor: color }]} />
      <Text style={[styles.pillText, { color }]}>{label}</Text>
    </View>
  );
}

// ─── Empty state ────────────────────────────────────────────────────────────

export function EmptyState({ icon: Icon, title, body }: { icon: LucideIcon; title: string; body?: string }) {
  return (
    <View style={styles.empty}>
      <Icon size={42} color={Theme.colors.textDisabled} strokeWidth={1.4} />
      <Text style={styles.emptyTitle}>{title}</Text>
      {body ? <Text style={styles.emptyBody}>{body}</Text> : null}
    </View>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
  },
  buttonLabel: {
    fontWeight: Theme.fontWeight.semiBold,
    letterSpacing: -0.1,
  },

  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: Theme.spacing.lg,
    marginBottom: Theme.spacing.sm,
  },
  sectionTitle: {
    color: Theme.colors.textTertiary,
    fontSize: Theme.fontSize.micro,
    fontWeight: Theme.fontWeight.bold,
    letterSpacing: 1.4,
    textTransform: 'uppercase',
  },
  sectionAction: {
    color: Theme.colors.accent,
    fontSize: Theme.fontSize.sm,
    fontWeight: Theme.fontWeight.semiBold,
  },

  tile: {
    flex: 1,
    minWidth: 150,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.sm + 2,
    backgroundColor: Theme.colors.surface,
    borderWidth: 1,
    borderColor: Theme.colors.border,
    borderRadius: Theme.radius.lg,
    paddingHorizontal: Theme.spacing.md,
    paddingVertical: Theme.spacing.sm + 4,
  },
  tileAccent: {
    borderColor: Theme.colors.accentBorder,
    backgroundColor: Theme.colors.accentDim,
  },
  tileIcon: {
    width: 38,
    height: 38,
    borderRadius: Theme.radius.md,
    backgroundColor: Theme.colors.surfaceElevated,
    borderWidth: 1,
    borderColor: Theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileIconAccent: {
    backgroundColor: 'rgba(62,207,142,0.10)',
    borderColor: Theme.colors.accentBorder,
  },
  tileText: { flex: 1 },
  tileLabel: {
    color: Theme.colors.textPrimary,
    fontSize: Theme.fontSize.sm,
    fontWeight: Theme.fontWeight.semiBold,
    letterSpacing: -0.1,
  },
  tileHint: {
    color: Theme.colors.textTertiary,
    fontSize: Theme.fontSize.micro,
    marginTop: 2,
  },
  tileBadge: {
    color: Theme.colors.accent,
    fontSize: Theme.fontSize.micro,
    fontWeight: Theme.fontWeight.bold,
  },

  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: Theme.radius.full,
    borderWidth: 1,
  },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: {
    fontSize: Theme.fontSize.micro,
    fontWeight: Theme.fontWeight.semiBold,
    letterSpacing: 0.2,
  },

  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Theme.spacing.xxl,
    paddingHorizontal: Theme.spacing.lg,
    gap: Theme.spacing.sm,
  },
  emptyTitle: {
    color: Theme.colors.textSecondary,
    fontSize: Theme.fontSize.body,
    fontWeight: Theme.fontWeight.semiBold,
  },
  emptyBody: {
    color: Theme.colors.textTertiary,
    fontSize: Theme.fontSize.sm,
    textAlign: 'center',
    lineHeight: 20,
  },
});
