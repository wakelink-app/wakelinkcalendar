/**
 * Ephemeral Streams (Reels) — Supabase table `streams` + bucket `streams`.
 */

import { File, Paths } from 'expo-file-system';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import { supabase } from '../utils/supabase';

declare const __DEV__: boolean;

export const STREAMS_BUCKET = 'streams';
export const STREAMS_PAGE_SIZE = 50;
export const STREAM_MAX_VIDEO_SECONDS = 25;
export const STREAM_CAPTION_MAX = 500;

/**
 * RN **`fetch(file://…)`** often returns **200 + empty body** for camera-roll / encoded videos, so `blob.size`
 * is 0 and Storage ends up with a **0-byte object** (reels then fail with `Content-Length: 0` on every URL).
 *
 * Expo SDK 54+ **`new File(uri)` only allows `file:` URLs** (native `validatePath` requires `url.isFileURL`).
 * Library assets are often **`ph:` / `content:` / `assets-library:`** — materialize a real **`file:`** in
 * cache (copy → base64 read/write for photos → `fetch` + byte write), then read via **`File.bytes()`**.
 */

function streamMaterializeExt(isVideo: boolean, sourceLower: string): string {
  if (isVideo) {
    if (sourceLower.includes('.mov') || sourceLower.includes('quicktime')) return 'mov';
    return 'mp4';
  }
  return 'jpg';
}

async function cleanupMaterializeDest(dest: string): Promise<void> {
  await LegacyFileSystem.deleteAsync(dest, { idempotent: true }).catch(() => undefined);
}

async function verifyNonEmptyCacheFile(dest: string): Promise<boolean> {
  const fi = await LegacyFileSystem.getInfoAsync(dest);
  return fi.exists && fi.size > 0;
}

/** Write bytes to a new `file:` path (SDK 54 `File.write` accepts `Uint8Array`). */
function writeUint8ArrayToFileUri(dest: string, bytes: Uint8Array): void {
  const out = new File(dest);
  try {
    if (out.exists) out.delete();
  } catch {
    /* ignore */
  }
  out.create({ overwrite: true });
  out.write(bytes);
}

/**
 * Turn a single library / sandbox URI into a **`file:`** cache path for preview + upload.
 * Tries `copyAsync`, then base64 round-trip (photos), then `fetch` + byte write (videos / fallback).
 */
export async function materializeLibraryMediaToCacheFileUri(
  sourceUri: string,
  isVideo: boolean,
): Promise<string> {
  const t = sourceUri.trim();
  const lower = t.toLowerCase();
  if (lower.startsWith('file:')) return t;

  const base = LegacyFileSystem.cacheDirectory;
  if (!base) {
    throw new Error('No cache directory — cannot read this media.');
  }

  const ext = streamMaterializeExt(isVideo, lower);
  const dest = `${base}wakelink-stream-mat-${Date.now()}.${ext}`;

  try {
    await LegacyFileSystem.copyAsync({ from: t, to: dest });
    if (await verifyNonEmptyCacheFile(dest)) return dest;
  } catch {
    /* next */
  }
  await cleanupMaterializeDest(dest);

  if (!isVideo) {
    try {
      const b64 = await LegacyFileSystem.readAsStringAsync(t, {
        encoding: LegacyFileSystem.EncodingType.Base64,
      });
      if (b64 && b64.length > 0) {
        await LegacyFileSystem.writeAsStringAsync(dest, b64, {
          encoding: LegacyFileSystem.EncodingType.Base64,
        });
        if (await verifyNonEmptyCacheFile(dest)) return dest;
      }
    } catch {
      /* next */
    }
    await cleanupMaterializeDest(dest);
  }

  try {
    const res = await fetch(t);
    if (!res.ok) throw new Error(String(res.status));
    const ab = await res.arrayBuffer();
    const bytes = new Uint8Array(ab);
    if (bytes.byteLength < 1) throw new Error('empty body');
    writeUint8ArrayToFileUri(dest, bytes);
    if (await verifyNonEmptyCacheFile(dest)) return dest;
  } catch {
    /* next */
  }
  await cleanupMaterializeDest(dest);

  throw new Error(
    isVideo
      ? 'Could not read this video from your library. If it is in iCloud, open Photos and wait until it finishes downloading, then try again.'
      : 'Could not read this photo from your library.',
  );
}

/**
 * Try several URIs from `getAssetInfoAsync` / `Asset` (Android often exposes **`file:`** on `uri`;
 * iCloud may populate **`localUri`** after download).
 */
