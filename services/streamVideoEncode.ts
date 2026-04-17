/**
 * Re-encode stream uploads to **H.264 SDR MP4**.
 *
 * 1. **Remote FFmpeg** — when `EXPO_PUBLIC_STREAM_VIDEO_SDR_TRANSCODE_URL` is set (see
 *    `docker/stream-video-sdr/`), the clip is POSTed for SDR H.264; works in **Expo Go** if the URL is reachable.
 * 2. **Native** — `expo-image-and-video-compressor` when not in Expo Go.
 *
 * **Expo Go** without remote URL skips native encode, sets **`encodeRequired: false`**, and returns the
 * **source URI** so publish can still work. For reliable SDR H.264 configure the transcode service or use
 * `npx expo run:ios` / `run:android`.
 */

import Constants, { AppOwnership, ExecutionEnvironment } from 'expo-constants';
import {
  isStreamVideoRemoteSdrTranscodeConfigured,
  transcodeStreamVideoToSdrViaRemote,
} from './streamVideoRemoteTranscode';

declare const __DEV__: boolean;

/** Narrow metadata shape — avoid importing the compressor module at parse time. */
export type StreamVideoCompressorMeta = {
  width: number;
  height: number;
  duration: number;
  size: number;
  bitrate?: number;
  extension: string;
};

export type StreamVideoEncodeResult = {
  uri: string;
  encodedToH264: boolean;
  encodeSucceeded: boolean;
  /**
   * **false** when running in Expo Go, compressor failed to load, or (Expo-like) no H.264 was produced — upload may use source.
   * **true** when compressor loaded — must upload H.264 or block on failure.
   */
  encodeRequired: boolean;
  encodeAttempted: boolean;
  encodeRetried: boolean;
  encodePassCount: number;
  /** True when we skipped native encode (Expo Go, or compressor import/load failure). */
  expoGoSkippedEncode: boolean;
  metaLine?: string;
  hdrHeuristicLikely?: boolean;
  sourceMetadata?: StreamVideoCompressorMeta;
};

function isExpoGo(): boolean {
  try {
    const env = Constants.executionEnvironment;
    if (env === ExecutionEnvironment.StoreClient) return true;
    if (String(env).toLowerCase() === 'storeclient') return true;
    if (Constants.appOwnership === AppOwnership.Expo) return true;
  } catch {
    /* ignore */
  }
  return false;
}

/** True when native H.264 encode is expected to load (not Expo Go / legacy Expo client). */
export function isStreamVideoH264EncodeAvailable(): boolean {
  return !isExpoGo();
}

function inferHdrLikelyFromSource(sourceUri: string, metadata: StreamVideoCompressorMeta | null): boolean {
  const ext = (metadata?.extension ?? '').toLowerCase();
  if (ext === 'mov' || ext === 'hevc' || ext === 'h265') return true;
  const u = sourceUri.toLowerCase();
  if (u.includes('.mov')) return true;
  if (u.includes('.hevc')) return true;
  if (u.includes('.h265')) return true;
  return false;
}

type EncodePreset = {
  maxSize: number;
  speed: 'balanced' | 'fast' | 'ultrafast';
  bitrate: number;
  label: string;
};

const H264_ENCODE_PRESETS: readonly EncodePreset[] = [
  { maxSize: 1080, speed: 'balanced', bitrate: 11_000_000, label: '1080 balanced 11Mbps' },
  { maxSize: 1080, speed: 'fast', bitrate: 8_000_000, label: '1080 fast 8Mbps' },
  { maxSize: 720, speed: 'balanced', bitrate: 9_000_000, label: '720 balanced 9Mbps' },
  { maxSize: 720, speed: 'fast', bitrate: 6_000_000, label: '720 fast 6Mbps' },
  { maxSize: 720, speed: 'fast', bitrate: 4_000_000, label: '720 fast 4Mbps' },
  { maxSize: 540, speed: 'fast', bitrate: 3_500_000, label: '540 fast 3.5Mbps' },
  { maxSize: 540, speed: 'ultrafast', bitrate: 3_000_000, label: '540 ultrafast 3Mbps' },
] as const;

type CompressorModule = typeof import('expo-image-and-video-compressor');

async function tryH264CompressWithModule(
  mod: CompressorModule,
  sourceUri: string,
  preset: EncodePreset,
): Promise<string | null> {
  const outUri = await mod.compress(sourceUri, {
    codec: 'h264',
    maxSize: preset.maxSize,
    speed: preset.speed,
    bitrate: preset.bitrate,
    minimumFileSizeForCompress: 0,
  });
  if (outUri && outUri.length > 0) return outUri;
  return null;
}

function logEncodeOutcome(payload: Record<string, unknown>): void {
  if (!__DEV__) return;
  // eslint-disable-next-line no-console
  console.warn('[streamVideoEncode]', JSON.stringify(payload));
}

function sourceClipFallbackResult(
  sourceUri: string,
  params: {
    hdrHeuristicLikely: boolean;
    metaLine?: string;
    sourceMetadata?: StreamVideoCompressorMeta;
    phase: string;
    message?: string;
  },
): StreamVideoEncodeResult {
  logEncodeOutcome({
    phase: params.phase,
    expoGoSkippedEncode: true,
    encodeAttempted: false,
    encodeSucceeded: false,
    encodeRetried: false,
    encodePassCount: 0,
    encodeRequired: false,
    hdrHeuristicLikely: params.hdrHeuristicLikely,
    message: params.message,
  });
  return {
    uri: sourceUri,
    encodedToH264: false,
    encodeSucceeded: false,
    encodeRequired: false,
    encodeAttempted: false,
    encodeRetried: false,
    encodePassCount: 0,
    expoGoSkippedEncode: true,
    metaLine: params.metaLine,
    hdrHeuristicLikely: params.hdrHeuristicLikely,
    sourceMetadata: params.sourceMetadata,
  };
}

