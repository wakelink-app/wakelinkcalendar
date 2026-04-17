/**
 * Shared reel **resolve** (feed URL → playable `file://` / `https://`) + **session cache** so
 * prefetch and `StreamReelVideoSurface` dedupe work and scroll skips redundant downloads.
 *
 * **Contract:** inputs are always **API feed URLs** or Storage-backed URLs / `media_path` downloads.
 * Reels never play the creator's raw library / `ph://` / pre-normalized local pick — those exist
 * only on the publish screen before upload.
 */

import { Platform } from 'react-native';
import {
  downloadHttpUrlToCacheFile,
  downloadStreamMediaForReelPlayback,
} from './streamsService';
import type { StreamFeedItem } from './streamsService';
import { STREAMS_DEBUG_FORCE_PUBLIC_VIDEO_URL } from '../constants/streamsDebug';

export type StreamReelResolveMode = 'disk' | 'remote';

export type StreamReelResolveResult = {
  resolvedPlayUri: string;
  resolveMode: StreamReelResolveMode;
};

function isHttpUrl(u: string): boolean {
  return u.startsWith('https://') || u.startsWith('http://');
}

function shouldDownloadToDiskBeforePlay(uri: string): boolean {
  const u = uri.toLowerCase();
  if (u.includes('/storage/v1/object/')) return true;
  return u.includes('supabase.co') && u.includes('/storage/v1/');
}

function isSignedStorageMediaUrl(uri: string): boolean {
  const u = uri.toLowerCase();
  return u.includes('/object/sign/') || u.includes('token=');
}

export function feedLooksLikeStorageReel(feedUrl: string): boolean {
  const u = feedUrl.toLowerCase();
  return u.includes('/storage/v1/object/') || (u.includes('supabase.co') && u.includes('/storage/v1/'));
}

function normalizeDiskUri(u: string): string {
  const t = u.trim();
  if (!t) return t;
  if (
    t.startsWith('file:') ||
    t.startsWith('content:') ||
    t.startsWith('ph:') ||
    t.startsWith('asset:')
  ) {
    return t;
  }
  if (Platform.OS !== 'web' && t.startsWith('/')) {
    return `file://${t}`;
  }
  return t;
}

export function reelExtFromUrl(u: string): string {
  try {
    const p = new URL(u).pathname;
    const m = p.match(/\.([a-z0-9]+)$/i);
    const e = m?.[1]?.toLowerCase();
    if (e === 'mov' || e === 'mp4' || e === 'm4v' || e === 'webm') return e;
  } catch {
    /* ignore */
  }
  return 'mp4';
}

export function buildStreamReelFeedSessionKey(params: {
  cacheKey: string;
  feedUrl: string;
  storagePath: string | null;
  streamExpiresAtIso: string;
}): string {
  return `${params.cacheKey}|${params.feedUrl}|${params.storagePath ?? ''}|${params.streamExpiresAtIso}`;
}

const reelPlaybackCache = new Map<string, StreamReelResolveResult>();
const reelPlaybackInflight = new Map<string, Promise<StreamReelResolveResult>>();

export function getCachedReelPlayback(feedKey: string): StreamReelResolveResult | null {
  return reelPlaybackCache.get(feedKey) ?? null;
}

/** Join an in-flight resolve (same `feedKey`) without starting a second download. */
export function peekReelPlaybackInflight(
  feedKey: string,
): Promise<StreamReelResolveResult> | undefined {
  return reelPlaybackInflight.get(feedKey);
}

/** Drop cache (e.g. sign-out); optional. */
export function clearReelPlaybackCache(): void {
  reelPlaybackCache.clear();
  reelPlaybackInflight.clear();
}

/**
 * Resolve once per **feedKey**; concurrent callers share the same promise / cached result.
 */
