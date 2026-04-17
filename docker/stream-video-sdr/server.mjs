/**
 * POST /transcode — multipart field **`video`**, returns **video/mp4** (H.264 SDR Rec.709, AAC if present).
 *
 * Env:
 * - **PORT** (default 8787)
 * - **STREAM_TRANSCODE_API_KEY** — if set, require header **x-stream-transcode-key**
 * - **STREAM_FFMPEG_VF** — override **-vf** (default matches app constant `STREAM_VIDEO_SDR_FFMPEG_VF`)
 * - **CORS_ORIGIN** — default `*`
 */

import express from 'express';
import multer from 'multer';
import { readFile, unlink } from 'fs/promises';
import { tmpdir } from 'os';
import { execFileSync, spawn } from 'child_process';

const DEFAULT_VF =
  'zscale=t=linear:npl=100,format=yuv420p,scale=in_range=full:out_range=tv,eq=brightness=0:contrast=1:saturation=1';

const PORT = Number(process.env.PORT || 8787);
const API_KEY = (process.env.STREAM_TRANSCODE_API_KEY || '').trim();
const CORS = (process.env.CORS_ORIGIN || '*').trim() || '*';
const VF = (process.env.STREAM_FFMPEG_VF || DEFAULT_VF).trim();

function hasAudioStream(inputPath) {
  try {
    const out = execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'json', inputPath],
      { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 },
    );
    const j = JSON.parse(out);
    return Array.isArray(j.streams) && j.streams.some((s) => s.codec_type === 'audio');
  } catch {
    return true;
  }
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (c) => {
      err += c.toString();
    });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolve(err);
      else reject(new Error(`ffmpeg exit ${code}: ${err.slice(-8000)}`));
    });
  });
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, tmpdir()),
    filename: (_req, _file, cb) => cb(null, `wl-in-${Date.now()}-${Math.random().toString(16).slice(2)}`),
  }),
  limits: { fileSize: 500 * 1024 * 1024 },
});

const app = express();

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', CORS);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-stream-transcode-key');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/transcode', upload.single('video'), async (req, res) => {
  if (API_KEY && req.headers['x-stream-transcode-key'] !== API_KEY) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }
  if (!req.file?.path) {
    res.status(400).json({ error: 'missing video field' });
    return;
  }
  const inPath = req.file.path;
  const outPath = `${inPath}.out.mp4`;
  try {
    const audio = hasAudioStream(inPath);
    const args = [
      '-y',
      '-i',
      inPath,
      '-vf',
      VF,
      '-color_primaries',
      'bt709',
      '-color_trc',
      'bt709',
      '-colorspace',
      'bt709',
      '-color_range',
      'tv',
      '-c:v',
      'libx264',
      '-crf',
      '18',
      '-preset',
      'fast',
      '-movflags',
      '+faststart',
    ];
    if (audio) {
      args.push('-c:a', 'aac', '-b:a', '128k');
    } else {
      args.push('-an');
    }
    args.push(outPath);
    await runFfmpeg(args);
    const buf = await readFile(outPath);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', String(buf.length));
    res.send(buf);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('[transcode]', msg);
    res.status(500).type('json').send(JSON.stringify({ error: msg.slice(0, 2000) }));
  } finally {
    try {
      await unlink(inPath);
    } catch {
      /* ignore */
    }
    try {
      await unlink(outPath);
    } catch {
      /* ignore */
    }
  }
});

app.listen(PORT, () => {
  console.log(`stream-video-sdr listening on :${PORT}`);
});
