/**
 * FFmpeg **-vf** chain for stream uploads (matches publish pipeline intent):
 * linearize (zscale) → **yuv420p** → **scale** full→TV range → mild EQ;
 * plus **-color_primaries / -color_trc / -colorspace bt709** (and **-color_range tv** on the server).
 *
 * Override on the server with env **`STREAM_FFMPEG_VF`** if you need a different HDR→SDR path.
 */
export const STREAM_VIDEO_SDR_FFMPEG_VF =
  'zscale=t=linear:npl=100,format=yuv420p,scale=in_range=full:out_range=tv,eq=brightness=0:contrast=1:saturation=1';
