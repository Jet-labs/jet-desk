/**
 * Compatibility theme module for the Expo starter components.
 *
 * The product design system lives in `src/constants/theme.ts`. The `@/` alias
 * points at the app root, so this file re-exports the same tokens and adds the
 * small `Colors.light/dark` shape expected by the starter UI components.
 */

export * from '../src/constants/theme';
import { Theme } from '../src/constants/theme';

export const Colors = {
  light: {
    text: Theme.colors.textPrimary,
    background: Theme.colors.background,
    tint: Theme.colors.accent,
    icon: Theme.colors.textTertiary,
    tabIconDefault: Theme.colors.textTertiary,
    tabIconSelected: Theme.colors.accent,
  },
  dark: {
    text: Theme.colors.textPrimary,
    background: Theme.colors.background,
    tint: Theme.colors.accent,
    icon: Theme.colors.textTertiary,
    tabIconDefault: Theme.colors.textTertiary,
    tabIconSelected: Theme.colors.accent,
  },
} as const;