export async function resolveReelPlayback(params: {
  feedUrl: string;
  storagePath: string | null;
  cacheKey: string;
  streamExpiresAtIso: string;
}): Promise<StreamReelResolveResult> {
  const { feedUrl, storagePath, cacheKey, streamExpiresAtIso } = params;
  const key = buildStreamReelFeedSessionKey({
    cacheKey,
    feedUrl,
    storagePath,
    streamExpiresAtIso,
  });

  const hit = reelPlaybackCache.get(key);
  if (hit) return hit;

  const pending = reelPlaybackInflight.get(key);
  if (pending) return pending;

  const p = (async (): Promise<StreamReelResolveResult> => {
    // Yield once so `reelPlaybackInflight.set(key, p)` runs before work (incl. zero-await remote path).
    await Promise.resolve();
    try {
      const ext = reelExtFromUrl(feedUrl);

      let result: StreamReelResolveResult;

      if (!isHttpUrl(feedUrl)) {
        if (storagePath) {
          const resolvedPlayUri = normalizeDiskUri(
            await downloadStreamMediaForReelPlayback({
              objectPath: storagePath,
              fallbackReadUrl: feedUrl,
              cacheKey,
              fileExt: ext,
              streamExpiresAtIso,
            }),
          );
          result = { resolvedPlayUri, resolveMode: 'disk' };
        } else {
          const resolvedPlayUri = normalizeDiskUri(
            await downloadHttpUrlToCacheFile(feedUrl, cacheKey, ext),
          );
          result = { resolvedPlayUri, resolveMode: 'disk' };
        }
      } else {
        const mustCopyToDisk =
          !!storagePath ||
          shouldDownloadToDiskBeforePlay(feedUrl) ||
          isSignedStorageMediaUrl(feedUrl);

        if (mustCopyToDisk) {
          if (storagePath) {
            const resolvedPlayUri = normalizeDiskUri(
              await downloadStreamMediaForReelPlayback({
                objectPath: storagePath,
                fallbackReadUrl: feedUrl,
                cacheKey,
                fileExt: ext,
                streamExpiresAtIso,
              }),
            );
            result = { resolvedPlayUri, resolveMode: 'disk' };
          } else {
            const resolvedPlayUri = normalizeDiskUri(
              await downloadHttpUrlToCacheFile(feedUrl, cacheKey, ext),
            );
            result = { resolvedPlayUri, resolveMode: 'disk' };
          }
        } else {
          result = { resolvedPlayUri: feedUrl, resolveMode: 'remote' };
        }
      }

      reelPlaybackCache.set(key, result);
      return result;
    } finally {
      reelPlaybackInflight.delete(key);
    }
  })();

  reelPlaybackInflight.set(key, p);
  return p;
}

export async function prefetchStreamReelItem(item: StreamFeedItem): Promise<void> {
  if (item.media_type !== 'video') return;
  const feedDebug =
    !!STREAMS_DEBUG_FORCE_PUBLIC_VIDEO_URL && item.media_type === 'video';
  const feedUrl = feedDebug ? STREAMS_DEBUG_FORCE_PUBLIC_VIDEO_URL! : item.media_url;
  const storagePath = feedDebug ? null : item.media_path;
  await resolveReelPlayback({
    feedUrl,
    storagePath,
    cacheKey: item.id,
    streamExpiresAtIso: item.expires_at,
  }).catch(() => undefined);
}

/**
 * Prefetch many reels: **up to `maxParallel`** downloads run at once until all are cached or failed.
 * Tuned for “don’t show loading when I scroll” — high parallelism, bounded to avoid total runaway.
 */
/** Order full `items` outward from `centerIndex` so the next scroll targets resolve first. */
export function orderStreamItemsByProximity(
  items: StreamFeedItem[],
  centerIndex: number,
): StreamFeedItem[] {
  if (items.length === 0) return [];
  const c = Math.max(0, Math.min(centerIndex, items.length - 1));
  const ordered: StreamFeedItem[] = [];
  const seen = new Set<string>();
  for (let d = 0; d < items.length; d++) {
    const indices = d === 0 ? [c] : [c + d, c - d];
    for (const idx of indices) {
      if (idx < 0 || idx >= items.length) continue;
      const it = items[idx]!;
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      ordered.push(it);
    }
  }
  return ordered;
}

export async function prefetchStreamReelsAggressive(
  items: StreamFeedItem[],
  signal: AbortSignal,
  maxParallel = 50,
  centerFlatIndex?: number,
): Promise<void> {
  const ordered =
    centerFlatIndex !== undefined && items.length > 0
      ? orderStreamItemsByProximity(items, centerFlatIndex).filter((i) => i.media_type === 'video')
      : items.filter((i) => i.media_type === 'video');
  if (ordered.length === 0) return;

  let index = 0;
  const worker = async () => {
    while (!signal.aborted) {
      const i = index++;
      if (i >= ordered.length) break;
      await prefetchStreamReelItem(ordered[i]).catch(() => undefined);
    }
  };

  const n = Math.min(maxParallel, ordered.length);
  await Promise.all(Array.from({ length: n }, () => worker()));
}

/** Fire-and-forget neighbor window so the next swipe is almost always cache-hot. */
export async function prefetchStreamReelNeighbors(
  items: StreamFeedItem[],
  centerFlatIndex: number,
  halfSpan = 12,
): Promise<void> {
  if (items.length === 0) return;
  const c = Math.max(0, Math.min(centerFlatIndex, items.length - 1));
  const seen = new Set<string>();
  const toRun: StreamFeedItem[] = [];
  for (let d = 0; d <= halfSpan; d++) {
    const indices = d === 0 ? [c] : [c + d, c - d];
    for (const idx of indices) {
      if (idx < 0 || idx >= items.length) continue;
      const it = items[idx]!;
      if (it.media_type !== 'video' || seen.has(it.id)) continue;
      seen.add(it.id);
      toRun.push(it);
    }
  }
  await Promise.allSettled(toRun.map((it) => prefetchStreamReelItem(it)));
}