export async function materializeLibraryMediaFromCandidates(
  candidates: string[],
  isVideo: boolean,
): Promise<string> {
  const uniq = [...new Set(candidates.map((u) => u.trim()).filter(Boolean))];
  for (const s of uniq) {
    if (s.toLowerCase().startsWith('file:')) return s;
  }
  let last: unknown;
  for (const s of uniq) {
    try {
      return await materializeLibraryMediaToCacheFileUri(s, isVideo);
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error('Could not read media from library.');
}

async function readLocalBytesForUpload(localUri: string, isVideoHint: boolean): Promise<Uint8Array> {
  const u = localUri.trim();
  const lower = u.toLowerCase();

  const isFileUrl = lower.startsWith('file:');
  const isLibraryLike =
    lower.startsWith('content:') ||
    lower.startsWith('ph:') ||
    lower.startsWith('assets-library:') ||
    lower.startsWith('asset:');

  let tempCopy: string | null = null;
  let readUri = u;

  try {
    if (!isFileUrl && isLibraryLike) {
      const mat = await materializeLibraryMediaToCacheFileUri(u, isVideoHint);
      readUri = mat;
      if (mat !== u) tempCopy = mat;
    }

    if (readUri.toLowerCase().startsWith('file:')) {
      const f = new File(readUri);
      if (!f.exists) {
        throw new Error(`Local media not found: ${readUri.slice(0, 160)}`);
      }
      const bytes = await f.bytes();
      if (bytes.byteLength < 1) {
        throw new Error('Local media has 0 bytes — pick another clip or export again.');
      }
      return bytes;
    }

    const res = await fetch(readUri);
    if (!res.ok) {
      throw new Error(`Could not read media (${res.status}): ${readUri.slice(0, 120)}`);
    }
    const blob = await res.blob();
    if (!blob || blob.size < 1) {
      throw new Error('Could not read media for upload (empty body).');
    }
    return new Uint8Array(await new Response(blob).arrayBuffer());
  } finally {
    if (tempCopy) {
      void LegacyFileSystem.deleteAsync(tempCopy, { idempotent: true });
    }
  }
}

function listEntrySizeBytes(entry: { metadata?: { size?: number } }): number | null {
  const s = entry.metadata?.size;
  if (typeof s === 'number' && s >= 0) return s;
  return null;
}

/** `userId/streamId/media.mp4` → folder + file name for Storage `list()`. */
function parseStreamObjectFolderAndName(objectPath: string): { folder: string; fileName: string } | null {
  const t = objectPath.replace(/^\/+/, '').trim();
  if (!t) return null;
  const i = t.lastIndexOf('/');
  if (i <= 0) return null;
  return { folder: t.slice(0, i), fileName: t.slice(i + 1) };
}

function isLikelyZeroByteBodyError(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes('zero_byte_media_response') ||
    m.includes('empty blob') ||
    m.includes('0 bytes') ||
    m.includes('content-length: 0') ||
    m.includes('empty arraybuffer') ||
    m.includes('body is 0 bytes')
  );
}

/** True when every non–createSignedUrl step looks like an empty Storage body (not e.g. HTML/wrong codec). */
function playbackAttemptsIndicateZeroByteObject(attempts: string[]): boolean {
  const meaningful = attempts.filter((a) => !a.startsWith('createSignedUrl('));
  if (meaningful.length === 0) return false;
  return meaningful.every((a) => isLikelyZeroByteBodyError(a));
}

/** When SDK/HTTP already hint at 0-byte body, confirm via listing (avoids 3 useless identical GETs). */
async function storageListShowsObjectZeroBytes(objectPath: string): Promise<boolean> {
  const parsed = parseStreamObjectFolderAndName(objectPath);
  if (!parsed) return false;
  const { data, error } = await supabase.storage.from(STREAMS_BUCKET).list(parsed.folder, { limit: 100 });
  if (error || !data?.length) return false;
  const entry = data.find((f) => f.name === parsed.fileName);
  if (!entry) return false;
  return listEntrySizeBytes(entry) === 0;
}

export function generateStreamId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export type StreamDurationHours = 3 | 6 | 9 | 12;

export type StreamOwnerPreview = {
  full_name: string | null;
  photo_url: string | null;
  /** Completed bookings as host — drives `OrbitingRing` tier (same as profile / checkout). */
  total_bookings: number;
};

export type StreamFeedItem = {
  id: string;
  owner_id: string;
  media_type: 'image' | 'video';
  media_path: string;
  thumb_path: string | null;
  caption: string;
  duration_hours: StreamDurationHours;
  expires_at: string;
  created_at: string;
  media_url: string;
  thumb_url: string | null;
  /** Set when an image stream is created; which bundled ambient bed to play. */
  photo_ambient_index?: number | null;
  owner: StreamOwnerPreview;
};

type StreamOwnerRowDb = {
  full_name: string | null;
  photo_url: string | null;
  total_bookings?: number | null;
};

type StreamRowDb = {
  id: string;
  owner_id: string;
  media_type: 'image' | 'video';
  media_path: string;
  thumb_path: string | null;
  caption: string;
  duration_hours: number;
  expires_at: string;
  created_at: string;
  photo_ambient_index?: number | null;
  owner: StreamOwnerRowDb | StreamOwnerRowDb[] | null;
};

function publicUrl(path: string): string {
  const { data } = supabase.storage.from(STREAMS_BUCKET).getPublicUrl(path);
  return data.publicUrl;
}

function streamsReadSignedUrlsEnabled(): boolean {
  const v = process.env.EXPO_PUBLIC_STREAMS_USE_SIGNED_READ_URLS;
  return v === '1' || v === 'true' || v === 'yes';
}

/** Signed URL lifetime: until stream expiry + slack, clamped for Supabase limits. */
function signedUrlTtlSeconds(streamExpiresAtIso: string): number {
  const ms = new Date(streamExpiresAtIso).getTime() - Date.now();
  const sec = Math.ceil(ms / 1000) + 3600;
  return Math.min(Math.max(sec, 3600), 60 * 60 * 24 * 7);
}

async function objectReadUrl(path: string, streamExpiresAtIso: string): Promise<string> {
  if (!streamsReadSignedUrlsEnabled()) {
    return publicUrl(path);
  }
  const ttl = signedUrlTtlSeconds(streamExpiresAtIso);
  const { data, error } = await supabase.storage.from(STREAMS_BUCKET).createSignedUrl(path, ttl);
  if (error || !data?.signedUrl) {
    if (__DEV__) {
      console.warn('[streamsService] createSignedUrl failed, using public URL', path, error?.message);
    }
    return publicUrl(path);
  }
  return data.signedUrl;
}

function normalizeOwner(o: StreamRowDb['owner']): StreamOwnerPreview {
  let row: StreamOwnerRowDb | null = null;
  if (o && !Array.isArray(o)) row = o;
  else if (Array.isArray(o) && o[0]) row = o[0];
  if (!row) return { full_name: null, photo_url: null, total_bookings: 0 };
  const tb = row.total_bookings;
  const total_bookings =
    typeof tb === 'number' && !Number.isNaN(tb) ? Math.max(0, Math.floor(tb)) : 0;
  return {
    full_name: row.full_name,
    photo_url: row.photo_url,
    total_bookings,
  };
}

function mapRowWithResolvedUrls(
  row: StreamRowDb,
  media_url: string,
  thumb_url: string | null,
): StreamFeedItem {
  const pai = row.photo_ambient_index;
  const photo_ambient_index =
    typeof pai === 'number' && Number.isFinite(pai) ? Math.floor(pai) : null;
  return {
    id: row.id,
    owner_id: row.owner_id,
    media_type: row.media_type,
    media_path: row.media_path,
    thumb_path: row.thumb_path,
    caption: row.caption ?? '',
    duration_hours: row.duration_hours as StreamDurationHours,
    expires_at: row.expires_at,
    created_at: row.created_at,
    media_url,
    thumb_url,
    photo_ambient_index,
    owner: normalizeOwner(row.owner),
  };
}

/** All non-expired stream ids (capped for client shuffle). */
export async function fetchActiveStreamIds(maxIds = 2000): Promise<string[]> {
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from('streams')
    .select('id')
    .gt('expires_at', now)
    .limit(maxIds);

  if (error) {
    if (__DEV__) console.error('[streamsService] fetchActiveStreamIds', error);
    throw error;
  }
  return (data ?? []).map((r: { id: string }) => r.id);
}

export async function fetchStreamsByIds(ids: string[]): Promise<StreamFeedItem[]> {
  if (ids.length === 0) return [];
  const { data, error } = await supabase
    .from('streams')
    .select(
      `
      id,
      owner_id,
      media_type,
      media_path,
      thumb_path,
      caption,
      duration_hours,
      expires_at,
      created_at,
      photo_ambient_index,
      owner:user_profiles (
        full_name,
        photo_url,
        total_bookings
      )
    `
    )
    .in('id', ids);

  if (error) {
    if (__DEV__) console.error('[streamsService] fetchStreamsByIds', error);
    throw error;
  }

  const rows = (data ?? []) as StreamRowDb[];
  return Promise.all(
    rows.map(async (row) => {
      const media_url = await objectReadUrl(row.media_path, row.expires_at);
      assertMediaUrlMatchesStoragePath(row.media_path, media_url);
      const thumb_url = row.thumb_path
        ? await objectReadUrl(row.thumb_path, row.expires_at)
        : null;
      return mapRowWithResolvedUrls(row, media_url, thumb_url);
    }),
  );
}

function normalizeStreamUploadContentType(params: {
  mediaType: 'image' | 'video';
  mimeType: string;
  fileExt: string;
}): string {
  const ext = params.fileExt.toLowerCase().replace(/^\./, '');
  if (params.mediaType === 'image') {
    if (ext === 'png') return 'image/png';
    if (ext === 'webp') return 'image/webp';
    return 'image/jpeg';
  }
  if (ext === 'mp4' || ext === 'm4v') return 'video/mp4';
  if (ext === 'mov') return 'video/quicktime';
  return params.mimeType.includes('quicktime') ? 'video/quicktime' : 'video/mp4';
}

export async function uploadStreamFile(params: {
  userId: string;
  streamId: string;
  localUri: string;
  mediaType: 'image' | 'video';
  mimeType: string;
  fileExt: string;
}): Promise<{ media_path: string; publicUrl: string; contentType: string; sizeBytes: number }> {
  const { userId, streamId, localUri, mediaType, mimeType, fileExt } = params;
  const fileName = `media.${fileExt.replace(/^\./, '')}`;
  const media_path = `${userId}/${streamId}/${fileName}`;
  const contentType = normalizeStreamUploadContentType({ mediaType, mimeType, fileExt });

  const rawBytes = await readLocalBytesForUpload(localUri, mediaType === 'video');
  if (__DEV__) {
    console.warn('[streamsService] uploadStreamFile — preflight', {
      bucket: STREAMS_BUCKET,
      media_path,
      fileName,
      mimeType,
      fileExt,
      contentType,
      localUriPreview: localUri.slice(0, 96),
      byteLengthBeforeUpload: rawBytes.byteLength,
    });
  }
  /**
   * Pass **Uint8Array** (not `Blob`). RN often throws "creating blobs from array buffer… is not
   * supported"; Supabase only wraps `instanceof Blob` in FormData — raw typed arrays use the
   * direct body path with `content-type` (see `@supabase/storage-js` uploadOrUpdate).
   */
  const uploadBody =
    rawBytes.byteOffset === 0 && rawBytes.byteLength === rawBytes.buffer.byteLength
      ? rawBytes
      : new Uint8Array(rawBytes.buffer.slice(rawBytes.byteOffset, rawBytes.byteOffset + rawBytes.byteLength));

  const { error } = await supabase.storage.from(STREAMS_BUCKET).upload(media_path, uploadBody, {
    contentType,
    upsert: true,
    cacheControl: '3600',
  });

  if (error) {
    if (__DEV__) console.error('[streamsService] upload', error);
    throw error;
  }

  const folder = `${userId}/${streamId}`;
  const { data: listed, error: listErr } = await supabase.storage.from(STREAMS_BUCKET).list(folder, {
    limit: 30,
  });
  if (listErr) {
    if (__DEV__) console.warn('[streamsService] post-upload list failed', listErr.message, folder);
  } else {
    const entry = listed?.find((f) => f.name === fileName);
    if (!entry && __DEV__) {
      console.warn('[streamsService] post-upload verify: object not in listing yet', fileName, folder);
    }
    const listedSize = entry ? listEntrySizeBytes(entry) : null;
    if (listedSize === 0) {
      throw new Error(
        `[streamsService] Upload finished but Storage lists "${fileName}" as 0 bytes — do not publish this stream.`,
      );
    }
  }

  const publicUrlFinal = publicUrl(media_path);
  if (__DEV__) {
    console.warn('[streamsService] upload OK', {
      media_path,
      contentType,
      sizeBytes: rawBytes.byteLength,
      publicUrl: publicUrlFinal,
      signedReads: streamsReadSignedUrlsEnabled(),
    });
  }

  return { media_path, publicUrl: publicUrlFinal, contentType, sizeBytes: rawBytes.byteLength };
}

/** Poster frame for reels video (`thumb.jpg` next to `media.*` in the same bucket). */
export async function uploadStreamThumbnailFile(params: {
  userId: string;
  streamId: string;
  localUri: string;
}): Promise<{ thumb_path: string }> {
  const { userId, streamId, localUri } = params;
  const thumb_path = `${userId}/${streamId}/thumb.jpg`;

  const rawBytes = await readLocalBytesForUpload(localUri, false);
  const thumbBody =
    rawBytes.byteOffset === 0 && rawBytes.byteLength === rawBytes.buffer.byteLength
      ? rawBytes
      : new Uint8Array(rawBytes.buffer.slice(rawBytes.byteOffset, rawBytes.byteOffset + rawBytes.byteLength));

  const { error } = await supabase.storage.from(STREAMS_BUCKET).upload(thumb_path, thumbBody, {
    contentType: 'image/jpeg',
    upsert: true,
    cacheControl: '3600',
  });

  if (error) {
    if (__DEV__) console.error('[streamsService] thumb upload', error);
    throw error;
  }

  const thumbPublic = publicUrl(thumb_path);
  if (__DEV__) {
    console.warn('[streamsService] thumb upload OK', { thumb_path, publicUrl: thumbPublic });
  }

  return { thumb_path };
}

export async function createStreamRecord(params: {
  streamId: string;
  ownerId: string;
  media_type: 'image' | 'video';
  media_path: string;
  thumb_path: string | null;
  caption: string;
  duration_hours: StreamDurationHours;
  /** Random 0..tracks-1 when `media_type` is `image`; omit or null for video. */
  photo_ambient_index?: number | null;
}): Promise<void> {
  const expires = new Date(Date.now() + params.duration_hours * 60 * 60 * 1000).toISOString();
  const row: Record<string, unknown> = {
    id: params.streamId,
    owner_id: params.ownerId,
    media_type: params.media_type,
    media_path: params.media_path,
    thumb_path: params.thumb_path,
    caption: params.caption.trim().slice(0, STREAM_CAPTION_MAX),
    duration_hours: params.duration_hours,
    expires_at: expires,
  };
  if (params.media_type === 'image' && typeof params.photo_ambient_index === 'number') {
    row.photo_ambient_index = Math.floor(params.photo_ambient_index);
  } else {
    row.photo_ambient_index = null;
  }
  const { error } = await supabase.from('streams').insert(row);

  if (error) {
    if (__DEV__) console.error('[streamsService] createStreamRecord', error);
    throw error;
  }
}

function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message || String(e);
  return String(e);
}

