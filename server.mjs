import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LANGUAGES } from './public/languages.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// Detect ffmpeg binary
let FFMPEG_BIN = null;
function detectFfmpeg() {
  return new Promise((resolve) => {
    const candidates = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', 'ffmpeg'];
    let idx = 0;
    const tryNext = () => {
      if (idx >= candidates.length) {
        resolve(null);
        return;
      }
      const bin = candidates[idx++];
      execFile(bin, ['-version'], { timeout: 3000 }, (err) => {
        if (!err) resolve(bin);
        else tryNext();
      });
    };
    tryNext();
  });
}

// Simple in-memory translation cache (normalized text -> result object)
const translationCache = new Map();
const MAX_CACHE_ENTRIES = 120;

async function fetchJsonWithTimeout(url, timeoutMs = 6500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; EchoesApp/1.0)',
        Accept: 'application/json,text/plain,*/*',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function translateSingle(text, targetCode) {
  // Primary: Google Translate unofficial gtx endpoint
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
      targetCode
    )}&dt=t&q=${encodeURIComponent(text)}`;
    const data = await fetchJsonWithTimeout(url, 6000);
    if (Array.isArray(data) && Array.isArray(data[0])) {
      const translated = data[0]
        .map((chunk) => (Array.isArray(chunk) ? chunk[0] : ''))
        .join('')
        .trim();
      const detectedLang = typeof data[2] === 'string' ? data[2] : 'auto';
      if (translated) {
        return { text: translated, source: 'google', detectedLang };
      }
    }
  } catch {
    // fall through to backup
  }

  // Secondary: MyMemory API
  try {
    const pairCode = targetCode === 'zh-CN' ? 'zh' : targetCode === 'zh-TW' ? 'zh-TW' : targetCode;
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      text
    )}&langpair=en|${encodeURIComponent(pairCode)}`;
    const data = await fetchJsonWithTimeout(url, 6500);
    const translated = data?.responseData?.translatedText?.trim();
    if (translated && !translated.toUpperCase().includes('MYMEMORY WARNING')) {
      return { text: translated, source: 'mymemory', detectedLang: 'en' };
    }
  } catch {
    // fall through
  }

  return null;
}

