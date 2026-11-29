import * as Haptics from 'expo-haptics';
import { useSettingsStore } from '../store/settingsStore';

type Feedback = 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error' | 'selection';

/**
 * Central haptics helper. Respects the user's haptics setting and fails
 * silently on devices without a vibration motor.
 */
export function haptic(feedback: Feedback = 'light'): void {
  if (!useSettingsStore.getState().haptics) return;
  try {
    const ignore = () => { /* device may not support haptics */ };
    switch (feedback) {
      case 'success': Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(ignore); break;
      case 'warning': Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(ignore); break;
      case 'error': Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(ignore); break;
      case 'selection': Haptics.selectionAsync().catch(ignore); break;
      case 'medium': Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(ignore); break;
      case 'heavy': Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(ignore); break;
      default: Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(ignore); break;
    }
  } catch { /* device may not support haptics */ }
}