/** Thrown when HTTP/Storage returns **200 + 0 body** (empty object, wrong path, or broken upload). */
export type ZeroByteProbeMeta = {
  bucket: string;
  storagePath: string | null;
  phase: string;
  requestUrlMasked: string;
  httpStatus: number | null;
  contentType: string | null;
  contentLengthHeader: string | null;
  bytesRead: number;
  listMetadataSize?: number | null;
  objectMissingInList?: boolean;
};

export class ZeroByteMediaResponseError extends Error {
  static readonly code = 'ZERO_BYTE_MEDIA_RESPONSE' as const;
  readonly code = ZeroByteMediaResponseError.code;
  constructor(
    message: string,
    public readonly meta: ZeroByteProbeMeta,
  ) {
    super(message);
    this.name = 'ZeroByteMediaResponseError';
  }
}

export function isZeroByteMediaResponseError(e: unknown): e is ZeroByteMediaResponseError {
  return e instanceof ZeroByteMediaResponseError;
}

/** Strip signed-token query for logs (keep path so we can verify object identity). */
export function maskStorageUrlForLog(u: string): string {
  try {
    const x = new URL(u);
    if (x.searchParams.has('token')) {
      x.searchParams.set('token', '…REDACTED…');
    }
    return x.toString().length > 280 ? `${x.toString().slice(0, 280)}…` : x.toString();
  } catch {
    return u.length > 280 ? `${u.slice(0, 280)}…` : u;
  }
}

