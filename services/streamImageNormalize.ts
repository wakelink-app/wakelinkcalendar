import { Image as RNImage } from 'react-native';
import * as ImageManipulator from 'expo-image-manipulator';
import type { ImageResult } from 'expo-image-manipulator';
import { materializeLibraryMediaFromCandidates } from './streamsService';

declare const __DEV__: boolean;

const STREAM_IMAGE_UPLOAD_LONG_EDGE = 1920;

/** Second-pass JPEG quality tries (high → lower) until `manipulateAsync` writes a new file URI. */
const FORCED_JPEG_REENCODE_COMPRESSIONS = [0.82, 0.76, 0.7, 0.65, 0.58, 0.52, 0.46, 0.4] as const;

/** First pass (resize): high quality — final SDR bake is the mandatory second pass. */
const FIRST_PASS_JPEG_COMPRESS = 0.92;

export type StreamImageNormalizeResult = {
  /** Always the **second** `manipulateAsync` output — never the picker URI or first-pass URI. */
  uri: string;
  /** True when pixels were re-encoded through the two-pass JPEG pipeline. */
  normalized: boolean;
  /** Fixed pipeline: resize + decode, then forced JPEG re-encode (no Bayut / raw upload). */
  pipeline: 'manipulator+forcedJpeg';
  /** Pixel dimensions of the picked asset (from `getSize` on the picker URI). */
  width: number;
  height: number;
  /** Pixel dimensions of the file at `uri` (after forced second encode). */
  outputWidth: number;
  outputHeight: number;
  extGuess: string;
  /** Reserved — always `false`; stream images never use Bayut `compressImage` (single manipulator path). */
  hardwareCompressUsed: false;
  /** Second `manipulateAsync` (JPEG re-encode) produced a new file distinct from the first pass. */
  forcedReencode: true;
};

function extFromUri(uri: string): string {
  const base = uri.split('?')[0] ?? uri;
  const i = base.lastIndexOf('.');
  return i >= 0 ? base.slice(i + 1).toLowerCase() : '';
}

function measureImageSize(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    RNImage.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      (e) => reject(e ?? new Error('getSize failed')),
    );
  });
}

/** `expo-image-manipulator` needs a real `file:` URI on many devices (Expo Go + `ph:` / `content:`). */
async function ensureFileUriForManipulator(localUri: string): Promise<string> {
  const t = localUri.trim();
  if (t.toLowerCase().startsWith('file:')) return t;
  return materializeLibraryMediaFromCandidates([t], false);
}

/**
 * Stream photos: **only** `expo-image-manipulator` (no optional hardware pre-stage).
 *
 * 1. **`manipulateAsync`** on the **picked** URI — crop to measured bounds + resize to long edge cap + JPEG.
 * 2. **Mandatory second `manipulateAsync`** on pass-1 output — explicit JPEG + stepped compression until
 *    the output URI differs from pass 1 (guarantees a fresh encoded file).
 *
 * Callers must upload **only** `uri` from the result — never the original picker file.
 */
export async function normalizeStreamImageForUpload(localUri: string): Promise<StreamImageNormalizeResult> {
  const extGuess = extFromUri(localUri);
  const workUri = await ensureFileUriForManipulator(localUri);

  let mw = 0;
  let mh = 0;
  try {
    const d = await measureImageSize(workUri);
    mw = d.width;
    mh = d.height;
  } catch (e) {
    if (__DEV__) {
      console.warn('[streamImageNormalize] getSize(workUri) failed', e);
    }
  }

  const actions: ImageManipulator.Action[] = [];
  if (mw > 0 && mh > 0) {
    actions.push({ crop: { originX: 0, originY: 0, width: mw, height: mh } });
  }

  const longEdge = Math.max(mw, mh);
  if (longEdge > STREAM_IMAGE_UPLOAD_LONG_EDGE) {
    actions.push(
      mw >= mh
        ? { resize: { width: STREAM_IMAGE_UPLOAD_LONG_EDGE } }
        : { resize: { height: STREAM_IMAGE_UPLOAD_LONG_EDGE } },
    );
  } else if (mw > 0) {
    actions.push({ resize: { width: mw } });
  } else {
    actions.push({ resize: { width: STREAM_IMAGE_UPLOAD_LONG_EDGE } });
  }

  const firstPass = await ImageManipulator.manipulateAsync(workUri, actions, {
    compress: FIRST_PASS_JPEG_COMPRESS,
    format: ImageManipulator.SaveFormat.JPEG,
  });

  let secondPass: ImageResult | null = null;
  for (const compress of FORCED_JPEG_REENCODE_COMPRESSIONS) {
    const out = await ImageManipulator.manipulateAsync(firstPass.uri, [], {
      compress,
      format: ImageManipulator.SaveFormat.JPEG,
    });
    if (out.uri !== firstPass.uri) {
      secondPass = out;
      if (__DEV__) {
        console.warn('[streamImageNormalize] forced JPEG re-encode OK', {
          compress,
          firstPreview: firstPass.uri.slice(0, 72),
          outPreview: out.uri.slice(0, 72),
        });
      }
      break;
    }
    if (__DEV__) {
      console.warn('[streamImageNormalize] forced re-encode returned same URI as first pass; lowering quality', {
        compress,
      });
    }
  }

  if (!secondPass) {
    throw new Error(
      'Could not produce a fresh JPEG file after resize (re-encode step). Try another photo or update the app.',
    );
  }

  if (secondPass.uri === localUri || secondPass.uri === workUri) {
    throw new Error('Stream image normalize produced the original picker/cache URI — upload blocked.');
  }
  if (secondPass.uri === firstPass.uri) {
    throw new Error('Stream image normalize second pass did not change output path — upload blocked.');
  }

  if (__DEV__) {
    console.warn('[streamImageNormalize] done', {
      pipeline: 'manipulator+forcedJpeg',
      extGuess,
      measured: mw > 0 ? { mw, mh } : null,
      firstPass: { w: firstPass.width, h: firstPass.height },
      out: { w: secondPass.width, h: secondPass.height },
      forcedReencode: true,
    });
  }

  return {
    uri: secondPass.uri,
    normalized: true,
    pipeline: 'manipulator+forcedJpeg',
    width: mw || secondPass.width,
    height: mh || secondPass.height,
    outputWidth: secondPass.width,
    outputHeight: secondPass.height,
    extGuess,
    hardwareCompressUsed: false,
    forcedReencode: true,
  };
}
