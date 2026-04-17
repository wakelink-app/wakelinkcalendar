/**
 * Streams / reels debugging.
 *
 * When non-null, every reel **video** uses this URL in `StreamReelVideoSurface` (same player as real uploads).
 * Set to `null` before release (and for normal use).
 *
 * Example test clip: `https://www.w3schools.com/html/mov_bbb.mp4` — if it plays but your uploads do not,
 * focus on encoding (H.264), upload blob, Supabase path, and `Content-Type`.
 */
export const STREAMS_DEBUG_FORCE_PUBLIC_VIDEO_URL: string | null = null;

/** H.264 sample clip (HTTPS) — paste into `STREAMS_DEBUG_FORCE_PUBLIC_VIDEO_URL` to test the player only. */
export const STREAMS_KNOWN_GOOD_TEST_MP4 =
  'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4';

/**
 * Log `[StreamMediaLayer]` on every **media** Image/Video mount (Metro). Off in production builds.
 */
export const STREAMS_DEBUG_MEDIA_LAYER_LOGS = typeof __DEV__ !== 'undefined' && __DEV__;

/**
 * When true, `StreamReelItem` hides gradients, rails, caption row, burst overlay — **feed A/B only**.
 * Does not affect the isolated `stream-media-debug` screen.
 */
export const STREAMS_DEBUG_DISABLE_REEL_OVERLAYS = false;