/**
 * Signed Storage URLs embed auth in `token=` / `/object/sign/` — **do not** add `Authorization: Bearer`.
 */
function shouldOmitBearerForStorageDownload(url: string): boolean {
  const u = url.toLowerCase();
  return u.includes('/object/sign/') || u.includes('token=');
}

/**
 * Parse object key under bucket `streams` from a Supabase Storage **public** or **signed** media URL.
 * Returns `null` if URL is not a recognized Storage shape (custom domain, etc.).
 */
export function objectPathFromSupabaseMediaUrl(mediaUrl: string): string | null {
  try {
    const pathname = new URL(mediaUrl).pathname;
    const markers = [
      '/storage/v1/object/public/streams/',
      '/storage/v1/object/sign/streams/',
      '/storage/v1/object/authenticated/streams/',
    ] as const;
    for (const m of markers) {
      const i = pathname.indexOf(m);
      if (i !== -1) {
        return pathname.slice(i + m.length).replace(/^\/+/, '');
      }
    }
  } catch {
    /* ignore */
  }
  return null;
}

function normalizeStoragePathKey(p: string): string {
  return decodeURIComponent(p.replace(/^\/+/, '').trim());
}

/** Dev-only: `streams.media_path` should match the object segment in `media_url`. */
export function assertMediaUrlMatchesStoragePath(media_path: string, media_url: string): void {
  if (typeof __DEV__ === 'undefined' || !__DEV__) return;
  const inferred = objectPathFromSupabaseMediaUrl(media_url);
  if (!inferred) return;
  const a = normalizeStoragePathKey(media_path);
  const b = normalizeStoragePathKey(inferred);
  if (a !== b) {
    console.warn('[streamsService] media_path / media_url object mismatch — check DB + signed URL generation', {
      media_path: a,
      inferredFromMediaUrl: b,
      media_url: maskStorageUrlForLog(media_url),
    });
  }
}

