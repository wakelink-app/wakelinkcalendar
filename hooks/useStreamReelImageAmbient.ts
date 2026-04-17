import { useEffect, useRef } from 'react';
import { Audio } from 'expo-av';
import { resolveStreamReelImageAmbientSource } from '../constants/streamReelImageAmbient';
import { ensureReelAudioMode } from '../utils/streamReelAudio';

const AMBIENT_VOLUME = 0.32;

async function unloadSound(s: Audio.Sound | null): Promise<void> {
  if (!s) return;
  try {
    await s.stopAsync();
  } catch {
    /* ignore */
  }
  try {
    await s.unloadAsync();
  } catch {
    /* ignore */
  }
}

/**
 * Photo-reel ambient: loads while this reel is **focused** in the vertical list; **unloads** when
 * the user scrolls away. When the streams screen blurs (`feedPlaybackActive` false, e.g. create
 * stream), **pauses** in place. **`userMutedAmbient`** pauses while focused (tap image to toggle).
 */
export function useStreamReelImageAmbient(
  enabled: boolean,
  feedPlaybackActive: boolean,
  isFocusedInFeed: boolean,
  streamId: string,
  photoAmbientIndex: number | null | undefined,
  userMutedAmbient: boolean,
): void {
  const soundRef = useRef<Audio.Sound | null>(null);
  const feedPlaybackActiveRef = useRef(feedPlaybackActive);
  feedPlaybackActiveRef.current = feedPlaybackActive;
  const userMutedRef = useRef(userMutedAmbient);
  userMutedRef.current = userMutedAmbient;

  // Load / unload only when image reel focus or stream identity changes — not on feed blur.
  useEffect(() => {
    if (!enabled || !isFocusedInFeed) {
      const s = soundRef.current;
      soundRef.current = null;
      void unloadSound(s);
      return;
    }

    let cancelled = false;
    const src = resolveStreamReelImageAmbientSource(streamId, photoAmbientIndex);

    void (async () => {
      await ensureReelAudioMode();
      if (cancelled) return;
      if (soundRef.current) return;

      try {
        const shouldPlay = feedPlaybackActiveRef.current && !userMutedRef.current;
        const { sound } = await Audio.Sound.createAsync(src, {
          shouldPlay,
          isLooping: true,
          volume: AMBIENT_VOLUME,
        });
        if (cancelled) {
          await unloadSound(sound);
          return;
        }
        soundRef.current = sound;
        if (!feedPlaybackActiveRef.current || userMutedRef.current) {
          await sound.pauseAsync().catch(() => undefined);
        }
      } catch {
        /* no bed — photo reel still works */
      }
    })();

    return () => {
      cancelled = true;
      const s = soundRef.current;
      soundRef.current = null;
      void unloadSound(s);
    };
  }, [enabled, isFocusedInFeed, streamId, photoAmbientIndex]);

  useEffect(() => {
    if (!enabled || !isFocusedInFeed) return;
    const s = soundRef.current;
    if (!s) return;

    void (async () => {
      try {
        const st = await s.getStatusAsync();
        if (!st.isLoaded) return;
        const shouldPlay = feedPlaybackActive && !userMutedAmbient;
        if (shouldPlay) {
          await s.playAsync();
        } else {
          await s.pauseAsync();
        }
      } catch {
        /* ignore */
      }
    })();
  }, [enabled, isFocusedInFeed, feedPlaybackActive, userMutedAmbient]);
}
