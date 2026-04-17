/**
 * Optional **server-side** FFmpeg SDR transcode for stream video uploads.
 *
 * Set **`EXPO_PUBLIC_STREAM_VIDEO_SDR_TRANSCODE_URL`** (e.g. `https://your-host:8787`) to the
 * Docker service in `docker/stream-video-sdr/`. The app POSTs the clip; the service returns MP4
 * bytes (H.264 + AAC, Rec.709 tagged). Works in **Expo Go** as long as the device can reach the URL.
 */

import * as LegacyFileSystem from 'expo-file-system/legacy';
import { File } from 'expo-file-system';
import { materializeLibraryMediaFromCandidates } from './streamsService';

declare const __DEV__: boolean;

function transcodeBaseUrl(): string | null {
  const raw = typeof process !== 'undefined' ? process.env?.EXPO_PUBLIC_STREAM_VIDEO_SDR_TRANSCODE_URL : '';
  const u = (raw ?? '').trim();
  if (!u || (!u.startsWith('http://') && !u.startsWith('https://'))) return null;
  return u.replace(/\/$/, '');
}

function transcodeApiKey(): string | undefined {
  const k = typeof process !== 'undefined' ? process.env?.EXPO_PUBLIC_STREAM_VIDEO_SDR_TRANSCODE_KEY : '';
  const t = (k ?? '').trim();
  return t.length > 0 ? t : undefined;
}

export function isStreamVideoRemoteSdrTranscodeConfigured(): boolean {
  return transcodeBaseUrl() != null;
}

function guessMimeForUpload(uri: string): string {
  const l = uri.toLowerCase();
  if (l.includes('.mov') || l.includes('quicktime')) return 'video/quicktime';
  return 'video/mp4';
}

function guessNameForUpload(uri: string): string {
  const base = uri.split('?')[0]?.split('/').pop() ?? 'clip.mov';
  return base.length > 80 ? `${base.slice(0, 80)}` : base;
}

async function writeArrayBufferToCacheMp4(ab: ArrayBuffer): Promise<string> {
  const base = LegacyFileSystem.cacheDirectory;
  if (!base) throw new Error('No cache directory — cannot save transcoded video.');
  const dest = `${base}wakelink-stream-sdr-${Date.now()}.mp4`;
  const bytes = new Uint8Array(ab);
  const f = new File(dest);
  try {
    if (f.exists) f.delete();
  } catch {
    /* ignore */
  }
  f.create({ overwrite: true });
  f.write(bytes);
  const out = dest.startsWith('file://') ? dest : `file://${dest}`;
  return out;
}

/**
 * POST `video` multipart to `{base}/transcode`, write MP4 to cache, return `file://` URI.
 */
export async function transcodeStreamVideoToSdrViaRemote(localUri: string, signal?: AbortSignal): Promise<string> {
  const base = transcodeBaseUrl();
  if (!base) throw new Error('Remote SDR transcode URL is not configured.');

  const fileUri = await materializeLibraryMediaFromCandidates([localUri.trim()], true);
  const uploadUri = fileUri.startsWith('file') ? fileUri : `file://${fileUri}`;
  const url = `${base}/transcode`;
  const form = new FormData();
  form.append(
    'video',
    {
      uri: uploadUri,
      type: guessMimeForUpload(fileUri),
      name: guessNameForUpload(fileUri),
    } as unknown as Blob,
  );

  const headers: HeadersInit = {};
  const key = transcodeApiKey();
  if (key) (headers as Record<string, string>)['x-stream-transcode-key'] = key;

  const res = await fetch(url, { method: 'POST', body: form, headers, signal });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`SDR transcode HTTP ${res.status}: ${errText.slice(0, 400)}`);
  }
  const ct = res.headers.get('content-type') ?? '';
  if (!ct.includes('video') && !ct.includes('octet-stream') && !ct.includes('application')) {
    if (__DEV__) {
      console.warn('[streamVideoRemoteTranscode] unexpected Content-Type', ct);
    }
  }
  const ab = await res.arrayBuffer();
  if (!ab || ab.byteLength < 1024) {
    throw new Error('SDR transcode returned empty or tiny body.');
  }
  return writeArrayBufferToCacheMp4(ab);
}