async function listMetadataSizeForObject(objectPath: string): Promise<{
  size: number | null;
  missing: boolean;
}> {
  const parsed = parseStreamObjectFolderAndName(objectPath);
  if (!parsed) return { size: null, missing: true };
  const { data, error } = await supabase.storage.from(STREAMS_BUCKET).list(parsed.folder, { limit: 100 });
  if (error || !data?.length) return { size: null, missing: true };
  const entry = data.find((f) => f.name === parsed.fileName);
  if (!entry) return { size: null, missing: true };
  return { size: listEntrySizeBytes(entry), missing: false };
}

export type ReelStorageDebugSnapshot = {
  bucket: string;
  storagePath: string;
  feedUrlMasked: string;
  mediaUrlDecodedPath: string | null;
  pathMatchesFeedUrl: boolean | null;
  signedUrlFreshMasked: string | null;
  createSignedUrlError: string | null;
  listFolder: string | null;
  listEntry: { name: string; metadataSize: number | null } | null;
  headProbes: Array<{
    label: string;
    status: number | null;
    contentType: string | null;
    contentLength: string | null;
    note?: string;
  }>;
};

/**
 * Dev-oriented: bucket, paths, fresh signed URL (masked), Storage `list` metadata, and **HEAD** probes
 * for feed URL / signed / public (status, Content-Type, Content-Length).
 */
export async function debugReelStorageSource(params: {
  storagePath: string;
  feedUrl: string;
  streamExpiresAtIso: string;
}): Promise<ReelStorageDebugSnapshot> {
  const { storagePath, feedUrl, streamExpiresAtIso } = params;
  const bucket = STREAMS_BUCKET;
  const parsed = parseStreamObjectFolderAndName(storagePath);
  let listEntry: ReelStorageDebugSnapshot['listEntry'] = null;
  const listFolder = parsed?.folder ?? null;
  if (parsed) {
    const { data, error } = await supabase.storage.from(bucket).list(parsed.folder, { limit: 100 });
    if (!error && data?.length) {
      const ent = data.find((f) => f.name === parsed.fileName);
      if (ent) {
        listEntry = { name: ent.name, metadataSize: listEntrySizeBytes(ent) };
      }
    }
  }

  const ttl = signedUrlTtlSeconds(streamExpiresAtIso);
  const { data: signData, error: signErr } = await supabase.storage.from(bucket).createSignedUrl(storagePath, ttl);
  const signedFresh = signData?.signedUrl ?? null;

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  const headersFor = (url: string): Record<string, string> => {
    const h: Record<string, string> = {};
    const omitBearer = shouldOmitBearerForStorageDownload(url);
    if (!omitBearer && token) h.Authorization = `Bearer ${token}`;
    return h;
  };

  const headProbes: ReelStorageDebugSnapshot['headProbes'] = [];
  const runHead = async (label: string, url: string) => {
    try {
      const res = await fetch(url, { method: 'HEAD', headers: headersFor(url), redirect: 'follow' });
      headProbes.push({
        label,
        status: res.status,
        contentType: res.headers.get('content-type'),
        contentLength: res.headers.get('content-length'),
      });
    } catch (e) {
      headProbes.push({
        label,
        status: null,
        contentType: null,
        contentLength: null,
        note: errMsg(e),
      });
    }
  };

  await runHead('feedUrl', feedUrl);
  if (signedFresh) await runHead('freshSignedUrl', signedFresh);
  const pub = supabase.storage.from(bucket).getPublicUrl(storagePath).data.publicUrl;
  if (pub) await runHead('getPublicUrl', pub);

  const decoded = objectPathFromSupabaseMediaUrl(feedUrl);
  const pathMatches =
    decoded == null ? null : normalizeStoragePathKey(decoded) === normalizeStoragePathKey(storagePath);

  const snapshot: ReelStorageDebugSnapshot = {
    bucket,
    storagePath,
    feedUrlMasked: maskStorageUrlForLog(feedUrl),
    mediaUrlDecodedPath: decoded,
    pathMatchesFeedUrl: pathMatches,
    signedUrlFreshMasked: signedFresh ? maskStorageUrlForLog(signedFresh) : null,
    createSignedUrlError: signErr?.message ?? null,
    listFolder,
    listEntry,
    headProbes,
  };

  if (__DEV__) {
    console.warn('[debugReelStorageSource]', JSON.stringify(snapshot, null, 2));
  }
  return snapshot;
}

