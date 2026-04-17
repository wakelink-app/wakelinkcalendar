import Constants from 'expo-constants';

/**
 * Bundled beds for **photo** streams. Order = `photo_ambient_index` 0..n-1 (random at publish).
 * Files: Midnight, tubebackr Amazonica, Filo Starquez ORBS, Jay Someday Weightless.
 *
 * Remote override (direct HTTPS URLs only): `EXPO_PUBLIC_STREAMS_PHOTO_AMBIENT_URL` (+ optional `_B`).
 */
export const STREAM_REEL_PHOTO_AMBIENT_BUNDLED = [
  require('../assets/sounds/streams/midnight.wav'),
  require('../assets/sounds/streams/amazonica.mp3'),
  require('../assets/sounds/streams/orbs.mp3'),
  require('../assets/sounds/streams/weightless.wav'),
] as const;

export const STREAM_REEL_PHOTO_AMBIENT_TRACK_COUNT = STREAM_REEL_PHOTO_AMBIENT_BUNDLED.length;

/** Call when publishing an **image** stream — index is stored in Supabase. */
export function pickRandomPhotoAmbientIndex(): number {
  return Math.floor(Math.random() * STREAM_REEL_PHOTO_AMBIENT_TRACK_COUNT);
}

export type StreamReelImageAmbientPlaybackSource = number | { uri: string };

function readHttpEnv(name: string): string | undefined {
  const fromProcess =
    typeof process !== 'undefined' && process.env && typeof process.env[name] === 'string'
      ? process.env[name]!.trim()
      : '';
  if (fromProcess.startsWith('http')) return fromProcess;
  const extra = Constants.expoConfig?.extra as Record<string, string> | undefined;
  const fromExtra = extra?.[name]?.trim();
  if (fromExtra?.startsWith('http')) return fromExtra;
  return undefined;
}

const REMOTE_PRIMARY = readHttpEnv('EXPO_PUBLIC_STREAMS_PHOTO_AMBIENT_URL');
const REMOTE_ALT = readHttpEnv('EXPO_PUBLIC_STREAMS_PHOTO_AMBIENT_URL_B');

function ambientTrackIndex(streamId: string): number {
  let h = 5381;
  for (let i = 0; i < streamId.length; i++) {
    h = (h * 33) ^ streamId.charCodeAt(i);
  }
  return Math.abs(h);
}

export function resolveStreamReelImageAmbientSource(
  streamId: string,
  photoAmbientIndex: number | null | undefined,
): StreamReelImageAmbientPlaybackSource {
  if (REMOTE_PRIMARY) {
    const useAlt = ambientTrackIndex(streamId) % 2 === 1 && !!REMOTE_ALT;
    return { uri: useAlt ? REMOTE_ALT! : REMOTE_PRIMARY };
  }
  const n = STREAM_REEL_PHOTO_AMBIENT_TRACK_COUNT;
  let i: number;
  if (typeof photoAmbientIndex === 'number' && Number.isFinite(photoAmbientIndex)) {
    const clamped = Math.floor(photoAmbientIndex);
    i = ((clamped % n) + n) % n;
  } else {
    i = ambientTrackIndex(streamId) % n;
  }
  return STREAM_REEL_PHOTO_AMBIENT_BUNDLED[i];
}
