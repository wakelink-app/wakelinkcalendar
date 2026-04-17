import { Platform } from 'react-native';

/**
 * Stream reels: **cross-device photo + video appearance**
 *
 * `expo-av` has no JS API to force SDR / Rec.709 playback. **`expo-image`** also does not expose
 * HDR transfer-function control — wide-gamut / HDR-ish **JPEG** from storage can still decode
 * “nuclear” on another device (common in Simulator + bright skin / white shirt).
 *
 * Upload-time normalization (`streamImageNormalize`, `streamVideoEncode`) is the real fix; this
 * overlay is a **consistent playback safety net** so the feed does not depend on each OS
 * tone-mapping the same bytes identically.
 *
 * **Alpha** must be high enough that clipped highlights (255,255,255) visibly drop after
 * alpha-compositing; values ~0.22 were still too weak in real reels — **~0.40** class is the
 * “flatten hard” band. Tune only here.
 */
const MEDIA_FLATTEN_ALPHA = Platform.OS === 'android' ? 0.42 : 0.4;

export const STREAM_REEL_MEDIA_SDR_FLATTEN = {
  backgroundColor: `rgba(0,0,0,${MEDIA_FLATTEN_ALPHA})`,
} as const;

/** @deprecated Use `STREAM_REEL_MEDIA_SDR_FLATTEN` — same value, kept for existing imports. */
export const STREAM_REEL_VIDEO_SDR_FLATTEN = STREAM_REEL_MEDIA_SDR_FLATTEN;

/** Layer above decoded pixels, below poster crossfade / gestures. */
export const STREAM_REEL_VIDEO_SDR_FLATTEN_Z_INDEX = 1;