/** Metro filter: `STREAM_REEL_PLAYBACK` */
function logStreamReelPlaybackFailure(objectPath: string, attempts: string[]): void {
  if (typeof __DEV__ === 'undefined' || !__DEV__) return;
  const zeroBytes =
    attempts.some((a) => a.includes('Content-Length: 0')) ||
    attempts.some((a) => a.includes('empty Blob')) ||
    attempts.some((a) => a.includes('empty arrayBuffer'));
  const hint = zeroBytes
    ? '\nHINT: Supabase is returning **0-byte** bodies for this `media_path`. That almost always means the object was uploaded empty (common cause: **`fetch(file://…)` returned an empty body** on RN). Fix: delete this stream row + Storage object, then **re-upload** with an app build that reads local files via `expo-file-system` (already patched in `readLocalBytesForUpload`).\n'
    : '';
  console.error(
    [
      '',
      'STREAM_REEL_PLAYBACK — every download step failed (search Metro for this string)',
      `objectPath: ${objectPath}`,
      ...attempts.map((line, i) => `  ${i + 1}. ${line}`),
      hint,
      '',
    ].join('\n'),
  );
}

/** Hermes / RN: `blob.arrayBuffer()` can be empty; `new Response(blob).arrayBuffer()` is more reliable. */
async function blobToUint8Array(data: Blob): Promise<Uint8Array> {
  if (typeof data.size === 'number' && data.size === 0) {
    let hint = '';
    try {
      hint = await data.text();
    } catch {
      /* ignore */
    }
    throw new Error(
      `Storage returned an empty Blob (0 bytes). ${hint ? `Body preview: ${hint.slice(0, 200)}` : 'No body text.'}`,
    );
  }
  const ab = await new Response(data).arrayBuffer();
  return new Uint8Array(ab);
}

function xhrGetArrayBuffer(url: string, headers: Record<string, string>): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.responseType = 'arraybuffer';
    for (const [k, v] of Object.entries(headers)) {
      try {
        xhr.setRequestHeader(k, v);
      } catch {
        /* invalid header */
      }
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const r = xhr.response as ArrayBuffer;
        if (r && r.byteLength > 0) {
          resolve(r);
          return;
        }
        reject(new Error(`XHR ${xhr.status}: empty arrayBuffer`));
        return;
      }
      reject(new Error(`XHR ${xhr.status} ${xhr.statusText || ''}`.trim()));
    };
    xhr.onerror = () => reject(new Error('XHR network error'));
    xhr.send();
  });
}

type UrlDownloadDiag = {
  bucket: string;
  storagePath: string | null;
  phase: string;
};

/**
 * HTTPS GET → bytes. **`fetch` first**; if body is 0 bytes on “success”, **`XMLHttpRequest`** (common RN fix).
 * With **`diag`**, empty bodies throw **`ZeroByteMediaResponseError`** (status / Content-Length / list metadata).
 */
async function downloadUrlToUint8Array(
  url: string,
  headers: Record<string, string>,
  diag?: UrlDownloadDiag,
): Promise<Uint8Array> {
  const res = await fetch(url, { headers, redirect: 'follow' });
  const cl = res.headers.get('content-length');
  const ct = res.headers.get('content-type');
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`fetch ${res.status} ${res.statusText}: ${t.slice(0, 280)}`);
  }
  const ab = await res.arrayBuffer();
  if (ab.byteLength > 0) {
    return new Uint8Array(ab);
  }
  const throwZeroByte = async (xhrDetail?: string): Promise<never> => {
    const lm = diag?.storagePath
      ? await listMetadataSizeForObject(diag.storagePath)
      : { size: null as number | null, missing: true };
    throw new ZeroByteMediaResponseError(
      xhrDetail
        ? `ZERO_BYTE_MEDIA_RESPONSE: ${xhrDetail}`
        : `ZERO_BYTE_MEDIA_RESPONSE: HTTP 200 but body is 0 bytes (phase=${diag?.phase ?? 'http_get'}).`,
      {
        bucket: diag?.bucket ?? STREAMS_BUCKET,
        storagePath: diag?.storagePath ?? null,
        phase: diag?.phase ?? 'http_get',
        requestUrlMasked: maskStorageUrlForLog(url),
        httpStatus: res.status,
        contentType: ct,
        contentLengthHeader: cl,
        bytesRead: 0,
        listMetadataSize: lm.size,
        objectMissingInList: lm.missing,
      },
    );
  };
  if (typeof XMLHttpRequest !== 'undefined') {
    try {
      const xab = await xhrGetArrayBuffer(url, headers);
      if (xab.byteLength > 0) return new Uint8Array(xab);
    } catch (xe) {
      if (diag) {
        await throwZeroByte(`fetch 0 bytes; XHR fallback failed: ${errMsg(xe)} (Content-Length: ${cl ?? 'n/a'})`);
      }
      throw new Error(
        `fetch returned 0 bytes; XHR fallback failed: ${errMsg(xe)} (Content-Length: ${cl ?? 'n/a'})`,
      );
    }
  }
  if (diag) {
    await throwZeroByte();
  }
  throw new Error(
    `HTTP ${res.status} but response body is 0 bytes (Content-Length: ${cl ?? 'n/a'}). Object may be empty in Storage or URL is wrong.`,
  );
}

