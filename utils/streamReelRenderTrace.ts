import { objectPathFromSupabaseMediaUrl } from '../services/streamsService';
import type { StreamPublishNormalizeDebug } from './streamPublishNormalizeDebug';
import type { StreamPlaybackCacheTweak } from './streamPlaybackCacheBust';

export function normStreamStorageKey(p: string): string {
  try {
    return decodeURIComponent(p.replace(/^\/+/, '').trim());
  } catch {
    return p.replace(/^\/+/, '').trim();
  }
}

/** `true` when the feed URL points at the same object key as `media_path`. */
export function feedUrlStoragePathMatches(
  media_url: string,
  media_path: string | null | undefined,
): boolean | null {
  if (!media_path) return null;
  const inferred = objectPathFromSupabaseMediaUrl(media_url);
  if (!inferred) return null;
  return normStreamStorageKey(inferred) === normStreamStorageKey(media_path);
}

export type StreamReelRenderTraceBase = {
  streamId: string;
  mediaKind: 'image' | 'video';
  /** Feed/API URL (signed or public) before playback tweak. */
  feedMediaUrl: string;
  feedStoragePath: string | null;
  /** Same as `feedMediaUrl` unless debug forces a public clip. */
  isDebugForcedVideoUrl?: boolean;
};

export type StreamReelRenderTracePayload = StreamReelRenderTraceBase & {
  publishTrace: StreamPublishNormalizeDebug | null;
  /** Path in Storage from DB — should match object segment inside `feedMediaUrl`. */
  feedUrlMatchesStoragePath: boolean | null;
  /** Original library URI on the device that published this stream (session only). */
  originalPickedUri: string | null;
  /** Local file URI after normalize/encode, immediately before upload (session only). */
  normalizedOutputUri: string | null;
  /** `streams.media_path` captured at publish (session only). */
  uploadedMediaPathFromPublish: string | null;
  /** `file://` after download-to-disk, or remote `https://` before cache tweak. */
  decoderUriBeforeCacheTweak: string;
  /** URI passed into expo-image / expo-av after cache-bypass tweak. */
  finalPlaybackUri: string;
  finalPlaybackCacheStrategy: StreamPlaybackCacheTweak['strategy'];
  finalPlaybackHeaders: Record<string, string> | null;
  /** HDR: no OS metadata in reel feed; compressor metadata is publish-time only. */
  hdrMetadataFromPublish: unknown;
  /**
   * When this session published this `streamId`, compares `uploadedMediaPath` from publish
   * snapshot to the feed row’s `media_path` / `storagePath` — detects row/path drift.
   */
  publishPathMatchesCurrentFeedPath: boolean | null;
};

export function logStreamReelRenderTrace(payload: StreamReelRenderTracePayload): void {
  if (typeof __DEV__ === 'undefined' || !__DEV__) return;
  // eslint-disable-next-line no-console
  console.warn('[StreamReelRenderTrace]', JSON.stringify(payload, null, 2));
}
