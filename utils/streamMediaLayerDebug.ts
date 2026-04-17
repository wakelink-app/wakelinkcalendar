/**
 * Instrumentation for stream reel **media** mounts (duplicate layers / compositing bugs).
 * Logs are noisy — gated by `STREAMS_DEBUG_MEDIA_LAYER_LOGS` in `constants/streamsDebug.ts`.
 */

import { STREAMS_DEBUG_MEDIA_LAYER_LOGS } from '../constants/streamsDebug';

export type StreamMediaLayerKind =
  | 'foreground'
  | 'background'
  | 'poster'
  | 'ambient_thumb'
  | 'loading_spinner'
  | 'avatar'
  | 'unknown';

let nextInstanceSeq = 1;

export type StreamMediaMountPayload = {
  streamId: string;
  uri: string;
  componentType: string;
  layer: StreamMediaLayerKind;
  /** Stable id for this React subtree instance (increments globally). */
  instanceId: number;
};

export function nextStreamMediaInstanceId(): number {
  return nextInstanceSeq++;
}

export function logStreamMediaMount(payload: StreamMediaMountPayload & { renderCount: number }): void {
  if (!STREAMS_DEBUG_MEDIA_LAYER_LOGS) return;
  // eslint-disable-next-line no-console
  console.log('[StreamMediaLayer]', JSON.stringify(payload));
}

export function logStreamMediaUnmount(payload: Pick<StreamMediaMountPayload, 'streamId' | 'instanceId' | 'componentType' | 'layer'>): void {
  if (!STREAMS_DEBUG_MEDIA_LAYER_LOGS) return;
  // eslint-disable-next-line no-console
  console.log('[StreamMediaLayer:unmount]', JSON.stringify(payload));
}

export function fileExtFromUri(uri: string): string {
  const t = uri.split('?')[0] ?? uri;
  const i = t.lastIndexOf('.');
  if (i < 0 || i >= t.length - 1) return '(none)';
  return t.slice(i + 1).toLowerCase().slice(0, 12);
}
