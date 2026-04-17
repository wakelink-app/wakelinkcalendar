/**
 * Temporary playback cache bypass for stream reels.
 *
 * - Unsigned HTTP(S): append `wl_play_cb` query param (CDN / intermediary cache).
 * - Supabase signed URLs (`token=` / `/object/sign/`): **do not** mutate the query string;
 *   send `Cache-Control` / `Pragma` headers instead (expo-av / expo-image support `headers`).
 * - Local `file://` / `content://` / `ph:`: leave unchanged (disk path is already session-specific).
 */

export type StreamPlaybackCacheTweak = {
  uri: string;
  headers?: Record<string, string>;
  /** How cache bypass was applied (Metro diagnostics). */
  strategy: 'query_param' | 'http_headers' | 'none';
};

function looksLikeSignedStorageUrl(u: string): boolean {
  const l = u.toLowerCase();
  return l.includes('token=') || l.includes('/object/sign/');
}

export function tweakPlaybackHttpUri(uri: string): StreamPlaybackCacheTweak {
  const t = uri.trim();
  if (!t) return { uri: t, strategy: 'none' };
  const l = t.toLowerCase();
  if (
    l.startsWith('file:') ||
    l.startsWith('content:') ||
    l.startsWith('ph:') ||
    l.startsWith('asset:')
  ) {
    return { uri: t, strategy: 'none' };
  }
  if (!l.startsWith('http://') && !l.startsWith('https://')) {
    return { uri: t, strategy: 'none' };
  }
  if (looksLikeSignedStorageUrl(t)) {
    return {
      uri: t,
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
      },
      strategy: 'http_headers',
    };
  }
  const sep = t.includes('?') ? '&' : '?';
  return { uri: `${t}${sep}wl_play_cb=${Date.now()}`, strategy: 'query_param' };
}