async function runWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let nextIdx = 0;

  async function worker() {
    while (true) {
      const current = nextIdx++;
      if (current >= items.length) return;
      results[current] = await fn(items[current], current);
    }
  }

  const workers = [];
  const count = Math.min(concurrency, items.length);
  for (let i = 0; i < count; i++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

function readBodyBuffer(req, maxBytes = 120 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-600)}`));
    });
  });
}

async function handleTranslate(req, res) {
  let payload;
  try {
    const raw = await readBodyBuffer(req, 64 * 1024);
    payload = JSON.parse(raw.toString('utf8'));
  } catch {
    sendJson(res, 400, { error: 'Invalid JSON request body.' });
    return;
  }

  const text = String(payload?.text || '').trim().slice(0, 220);
  if (!text) {
    sendJson(res, 400, { error: 'Please enter a text phrase to translate.' });
    return;
  }

  const cacheKey = text.toLowerCase();
  if (translationCache.has(cacheKey)) {
    sendJson(res, 200, translationCache.get(cacheKey));
    return;
  }

  // Quick connectivity probe so offline environments fall back immediately
  // instead of waiting through 100 parallel timeouts.
  const probe = await translateSingle(text, LANGUAGES[1].code);
  if (!probe) {
    const offlineFallback = {
      text,
      sourceLang: 'auto',
      total: LANGUAGES.length,
      liveCount: 0,
      fallbackCount: LANGUAGES.length,
      offline: true,
      translations: LANGUAGES.map((lang) => ({ ...lang, text, live: false })),
    };
    sendJson(res, 200, offlineFallback);
    return;
  }

  let liveCount = 1;
  let fallbackCount = 0;
  let detectedLang = probe.detectedLang || 'en';

  const results = await runWithConcurrency(LANGUAGES, 10, async (lang, idx) => {
    if (idx === 1) {
      return { ...lang, text: probe.text, live: true };
    }
    const resItem = await translateSingle(text, lang.code);
    if (resItem) {
      liveCount++;
      if (resItem.detectedLang && resItem.detectedLang !== 'auto') {
        detectedLang = resItem.detectedLang;
      }
      return {
        ...lang,
        text: resItem.text,
        live: true,
      };
    }
    fallbackCount++;
    return {
      ...lang,
      text,
      live: false,
    };
  });

  const responsePayload = {
    text,
    sourceLang: detectedLang,
    total: results.length,
    liveCount,
    fallbackCount,
    translations: results,
  };

  if (liveCount > 20) {
    if (translationCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = translationCache.keys().next().value;
      translationCache.delete(oldestKey);
    }
    translationCache.set(cacheKey, responsePayload);
  }

  sendJson(res, 200, responsePayload);
}

async function handleExport(req, res, urlObj) {
  if (!FFMPEG_BIN) {
    sendJson(res, 503, { error: 'ffmpeg is not available on this host.' });
    return;
  }

  const format = urlObj.searchParams.get('format') === 'gif' ? 'gif' : 'mp4';
  const aspect = urlObj.searchParams.get('aspect') === '16:9' ? '16:9' : '9:16';
  const reqFps = Math.max(8, Math.min(30, Number(urlObj.searchParams.get('fps')) || (format === 'gif' ? 12 : 30)));
  const targetWidth = aspect === '9:16' ? (format === 'gif' ? 432 : 720) : (format === 'gif' ? 640 : 1280);
  const targetHeight = aspect === '9:16' ? (format === 'gif' ? 768 : 1280) : (format === 'gif' ? 360 : 720);

  let inputBuffer;
  try {
    inputBuffer = await readBodyBuffer(req, 120 * 1024 * 1024);
    if (!inputBuffer || inputBuffer.length < 100) {
      sendJson(res, 400, { error: 'Empty video payload.' });
      return;
    }
  } catch {
    sendJson(res, 413, { error: 'Video upload exceeded maximum allowed size.' });
    return;
  }

  const tmpDir = path.join(os.tmpdir(), `echoes-${crypto.randomUUID()}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  const contentType = req.headers['content-type'] || '';
  const inputExt = contentType.includes('mp4') ? 'mp4' : 'webm';
  const inputPath = path.join(tmpDir, `input.${inputExt}`);
  const outputPath = path.join(tmpDir, `output.${format}`);
  const palettePath = path.join(tmpDir, 'palette.png');

  try {
    fs.writeFileSync(inputPath, inputBuffer);

    if (format === 'mp4') {
      await runFfmpeg([
        '-y',
        '-i', inputPath,
        '-vf', `scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=decrease,pad=${targetWidth}:${targetHeight}:(ow-iw)/2:(oh-ih)/2:color=#070709,fps=${reqFps}`,
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '24',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        '-an',
        outputPath,
      ]);
    } else {
      const scaleFilter = `fps=${reqFps},scale=${targetWidth}:${targetHeight}:flags=lanczos:force_original_aspect_ratio=decrease,pad=${targetWidth}:${targetHeight}:(ow-iw)/2:(oh-ih)/2:color=#070709`;
      await runFfmpeg([
        '-y',
        '-i', inputPath,
        '-vf', `${scaleFilter},palettegen=max_colors=128:stats_mode=diff`,
        palettePath,
      ]);
      await runFfmpeg([
        '-y',
        '-i', inputPath,
        '-i', palettePath,
        '-lavfi', `${scaleFilter} [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
        '-loop', '0',
        outputPath,
      ]);
    }

    const outBuf = fs.readFileSync(outputPath);
    const filename = `echoes-${aspect.replace(':', 'x')}.${format}`;
    res.writeHead(200, {
      'Content-Type': format === 'gif' ? 'image/gif' : 'video/mp4',
      'Content-Length': outBuf.length,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'X-Echoes-Bytes': String(outBuf.length),
      'Cache-Control': 'no-store',
    });
    res.end(outBuf);
  } catch (err) {
    console.error('[export error]', err);
    sendJson(res, 500, { error: 'Failed to encode output.', details: err.message });
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

// Accept raw JPEG/PNG frame sequence for ultra-crisp frame-accurate ffmpeg encoding
async function handleExportFrames(req, res) {
  if (!FFMPEG_BIN) {
    sendJson(res, 503, { error: 'ffmpeg is not available on this host.' });
    return;
  }

  let payload;
  try {
    const raw = await readBodyBuffer(req, 120 * 1024 * 1024);
    payload = JSON.parse(raw.toString('utf8'));
  } catch {
    sendJson(res, 400, { error: 'Invalid frame sequence payload.' });
    return;
  }

  const format = payload?.format === 'gif' ? 'gif' : 'mp4';
  const aspect = payload?.aspect === '16:9' ? '16:9' : '9:16';
  const fps = Math.max(6, Math.min(30, Number(payload?.fps) || (format === 'gif' ? 12 : 24)));
  const frames = Array.isArray(payload?.frames) ? payload.frames : [];

  if (frames.length < 2 || frames.length > 600) {
    sendJson(res, 400, { error: 'Invalid frame count.' });
    return;
  }

  const tmpDir = path.join(os.tmpdir(), `echoes-seq-${crypto.randomUUID()}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  const outputPath = path.join(tmpDir, `output.${format}`);
  const palettePath = path.join(tmpDir, 'palette.png');

  try {
    for (let i = 0; i < frames.length; i++) {
      const dataUrl = String(frames[i] || '');
      const commaIdx = dataUrl.indexOf(',');
      const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      const framePath = path.join(tmpDir, `f_${String(i).padStart(4, '0')}.jpg`);
      fs.writeFileSync(framePath, Buffer.from(b64, 'base64'));
    }

    const inputPattern = path.join(tmpDir, 'f_%04d.jpg');
    const targetWidth = aspect === '9:16' ? (format === 'gif' ? 432 : 720) : (format === 'gif' ? 640 : 1280);
    const targetHeight = aspect === '9:16' ? (format === 'gif' ? 768 : 1280) : (format === 'gif' ? 360 : 720);

    if (format === 'mp4') {
      await runFfmpeg([
        '-y',
        '-framerate', String(fps),
        '-i', inputPattern,
        '-vf', `scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=decrease,pad=${targetWidth}:${targetHeight}:(ow-iw)/2:(oh-ih)/2:color=#070709`,
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '23',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        outputPath,
      ]);
    } else {
      const filter = `scale=${targetWidth}:${targetHeight}:flags=lanczos:force_original_aspect_ratio=decrease,pad=${targetWidth}:${targetHeight}:(ow-iw)/2:(oh-ih)/2:color=#070709`;
      await runFfmpeg([
        '-y',
        '-framerate', String(fps),
        '-i', inputPattern,
        '-vf', `${filter},palettegen=max_colors=128:stats_mode=diff`,
        palettePath,
      ]);
      await runFfmpeg([
        '-y',
        '-framerate', String(fps),
        '-i', inputPattern,
        '-i', palettePath,
        '-lavfi', `${filter} [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
        '-loop', '0',
        outputPath,
      ]);
    }

    const outBuf = fs.readFileSync(outputPath);
    const filename = `echoes-${aspect.replace(':', 'x')}.${format}`;
    res.writeHead(200, {
      'Content-Type': format === 'gif' ? 'image/gif' : 'video/mp4',
      'Content-Length': outBuf.length,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'X-Echoes-Bytes': String(outBuf.length),
      'Cache-Control': 'no-store',
    });
    res.end(outBuf);
  } catch (err) {
    console.error('[export-frames error]', err);
    sendJson(res, 500, { error: 'Failed to encode frame sequence.', details: err.message });
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

function serveStatic(req, res, urlObj) {
  let reqPath = decodeURIComponent(urlObj.pathname);
  if (reqPath === '/') reqPath = '/index.html';
  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);

  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(fullPath, (err, stats) => {
    if (err || !stats.isFile()) {
      const indexPath = path.join(PUBLIC_DIR, 'index.html');
      fs.readFile(indexPath, (iErr, content) => {
        if (iErr) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(content);
      });
      return;
    }

    const ext = path.extname(fullPath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': stats.size,
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    });
    fs.createReadStream(fullPath).pipe(res);
  });
}

async function start() {
  FFMPEG_BIN = await detectFfmpeg();
  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && urlObj.pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        ffmpeg: Boolean(FFMPEG_BIN),
        languageCount: LANGUAGES.length,
      });
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/api/translate') {
      await handleTranslate(req, res);
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/api/export') {
      await handleExport(req, res, urlObj);
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/api/export-frames') {
      await handleExportFrames(req, res);
      return;
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      serveStatic(req, res, urlObj);
      return;
    }

    res.writeHead(405);
    res.end('Method Not Allowed');
  });

  server.listen(PORT, '127.0.0.1', () => {
    console.log(`ECHOES running at http://localhost:${PORT} (ffmpeg: ${FFMPEG_BIN ? 'available' : 'client-only'})`);
  });
}

start();