/** Reject obvious non-video bodies (HTML/JSON from bad URLs or auth errors). */
function assertLooksLikeIsobmffVideo(bytes: Uint8Array): void {
  if (bytes.byteLength < 12) {
    throw new Error(`Downloaded file too small (${bytes.byteLength} bytes).`);
  }
  const b0 = bytes[0]!;
  const b4 = bytes[4]!;
  const b5 = bytes[5]!;
  const b6 = bytes[6]!;
  const b7 = bytes[7]!;
  if (b0 === 0x3c || b0 === 0x7b) {
    throw new Error('Download is not a video (looks like HTML or JSON). Check the storage URL and auth.');
  }
  const isFtyp = b4 === 0x66 && b5 === 0x74 && b6 === 0x79 && b7 === 0x70;
  const isMoov = b4 === 0x6d && b5 === 0x6f && b6 === 0x6f && b7 === 0x76;
  const isMdat = b4 === 0x6d && b5 === 0x64 && b6 === 0x61 && b7 === 0x74;
  if (!isFtyp && !isMoov && !isMdat) {
    throw new Error('Download is not a valid MP4/MOV (missing ftyp/moov/mdat).');
  }
}

/**
 * Download a `streams` bucket object using the Supabase client (respects session + RLS).
 * Writes raw bytes with `File.write(Uint8Array)` — **not** base64 via legacy FS (that can corrupt large clips).
 */
export async function downloadStreamBucketObjectToCache(
  objectPath: string,
  cacheKey: string,
  fileExt: string,
): Promise<string> {
  const { data, error } = await supabase.storage.from(STREAMS_BUCKET).download(objectPath);
  if (error) {
    throw error;
  }
  if (!data) {
    throw new Error('storage download returned empty body');
  }
  let u8: Uint8Array;
  try {
    u8 = data instanceof ArrayBuffer ? new Uint8Array(data) : await blobToUint8Array(data as Blob);
  } catch (e) {
    const lm = await listMetadataSizeForObject(objectPath);
    if (isLikelyZeroByteBodyError(errMsg(e)) || lm.size === 0) {
      throw new ZeroByteMediaResponseError(
        'ZERO_BYTE_MEDIA_RESPONSE: Storage SDK returned an empty or unreadable body.',
        {
          bucket: STREAMS_BUCKET,
          storagePath: objectPath,
          phase: 'storage_sdk_download',
          requestUrlMasked: `${STREAMS_BUCKET}/${objectPath}`,
          httpStatus: 200,
          contentType: null,
          contentLengthHeader: lm.size != null ? String(lm.size) : null,
          bytesRead: 0,
          listMetadataSize: lm.size,
          objectMissingInList: lm.missing,
        },
      );
    }
    throw e;
  }
  assertLooksLikeIsobmffVideo(u8);

  const ext = fileExt.replace(/^\./, '');
  const safeExt = /^[a-z0-9]{1,5}$/i.test(ext) ? ext : 'mp4';
  const outFile = new File(Paths.cache, `wakelink-reel-sdk-${cacheKey}.${safeExt}`);
  if (outFile.exists) {
    try {
      outFile.delete();
    } catch {
      /* ignore */
    }
  }
  outFile.create({ overwrite: true, intermediates: true });
  outFile.write(u8);

  if (__DEV__) {
    console.warn('[streamsService] reel SDK download OK', {
      objectPath,
      bytes: u8.byteLength,
      uri: outFile.uri.slice(0, 96),
    });
  }
  return outFile.uri;
}

function deleteFileIfExists(f: File): void {
  if (!f.exists) return;
  try {
    f.delete();
  } catch {
    /* ignore */
  }
}

/**
 * Download HTTPS → cache file. Uses **`fetch` + `File.write`** only (avoid `File.downloadFileAsync` + `.bytes()`
 * returning **0 bytes** on some RN / iOS builds even when the network payload is valid).
 */
export async function downloadHttpUrlToCacheFile(
  url: string,
  cacheKey: string,
  fileExt: string,
  zeroCtx?: { storagePath: string; phase: string },
): Promise<string> {
  const ext = fileExt.replace(/^\./, '');
  const safeExt = /^[a-z0-9]{1,5}$/i.test(ext) ? ext : 'mp4';
  const destFile = new File(Paths.cache, `wakelink-reel-http-${cacheKey}.${safeExt}`);
  deleteFileIfExists(destFile);

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  const omitBearer = shouldOmitBearerForStorageDownload(url);
  const fetchHeaders: Record<string, string> = {};
  if (!omitBearer && token) fetchHeaders.Authorization = `Bearer ${token}`;

  const diag = zeroCtx
    ? { bucket: STREAMS_BUCKET, storagePath: zeroCtx.storagePath, phase: zeroCtx.phase }
    : undefined;
  const u8 = await downloadUrlToUint8Array(url, fetchHeaders, diag);
  assertLooksLikeIsobmffVideo(u8);
  destFile.create({ overwrite: true, intermediates: true });
  destFile.write(u8);
  return destFile.uri;
}

