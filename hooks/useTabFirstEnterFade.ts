import { useCallback, useRef } from 'react';
import { InteractionManager } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';

const FADE_MS = 340;

/** Pre-fade pause after interactions + rAF (Bookings + Profile first open). */
const DEFAULT_EXTRA_DELAY_MS = 150;

export type TabFirstEnterFadeOptions = {
  /** Extra wait (ms) after interactions + rAF before starting the opacity fade. */
  extraDelayMs?: number;
};

/**
 * First time this tab gains focus after app load: keep shell opacity at 0 until
 * interactions/layout settle, then fade in. Later visits show immediately (no blank flash).
 */
export function useTabFirstEnterFade(options?: TabFirstEnterFadeOptions) {
  const extraDelayMs = options?.extraDelayMs ?? DEFAULT_EXTRA_DELAY_MS;
  const hasEnteredRef = useRef(false);
  const shellOpacity = useSharedValue(0);

  const tabShellAnimatedStyle = useAnimatedStyle(() => ({
    opacity: shellOpacity.value,
  }));

  useFocusEffect(
    useCallback(() => {
      if (hasEnteredRef.current) {
        shellOpacity.value = 1;
        return;
      }

      shellOpacity.value = 0;
      let delayTimeoutId: ReturnType<typeof setTimeout> | null = null;

      const task = InteractionManager.runAfterInteractions(() => {
        requestAnimationFrame(() => {
          const startFade = () => {
            shellOpacity.value = withTiming(1, {
              duration: FADE_MS,
              easing: Easing.out(Easing.cubic),
            });
            hasEnteredRef.current = true;
          };
          if (extraDelayMs > 0) {
            delayTimeoutId = setTimeout(startFade, extraDelayMs);
          } else {
            startFade();
          }
        });
      }) as { cancel?: () => void };

      return () => {
        task?.cancel?.();
        if (delayTimeoutId) clearTimeout(delayTimeoutId);
      };
    }, [extraDelayMs])
  );

  return { tabShellAnimatedStyle };
}
