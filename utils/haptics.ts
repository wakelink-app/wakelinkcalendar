import * as Haptics from 'expo-haptics';

/**
 * Triggers a light press haptic feedback
 * Use this for button presses and light interactions
 */
export const triggerLightPress = () => {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
};

/**
 * Wraps an onPress handler with haptic feedback
 * Use this for inline handlers: onPress={withHaptic(() => doSomething())}
 */
export const withHaptic = (fn?: () => void) => {
  return () => {
    triggerLightPress();
    fn?.();
  };
};

/**
 * Triggers a medium press haptic feedback
 * Use this for more significant interactions
 */
export const triggerMediumPress = () => {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
};

/**
 * Triggers a heavy press haptic feedback
 * Use this for important actions or confirmations
 */
export const triggerHeavyPress = () => {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
};

/**
 * Triggers a selection haptic feedback
 * Use this for selection changes (e.g., picker, toggle)
 */
export const triggerSelection = () => {
  Haptics.selectionAsync();
};

/**
 * Triggers a notification haptic feedback
 * Use this for notifications or alerts
 */
export const triggerNotification = (type: 'success' | 'warning' | 'error' = 'success') => {
  if (type === 'success') {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  } else if (type === 'warning') {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
  } else {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  }
};

/**
 * Triggers an aggressive haptic feedback sequence
 * Use this for important moments like finding a match or owner response
 */
export const triggerAggressiveHaptic = () => {
  // Heavy impact for strong feedback
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
  // Small delay then another heavy impact for emphasis
  setTimeout(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
  }, 100);
  // One more after a slightly longer delay for triple impact
  setTimeout(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  }, 250);
};