/**
 * Reel playback file on disk: **SDK `download()`** → **fresh `createSignedUrl` + HTTP** → **`getPublicUrl` + HTTP**
 * → **feed `media_url`**. On total failure, throws with all step messages and logs **`STREAM_REEL_PLAYBACK`** to Metro.
 */
export async function downloadStreamMediaForReelPlayback(params: {
  objectPath: string;
  fallbackReadUrl: string;
  cacheKey: string;
  fileExt: string;
  streamExpiresAtIso: string;
}): Promise<string> {
  const { objectPath, fallbackReadUrl, cacheKey, fileExt, streamExpiresAtIso } = params;
  const ext = fileExt.replace(/^\./, '');
  const safeExt = /^[a-z0-9]{1,5}$/i.test(ext) ? ext : 'mp4';
  const attempts: string[] = [];

  try {
    return await downloadStreamBucketObjectToCache(objectPath, cacheKey, safeExt);
  } catch (e) {
    const line = `storage SDK download(): ${errMsg(e)}`;
    attempts.push(line);
    if (__DEV__) console.warn('[STREAM_REEL_PLAYBACK]', line);

    if (isLikelyZeroByteBodyError(line) && (await storageListShowsObjectZeroBytes(objectPath))) {
      const lm = await listMetadataSizeForObject(objectPath);
      if (__DEV__) {
        await debugReelStorageSource({
          storagePath: objectPath,
          feedUrl: fallbackReadUrl,
          streamExpiresAtIso,
        });
      }
      throw new ZeroByteMediaResponseError(
        'ZERO_BYTE_MEDIA_RESPONSE: Confirmed 0 bytes in Storage (empty or corrupt upload).',
        {
          bucket: STREAMS_BUCKET,
          storagePath: objectPath,
          phase: 'storage_list_confirmed_empty',
          requestUrlMasked: maskStorageUrlForLog(fallbackReadUrl),
          httpStatus: null,
          contentType: null,
          contentLengthHeader: '0',
          bytesRead: 0,
          listMetadataSize: lm.size,
          objectMissingInList: lm.missing,
        },
      );
    }
  }

  const ttl = signedUrlTtlSeconds(streamExpiresAtIso);
  const { data, error } = await supabase.storage.from(STREAMS_BUCKET).createSignedUrl(objectPath, ttl);
  if (!error && data?.signedUrl) {
    try {
      return await downloadHttpUrlToCacheFile(data.signedUrl, cacheKey, safeExt, {
        storagePath: objectPath,
        phase: 'http_fresh_signed_url',
      });
    } catch (e2) {
      if (isZeroByteMediaResponseError(e2)) throw e2;
      const line = `HTTP fresh signedUrl: ${errMsg(e2)}`;
      attempts.push(line);
      if (__DEV__) console.warn('[STREAM_REEL_PLAYBACK]', line);
    }
  } else {
    const line = `createSignedUrl(): ${error?.message ?? 'no signedUrl returned'}`;
    attempts.push(line);
    if (__DEV__) console.warn('[STREAM_REEL_PLAYBACK]', line, { objectPath });
  }

  /** Bucket `streams` is public in migrations — `getPublicUrl` avoids broken / stale signed reads. */
  const { data: pub } = supabase.storage.from(STREAMS_BUCKET).getPublicUrl(objectPath);
  const publicUrl = pub?.publicUrl;
  if (publicUrl) {
    try {
      return await downloadHttpUrlToCacheFile(publicUrl, cacheKey, safeExt, {
        storagePath: objectPath,
        phase: 'http_get_public_url',
      });
    } catch (e3) {
      if (isZeroByteMediaResponseError(e3)) throw e3;
      const line = `HTTP getPublicUrl(): ${errMsg(e3)}`;
      attempts.push(line);
      if (__DEV__) console.warn('[STREAM_REEL_PLAYBACK]', line, { publicUrl: publicUrl.slice(0, 120) });
    }
  } else {
    const line = 'getPublicUrl(): empty publicUrl';
    attempts.push(line);
    if (__DEV__) console.warn('[STREAM_REEL_PLAYBACK]', line);
  }

  try {
    return await downloadHttpUrlToCacheFile(fallbackReadUrl, cacheKey, safeExt, {
      storagePath: objectPath,
      phase: 'http_feed_media_url',
    });
  } catch (e4) {
    const line = `HTTP feed media_url: ${errMsg(e4)}`;
    attempts.push(line);
    if (__DEV__) console.warn('[STREAM_REEL_PLAYBACK]', line);
    if (__DEV__) {
      await debugReelStorageSource({
        storagePath: objectPath,
        feedUrl: fallbackReadUrl,
        streamExpiresAtIso,
      });
    }
    if (isZeroByteMediaResponseError(e4)) {
      throw e4;
    }
    if (playbackAttemptsIndicateZeroByteObject(attempts)) {
      const lm = await listMetadataSizeForObject(objectPath);
      throw new ZeroByteMediaResponseError(
        'ZERO_BYTE_MEDIA_RESPONSE: Every download path returned an empty body — inspect Storage object, DB media_path, and feed URL.',
        {
          bucket: STREAMS_BUCKET,
          storagePath: objectPath,
          phase: 'all_playback_paths_empty',
          requestUrlMasked: maskStorageUrlForLog(fallbackReadUrl),
          httpStatus: null,
          contentType: null,
          contentLengthHeader: null,
          bytesRead: 0,
          listMetadataSize: lm.size,
          objectMissingInList: lm.missing,
        },
      );
    }
    logStreamReelPlaybackFailure(objectPath, attempts);
    throw new Error(attempts.join('\n'));
  }
}
