import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { Home, MousePointer2, Keyboard, Music, LayoutGrid, LucideIcon } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Theme } from '../../constants/theme';
import { haptic } from '../../utils/haptics';

interface DockItem {
  key: string;
  label: string;
  route?: string;
  Icon: LucideIcon;
  more?: boolean;
}

const ITEMS: DockItem[] = [
  { key: 'home', label: 'Home', route: '/remote/home', Icon: Home },
  { key: 'mouse', label: 'Trackpad', route: '/remote/mouse', Icon: MousePointer2 },
  { key: 'keyboard', label: 'Keyboard', route: '/remote/keyboard', Icon: Keyboard },
  { key: 'media', label: 'Media', route: '/remote/media', Icon: Music },
  { key: 'more', label: 'More', Icon: LayoutGrid, more: true },
];

export function CommandDock({ onMore }: { onMore: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();

  const activeKey = (() => {
    if (pathname.endsWith('/remote') || pathname.endsWith('/remote/home')) return 'home';
    const match = ITEMS.find(item => item.route && pathname.includes(`/${item.key}`));
    return match?.key || '';
  })();

  return (
    <View style={[styles.root, { paddingBottom: Math.max(insets.bottom, 6) }]}>
      {ITEMS.map(item => {
        const active = activeKey === item.key;
        return (
          <TouchableOpacity
            key={item.key}
            style={styles.item}
            activeOpacity={0.65}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={item.label}
            onPress={() => {
              haptic('selection');
              if (item.more) onMore();
              else if (item.route) router.replace(item.route as any);
            }}
          >
            <View style={[styles.iconWrap, active && styles.iconWrapActive]}>
              <item.Icon
                size={19}
                color={active ? Theme.colors.accent : Theme.colors.textTertiary}
                strokeWidth={active ? 2.4 : 1.9}
              />
            </View>
            <Text style={[styles.label, active && styles.labelActive]} numberOfLines={1}>{item.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#141414',
    borderTopWidth: 1,
    borderTopColor: Theme.colors.border,
    paddingTop: 8,
    paddingHorizontal: 6,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
    paddingVertical: 2,
  },
  iconWrap: {
    width: 40,
    height: 30,
    borderRadius: Theme.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrapActive: {
    backgroundColor: Theme.colors.accentDim,
  },
  label: {
    color: Theme.colors.textDisabled,
    fontSize: 10,
    fontWeight: Theme.fontWeight.medium,
    letterSpacing: 0.1,
  },
  labelActive: {
    color: Theme.colors.accent,
    fontWeight: Theme.fontWeight.semiBold,
  },
});
