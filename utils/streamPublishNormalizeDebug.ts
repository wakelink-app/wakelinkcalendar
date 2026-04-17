/**
 * Per-stream publish normalization snapshot — **dev / diagnostics** only.
 * `StreamReelItem` reads this to confirm the render path vs the upload path for streams
 * published in this app session.
 */

export type StreamPublishNormalizeDebug = {
  streamId: string;
  mediaType: 'image' | 'video';
  /** Library / camera `file://` or `ph://` URI before any normalize/encode. */
  originalPickedUri?: string;
  /** Local URI passed to `uploadStreamFile` after normalize (image) or encode (video). */
  normalizedLocalUriBeforeUpload?: string;
  /** DB `streams.media_path` after upload succeeds. */
  uploadedMediaPath?: string;
  /** Public or signed read URL returned from upload helper (truncated for logs). */
  uploadedPublicUrlPreview?: string;
  image?: {
    normalized: boolean;
    pipeline: string;
    extGuess: string;
    width: number;
    height: number;
    outputWidth: number;
    outputHeight: number;
    hardwareCompressUsed?: boolean;
    /** Second `manipulateAsync` JPEG pass — upload uses this output only. */
    forcedReencode?: boolean;
  };
  video?: {
    encodedToH264: boolean;
    encodeSucceeded?: boolean;
    /** Policy: stream uploads require H.264 when true. */
    encodeRequired?: boolean;
    encodeAttempted?: boolean;
    encodeRetried?: boolean;
    encodePassCount?: number;
    expoGoSkippedEncode?: boolean;
    metaLine?: string;
    /** Heuristic: MOV / HEVC extension etc. — not OS HDR metadata. */
    hdrHeuristicLikely?: boolean;
    /** Snapshot from `getMetadata` when available. */
    sourceMetadata?: {
      width: number;
      height: number;
      duration: number;
      size: number;
      bitrate?: number;
      extension: string;
    };
  };
};

const MAX_ENTRIES = 50;
const tracesByStreamId = new Map<string, StreamPublishNormalizeDebug>();

export function setStreamPublishNormalizeDebug(next: StreamPublishNormalizeDebug | null): void {
  if (!next) {
    tracesByStreamId.clear();
    return;
  }
  tracesByStreamId.set(next.streamId, next);
  while (tracesByStreamId.size > MAX_ENTRIES) {
    const oldest = tracesByStreamId.keys().next().value as string | undefined;
    if (oldest) tracesByStreamId.delete(oldest);
    else break;
  }
}

export function getStreamPublishNormalizeDebugForStream(streamId: string): StreamPublishNormalizeDebug | null {
  return tracesByStreamId.get(streamId) ?? null;
}