export async function encodeStreamVideoForUpload(sourceUri: string): Promise<StreamVideoEncodeResult> {
  let hdrHeuristicLikely = inferHdrLikelyFromSource(sourceUri, null);
  let metaLine: string | undefined;
  let meta: StreamVideoCompressorMeta | null = null;
  const encodeRequired = true;

  if (isStreamVideoRemoteSdrTranscodeConfigured()) {
    try {
      const outUri = await transcodeStreamVideoToSdrViaRemote(sourceUri);
      logEncodeOutcome({
        phase: 'remote_ffmpeg_sdr_ok',
        encodeAttempted: true,
        encodeSucceeded: true,
        encodeRetried: false,
        encodePassCount: 1,
        hdrHeuristicLikely,
        outUriPreview: outUri.slice(0, 72),
      });
      return {
        uri: outUri,
        encodedToH264: true,
        encodeSucceeded: true,
        encodeRequired,
        encodeAttempted: true,
        encodeRetried: false,
        encodePassCount: 1,
        expoGoSkippedEncode: false,
        metaLine: metaLine ?? 'remote FFmpeg SDR Rec.709',
        hdrHeuristicLikely,
        sourceMetadata: meta ?? undefined,
      };
    } catch (e) {
      logEncodeOutcome({
        phase: 'remote_ffmpeg_sdr_failed',
        error: e instanceof Error ? e.message : String(e),
        hdrHeuristicLikely,
      });
    }
  }

  if (isExpoGo()) {
    return sourceClipFallbackResult(sourceUri, {
      hdrHeuristicLikely,
      metaLine,
      sourceMetadata: meta ?? undefined,
      phase: 'expo_go_skip',
      message:
        'Expo Go: H.264 encoder not available — uploading picked clip. Use a dev build for SDR H.264.',
    });
  }

  let mod: CompressorModule;
  try {
    mod = await import('expo-image-and-video-compressor');
  } catch (e) {
    return sourceClipFallbackResult(sourceUri, {
      hdrHeuristicLikely,
      phase: 'compressor_import_failed',
      message: `Video compressor module did not load (${e instanceof Error ? e.message : String(e)}). Uploading source clip.`,
    });
  }

  try {
    const m = await mod.getMetadata(sourceUri);
    meta = m;
    metaLine = `${m.width}x${m.height} ${m.extension} ${Math.round(m.duration)}s`;
    hdrHeuristicLikely = inferHdrLikelyFromSource(sourceUri, m);
    logEncodeOutcome({
      phase: 'metadata',
      ...m,
      hdrHeuristicLikely,
      note: 'No HDR flags in compressor metadata — heuristic uses extension / URI only',
    });
  } catch (e) {
    if (__DEV__) {
      console.warn('[streamVideoEncode] getMetadata skipped', e);
    }
  }

  let encodePassCount = 0;
  let lastError: unknown;

  for (let i = 0; i < H264_ENCODE_PRESETS.length; i++) {
    const preset = H264_ENCODE_PRESETS[i]!;
    encodePassCount += 1;
    try {
      const outUri = await tryH264CompressWithModule(mod, sourceUri, preset);
      if (outUri) {
        logEncodeOutcome({
          phase: 'encode_ok',
          preset: preset.label,
          passIndex: i,
          encodePassCount,
          encodeAttempted: true,
          encodeSucceeded: true,
          encodeRetried: i > 0,
          hdrHeuristicLikely,
          outUriPreview: outUri.slice(0, 72),
        });
        return {
          uri: outUri,
          encodedToH264: true,
          encodeSucceeded: true,
          encodeRequired,
          encodeAttempted: true,
          encodeRetried: i > 0,
          encodePassCount,
          expoGoSkippedEncode: false,
          metaLine,
          hdrHeuristicLikely,
          sourceMetadata: meta ?? undefined,
        };
      }
      logEncodeOutcome({
        phase: 'encode_empty_output',
        preset: preset.label,
        passIndex: i,
        encodePassCount,
        encodeAttempted: true,
        encodeSucceeded: false,
        willRetry: i < H264_ENCODE_PRESETS.length - 1,
      });
    } catch (e) {
      lastError = e;
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('BayutVideoCompressor') || msg.includes('native module')) {
        if (__DEV__) {
          console.warn(
            '[streamVideoEncode] Native video compressor error — use a dev/client build with expo prebuild.',
          );
        }
      }
      logEncodeOutcome({
        phase: 'encode_error',
        preset: preset.label,
        passIndex: i,
        encodePassCount,
        encodeAttempted: true,
        encodeSucceeded: false,
        error: msg,
        willRetry: i < H264_ENCODE_PRESETS.length - 1,
      });
    }
  }

  logEncodeOutcome({
    phase: 'all_presets_failed',
    encodeAttempted: true,
    encodeSucceeded: false,
    encodeRetried: encodePassCount > 1,
    encodePassCount,
    hdrHeuristicLikely,
    lastError: lastError instanceof Error ? lastError.message : lastError ? String(lastError) : null,
  });

  return {
    uri: sourceUri,
    encodedToH264: false,
    encodeSucceeded: false,
    encodeRequired,
    encodeAttempted: true,
    encodeRetried: encodePassCount > 1,
    encodePassCount,
    expoGoSkippedEncode: false,
    metaLine,
    hdrHeuristicLikely,
    sourceMetadata: meta ?? undefined,
  };
}
