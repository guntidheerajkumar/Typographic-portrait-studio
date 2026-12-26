import { LANGUAGES, OFFLINE_PHRASE_PACKS } from './languages.js';
import { translateInto100 } from './translator.js';
import { EchoesRenderer, TIMELINE_DURATION_SEC } from './renderer.js';
import { encodeGifFromImageData } from './gif-encoder.js';

// ─── DOM Elements ───────────────────────────────────────────────────────────
const ambientCanvas = document.getElementById('ambientCanvas');
const composerShell = document.getElementById('composerShell');
const composerForm = document.getElementById('composerForm');
const phraseInput = document.getElementById('phraseInput');
const charCount = document.getElementById('charCount');
const dropZone = document.getElementById('dropZone');
const imageInput = document.getElementById('imageInput');
const dropEmpty = document.getElementById('dropEmpty');
const dropPreview = document.getElementById('dropPreview');
const previewThumb = document.getElementById('previewThumb');
const previewName = document.getElementById('previewName');
const previewDims = document.getElementById('previewDims');
const clearImageBtn = document.getElementById('clearImageBtn');
const sampleImageBtn = document.getElementById('sampleImageBtn');
const formError = document.getElementById('formError');

const stageView = document.getElementById('stageView');
const stageCanvas = document.getElementById('stageCanvas');
const finalDownloadBar = document.getElementById('finalDownloadBar');
const downloadMp4Btn = document.getElementById('downloadMp4Btn');
const downloadGifBtn = document.getElementById('downloadGifBtn');
const newPieceBtn = document.getElementById('newPieceBtn');
const exportStatus = document.getElementById('exportStatus');
const exportStatusText = document.getElementById('exportStatusText');

// ─── State ──────────────────────────────────────────────────────────────────
const renderer = new EchoesRenderer();
let serverHealth = { ok: false, ffmpeg: false };
let selectedImage = null;
let exportAspect = '9:16';

let isPlaying = false;
let isExporting = false;
let progress = 0; // 0..1
let lastFrameTs = 0;
let rafId = null;

// Smooth interactive zoom & pan on the completed text-drawn portrait
let viewZoom = 1;
let viewPanX = 0;
let viewPanY = 0;
let targetZoom = 1;
let targetPanX = 0;
let targetPanY = 0;
let zoomAnimId = null;
let isDragging = false;
let dragStartX = 0;
let dragStartY = 0;
let dragOriginPanX = 0;
let dragOriginPanY = 0;
let lastTapTs = 0;
let pinchStartDist = 0;
let pinchStartZoom = 1;
const MAX_ZOOM = 8;

// ─── Server Health Check ────────────────────────────────────────────────────
async function checkServerHealth() {
  try {
    const res = await fetch('/api/health');
    if (res.ok) serverHealth = await res.json();
  } catch {
    serverHealth = { ok: false, ffmpeg: false };
  }
}
checkServerHealth();

// ─── Ambient Dark Starfield Backdrop (Composer only) ────────────────────────
function startAmbientBackdrop() {
  const ctx = ambientCanvas.getContext('2d');
  const stars = Array.from({ length: 70 }, (_, i) => ({
    x: Math.random(),
    y: Math.random(),
    r: 0.6 + Math.random() * 1.4,
    phase: Math.random() * Math.PI * 2,
    speed: 0.0005 + Math.random() * 0.0009,
    warm: i % 3 === 0,
  }));

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    ambientCanvas.width = Math.floor(window.innerWidth * dpr);
    ambientCanvas.height = Math.floor(window.innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener('resize', resize);

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function draw(now) {
    if (!composerShell.classList.contains('hidden')) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);

      const g = ctx.createRadialGradient(w * 0.5, h * 0.25, 20, w * 0.5, h * 0.45, Math.max(w, h) * 0.75);
      g.addColorStop(0, 'rgba(38, 30, 22, 0.34)');
      g.addColorStop(0.5, 'rgba(14, 14, 22, 0.28)');
      g.addColorStop(1, 'rgba(5, 5, 7, 1)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      for (const s of stars) {
        const tw = reduced ? 0.5 : 0.45 + 0.55 * Math.sin(now * s.speed + s.phase);
        ctx.fillStyle = s.warm
          ? `rgba(212, 175, 119, ${0.28 * tw})`
          : `rgba(220, 226, 240, ${0.18 * tw})`;
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (!reduced) requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}
startAmbientBackdrop();

// ─── Sample Artistic Portrait Generator (1-click demo) ──────────────────────
function createSamplePortrait() {
  const c = document.createElement('canvas');
  c.width = 900;
  c.height = 1125;
  const ctx = c.getContext('2d');

  const bg = ctx.createRadialGradient(450, 420, 60, 450, 560, 740);
  bg.addColorStop(0, '#3e2918');
  bg.addColorStop(0.42, '#1d161b');
  bg.addColorStop(1, '#08080b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 900, 1125);

  const moon = ctx.createRadialGradient(460, 390, 20, 460, 390, 285);
  moon.addColorStop(0, '#fff3d4');
  moon.addColorStop(0.48, '#e3b26a');
  moon.addColorStop(0.76, 'rgba(205, 120, 62, 0.35)');
  moon.addColorStop(1, 'rgba(205, 120, 62, 0)');
  ctx.fillStyle = moon;
  ctx.beginPath();
  ctx.arc(460, 390, 285, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.fillStyle = '#120d10';
  ctx.beginPath();
  ctx.moveTo(140, 1125);
  ctx.quadraticCurveTo(220, 790, 365, 725);
  ctx.quadraticCurveTo(385, 670, 375, 610);
  ctx.bezierCurveTo(340, 595, 312, 540, 322, 460);
  ctx.bezierCurveTo(332, 345, 420, 285, 515, 305);
  ctx.bezierCurveTo(585, 320, 615, 385, 608, 442);
  ctx.lineTo(632, 492);
  ctx.quadraticCurveTo(640, 506, 618, 516);
  ctx.quadraticCurveTo(626, 535, 610, 545);
  ctx.quadraticCurveTo(620, 558, 603, 568);
  ctx.quadraticCurveTo(612, 608, 575, 622);
  ctx.quadraticCurveTo(548, 634, 535, 650);
  ctx.quadraticCurveTo(542, 705, 562, 735);
  ctx.quadraticCurveTo(705, 800, 785, 1125);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#ffdf9e';
  ctx.lineWidth = 7;
  ctx.shadowColor = '#f4b860';
  ctx.shadowBlur = 22;
  ctx.beginPath();
  ctx.moveTo(495, 304);
  ctx.bezierCurveTo(578, 314, 612, 382, 608, 442);
  ctx.lineTo(632, 492);
  ctx.quadraticCurveTo(640, 506, 618, 516);
  ctx.quadraticCurveTo(626, 535, 610, 545);
  ctx.quadraticCurveTo(620, 558, 603, 568);
  ctx.quadraticCurveTo(612, 608, 575, 622);
  ctx.stroke();

  ctx.shadowBlur = 0;
  const wave1 = ctx.createLinearGradient(0, 700, 900, 1080);
  wave1.addColorStop(0, 'rgba(65, 145, 175, 0.55)');
  wave1.addColorStop(0.5, 'rgba(218, 168, 92, 0.65)');
  wave1.addColorStop(1, 'rgba(210, 96, 84, 0.55)');
  ctx.strokeStyle = wave1;
  ctx.lineWidth = 3;
  for (let i = 0; i < 6; i++) {
    ctx.globalAlpha = 0.25 + i * 0.08;
    ctx.beginPath();
    ctx.moveTo(-40, 760 + i * 52);
    ctx.bezierCurveTo(260, 680 + i * 44, 580, 930 - i * 28, 940, 780 + i * 42);
    ctx.stroke();
  }
  ctx.restore();

  return new Promise((resolve) => {
    const img = new Image();
    const url = c.toDataURL('image/png');
    img.onload = () => resolve({ img, url, name: 'sample-golden-silhouette.png', w: 900, h: 1125 });
    img.src = url;
  });
}

// ─── Composer Interactions ──────────────────────────────────────────────────
phraseInput.addEventListener('input', () => {
  charCount.textContent = `${phraseInput.value.length} / 120`;
  formError.textContent = '';
});

document.querySelectorAll('.phrase-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    phraseInput.value = chip.dataset.phrase || '';
    charCount.textContent = `${phraseInput.value.length} / 120`;
    formError.textContent = '';
    phraseInput.focus();
  });
});

function showImagePreview(img, url, name, w, h) {
  selectedImage = { img, url, name, w, h };
  previewThumb.src = url;
  previewName.textContent = name;
  previewDims.textContent = `${w} × ${h} · ${(w / h).toFixed(2)}:1`;
  dropEmpty.classList.add('hidden');
  dropPreview.classList.remove('hidden');
  formError.textContent = '';
}

function clearImage() {
  if (selectedImage?.url?.startsWith('blob:')) URL.revokeObjectURL(selectedImage.url);
  selectedImage = null;
  imageInput.value = '';
  previewThumb.removeAttribute('src');
  dropPreview.classList.add('hidden');
  dropEmpty.classList.remove('hidden');
}

function handleFile(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    formError.textContent = 'Please select a valid image file (JPG, PNG, WebP, or GIF).';
    return;
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => showImagePreview(img, url, file.name, img.naturalWidth, img.naturalHeight);
  img.onerror = () => {
    URL.revokeObjectURL(url);
    formError.textContent = 'Could not read that image. Try another JPG, PNG, or WebP file.';
  };
  img.src = url;
}

dropZone.addEventListener('click', (e) => {
  if (e.target.closest('#clearImageBtn')) return;
  imageInput.click();
});

dropZone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    imageInput.click();
  }
});

imageInput.addEventListener('change', (e) => handleFile(e.target.files?.[0]));

['dragenter', 'dragover'].forEach((evt) => {
  dropZone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropZone.classList.add('drag-over');
  });
});

['dragleave', 'drop'].forEach((evt) => {
  dropZone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
  });
});

dropZone.addEventListener('drop', (e) => handleFile(e.dataTransfer?.files?.[0]));
clearImageBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  clearImage();
});

sampleImageBtn.addEventListener('click', async () => {
  const sample = await createSamplePortrait();
  showImagePreview(sample.img, sample.url, sample.name, sample.w, sample.h);
  if (!phraseInput.value.trim()) {
    phraseInput.value = 'You are my universe';
    charCount.textContent = `${phraseInput.value.length} / 120`;
  }
});

// ─── Full-Screen Stage Lifecycle ────────────────────────────────────────────
function resizeFullScreenCanvas() {
  if (stageView.classList.contains('hidden')) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  stageCanvas.width = Math.round(w * dpr);
  stageCanvas.height = Math.round(h * dpr);
  const ctx = stageCanvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawCurrentFrame();
}

window.addEventListener('resize', resizeFullScreenCanvas);

function drawCurrentFrame() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const ctx = stageCanvas.getContext('2d');
  // ZERO controls / HUD during playback — pure uninterrupted cinema
  renderer.renderFrame(ctx, w, h, progress, {
    showHud: false,
    showCaption: true,
    viewZoom,
    viewPanX,
    viewPanY,
  });

  const canZoom = progress >= 0.72 && !isPlaying;
  stageCanvas.classList.toggle('can-zoom', canZoom && viewZoom <= 1.04);
  stageCanvas.classList.toggle('is-zoomed', canZoom && viewZoom > 1.04 && !isDragging);
  stageCanvas.classList.toggle('is-dragging', isDragging);
}

function clampPan(panX, panY, zoom) {
  if (zoom <= 1.01) return [0, 0];
  const maxPanX = window.innerWidth * 0.48 * (zoom - 1);
  const maxPanY = window.innerHeight * 0.48 * (zoom - 1);
  return [
    Math.max(-maxPanX, Math.min(maxPanX, panX)),
    Math.max(-maxPanY, Math.min(maxPanY, panY)),
  ];
}

function resetZoom() {
  viewZoom = 1;
  viewPanX = 0;
  viewPanY = 0;
  targetZoom = 1;
  targetPanX = 0;
  targetPanY = 0;
  if (zoomAnimId) {
    cancelAnimationFrame(zoomAnimId);
    zoomAnimId = null;
  }
}

function scheduleZoomEase() {
  if (zoomAnimId) return;
  const step = () => {
    const dz = targetZoom - viewZoom;
    const dx = targetPanX - viewPanX;
    const dy = targetPanY - viewPanY;
    viewZoom += dz * 0.22;
    viewPanX += dx * 0.22;
    viewPanY += dy * 0.22;

    if (Math.abs(dz) < 0.002 && Math.abs(dx) < 0.3 && Math.abs(dy) < 0.3) {
      viewZoom = targetZoom;
      viewPanX = targetPanX;
      viewPanY = targetPanY;
      zoomAnimId = null;
      drawCurrentFrame();
      return;
    }

    drawCurrentFrame();
    zoomAnimId = requestAnimationFrame(step);
  };
  zoomAnimId = requestAnimationFrame(step);
}

function zoomTowardPoint(newZoom, clientX, clientY) {
  const clampedZoom = Math.max(1, Math.min(MAX_ZOOM, newZoom));
  if (clampedZoom <= 1.01) {
    targetZoom = 1;
    targetPanX = 0;
    targetPanY = 0;
    scheduleZoomEase();
    return;
  }
  const cx = window.innerWidth * 0.5;
  const cy = window.innerHeight * 0.5;
  const ratio = clampedZoom / targetZoom;
  const nextPanX = (clientX - cx) * (1 - ratio) + targetPanX * ratio;
  const nextPanY = (clientY - cy) * (1 - ratio) + targetPanY * ratio;
  const [cpX, cpY] = clampPan(nextPanX, nextPanY, clampedZoom);
  targetZoom = clampedZoom;
  targetPanX = cpX;
  targetPanY = cpY;
  scheduleZoomEase();
}

// Mouse wheel / trackpad pinch zoom directly on the constructed text portrait
stageCanvas.addEventListener(
  'wheel',
  (e) => {
    if (stageView.classList.contains('hidden') || progress < 0.65) return;
    e.preventDefault();
    const factor = e.ctrlKey ? Math.exp(-e.deltaY * 0.015) : Math.exp(-e.deltaY * 0.0028);
    zoomTowardPoint(targetZoom * factor, e.clientX, e.clientY);
  },
  { passive: false }
);

// Double-click toggles 1x <-> 3.5x zoom right where you click
stageCanvas.addEventListener('dblclick', (e) => {
  if (stageView.classList.contains('hidden') || progress < 0.65) return;
  if (targetZoom > 1.2) zoomTowardPoint(1, e.clientX, e.clientY);
  else zoomTowardPoint(3.5, e.clientX, e.clientY);
});

// Pointer drag to pan around when zoomed in
stageCanvas.addEventListener('pointerdown', (e) => {
  if (stageView.classList.contains('hidden') || targetZoom <= 1.02 || e.button !== 0) return;
  isDragging = true;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  dragOriginPanX = targetPanX;
  dragOriginPanY = targetPanY;
  stageCanvas.setPointerCapture?.(e.pointerId);
  drawCurrentFrame();
});

stageCanvas.addEventListener('pointermove', (e) => {
  if (!isDragging) return;
  const dx = e.clientX - dragStartX;
  const dy = e.clientY - dragStartY;
  const [cpX, cpY] = clampPan(dragOriginPanX + dx, dragOriginPanY + dy, targetZoom);
  targetPanX = cpX;
  targetPanY = cpY;
  viewPanX = cpX;
  viewPanY = cpY;
  drawCurrentFrame();
});

const endDrag = () => {
  if (!isDragging) return;
  isDragging = false;
  drawCurrentFrame();
};
stageCanvas.addEventListener('pointerup', endDrag);
stageCanvas.addEventListener('pointercancel', endDrag);

// 2-finger touch pinch-zoom & double-tap zoom for mobile
stageCanvas.addEventListener(
  'touchstart',
  (e) => {
    if (stageView.classList.contains('hidden') || progress < 0.65) return;
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDist = Math.hypot(dx, dy);
      pinchStartZoom = targetZoom;
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTapTs < 280) {
        const t = e.touches[0];
        if (targetZoom > 1.2) zoomTowardPoint(1, t.clientX, t.clientY);
        else zoomTowardPoint(3.5, t.clientX, t.clientY);
      }
      lastTapTs = now;
    }
  },
  { passive: true }
);

stageCanvas.addEventListener(
  'touchmove',
  (e) => {
    if (e.touches.length === 2 && pinchStartDist > 0) {
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const midX = (e.touches[0].clientX + e.touches[1].clientX) * 0.5;
      const midY = (e.touches[0].clientY + e.touches[1].clientY) * 0.5;
      zoomTowardPoint(pinchStartZoom * (dist / pinchStartDist), midX, midY);
    }
  },
  { passive: false }
);

function tick(ts) {
  if (!isPlaying) return;
  if (!lastFrameTs) lastFrameTs = ts;
  const dt = Math.min(0.05, (ts - lastFrameTs) / 1000);
  lastFrameTs = ts;

  progress += dt / TIMELINE_DURATION_SEC;
  if (progress >= 1) {
    progress = 1;
    drawCurrentFrame();
    stopAnimation();
    // Reveal ONLY the minimal download option once the masterpiece finishes
    finalDownloadBar.classList.remove('hidden');
    return;
  }

  drawCurrentFrame();
  rafId = requestAnimationFrame(tick);
}

function startAnimation() {
  progress = 0;
  lastFrameTs = 0;
  isPlaying = true;
  finalDownloadBar.classList.add('hidden');
  exportStatus.classList.add('hidden');
  if (rafId) cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(tick);
}

function stopAnimation() {
  isPlaying = false;
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function requestNativeFullscreen() {
  try {
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) {
      el.requestFullscreen().catch(() => { });
    }
  } catch {
    // Graceful fallback: stage is already 100vw x 100dvh fixed
  }
}

function exitNativeFullscreen() {
  try {
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => { });
    }
  } catch {
    // ignore
  }
}

function returnToComposer() {
  stopAnimation();
  resetZoom();
  exitNativeFullscreen();
  stageView.classList.add('hidden');
  composerShell.classList.remove('hidden');
  document.body.classList.remove('stage-active');
  finalDownloadBar.classList.add('hidden');
  exportStatus.classList.add('hidden');
}

newPieceBtn.addEventListener('click', returnToComposer);

// ─── Submit: Start Full-Screen Animation IMMEDIATELY ────────────────────────
composerForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const phrase = phraseInput.value.trim();
  if (!phrase) {
    formError.textContent = 'Please enter a text phrase to translate into 100 languages.';
    phraseInput.focus();
    return;
  }
  if (!selectedImage) {
    formError.textContent = 'Please browse and upload a picture (or click "Use sample art").';
    return;
  }

  formError.textContent = '';

  // 1. Seed immediately with curated 100-language pack (if matching) or clean phrase
  //    so playback starts on the VERY FIRST frame with ZERO delay!
  const offlinePack = OFFLINE_PHRASE_PACKS[phrase.toLowerCase()] || null;
  const seedTranslations = LANGUAGES.map((lang) => ({
    ...lang,
    text: offlinePack?.[lang.code] || phrase,
    live: false,
  }));

  // 2. Initialize scene & go TRUE full screen immediately (100% pure text art, zero borders!)
  resetZoom();
  renderer.setScene({
    image: selectedImage.img,
    originalText: phrase,
    translations: seedTranslations,
    options: {
      density: 'balanced',
      clarity: 0.0,
      colorMode: 'color',
      showCaption: true,
    },
  });

  composerShell.classList.add('hidden');
  stageView.classList.remove('hidden');
  document.body.classList.add('stage-active');
  requestNativeFullscreen();
  resizeFullScreenCanvas();
  startAnimation();

  // 3. Translate live into all 100 languages in the background during Act I,
  //    and swap seamlessly into the active animation the instant they arrive!
  translateInto100(phrase, { preferServer: serverHealth.ok })
  // 3. Kick off fast priority-ordered live translations immediately!
  //    The moment the first real batch lands (~0.6-1.2s), swap them into the
  //    floating screen text RIGHT AWAY so you immediately read real translations!
  translateInto100(phrase, {
    preferServer: serverHealth.ok,
    onFirstWave: (waveTranslations) => {
      renderer.updateTranslations(waveTranslations, { rebuildMosaic: true });
    },
    onBatch: (partialTranslations) => {
      renderer.updateTranslations(partialTranslations, { rebuildMosaic: false });
    },
  })
    .then((result) => {
      if (result?.translations?.length === LANGUAGES.length) {
        renderer.updateTranslations(result.translations, { rebuildMosaic: true });
      }
    })
    .catch(() => {
      // Keeps seed translations gracefully
    });
});

// ─── Minimal Final Download Bar (9:16 or 16:9 · MP4 or GIF) ──────────────────
document.querySelectorAll('[data-export-aspect]').forEach((btn) => {
  btn.addEventListener('click', () => {
    exportAspect = btn.dataset.exportAspect;
    document.querySelectorAll('[data-export-aspect]').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
    exportStatus.classList.add('hidden');
  });
});

function setExportStatus(msg) {
  exportStatus.classList.remove('hidden');
  exportStatusText.textContent = msg;
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function runExport(format) {
  if (isExporting) return;
  isExporting = true;
  downloadMp4Btn.disabled = true;
  downloadGifBtn.disabled = true;
  newPieceBtn.disabled = true;

  const isGif = format === 'gif';
  const aspectTag = exportAspect.replace(':', 'x');

  try {
    if (serverHealth.ffmpeg) {
      const fps = isGif ? 10 : 20;
      const durationSec = isGif ? 8.2 : 10.5;
      const totalFrames = Math.round(fps * durationSec);
      const outW = exportAspect === '9:16' ? (isGif ? 432 : 720) : isGif ? 640 : 1280;
      const outH = exportAspect === '9:16' ? (isGif ? 768 : 1280) : isGif ? 360 : 720;

      const off = document.createElement('canvas');
      off.width = outW;
      off.height = outH;
      const octx = off.getContext('2d');

      const frames = [];
      for (let i = 0; i < totalFrames; i++) {
        renderer.renderFrame(octx, outW, outH, i / (totalFrames - 1), {
          showHud: false,
          showCaption: true,
        });
        frames.push(off.toDataURL('image/jpeg', isGif ? 0.84 : 0.88));
        if (i % 4 === 0 || i === totalFrames - 1) {
          setExportStatus(`Rendering ${Math.round(((i + 1) / totalFrames) * 100)}%…`);
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      setExportStatus(`Encoding ${format.toUpperCase()}…`);
      const res = await fetch('/api/export-frames', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format, aspect: exportAspect, fps, frames }),
      });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const filename = `echoes-${aspectTag}.${format}`;
      triggerDownload(blob, filename);
      setExportStatus(`Saved ${filename} (${formatBytes(blob.size)})`);
      return;
    }

    if (isGif) {
      const fps = 8;
      const totalFrames = 56;
      const outW = exportAspect === '9:16' ? 324 : 480;
      const outH = exportAspect === '9:16' ? 576 : 270;
      const off = document.createElement('canvas');
      off.width = outW;
      off.height = outH;
      const octx = off.getContext('2d', { willReadFrequently: true });

      const frames = [];
      for (let i = 0; i < totalFrames; i++) {
        renderer.renderFrame(octx, outW, outH, i / (totalFrames - 1), { showHud: false, showCaption: true });
        frames.push(octx.getImageData(0, 0, outW, outH));
        if (i % 4 === 0) {
          setExportStatus(`Capturing ${Math.round(((i + 1) / totalFrames) * 100)}%…`);
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      const blob = await encodeGifFromImageData(frames, outW, outH, {
        fps,
        maxColors: 128,
        onProgress: (p) => setExportStatus(`Compressing GIF ${Math.round(p * 100)}%…`),
      });
      const filename = `echoes-${aspectTag}.gif`;
      triggerDownload(blob, filename);
      setExportStatus(`Saved ${filename} (${formatBytes(blob.size)})`);
      return;
    }

    // Client-side MediaRecorder fallback
    const outW = exportAspect === '9:16' ? 720 : 1280;
    const outH = exportAspect === '9:16' ? 1280 : 720;
    const off = document.createElement('canvas');
    off.width = outW;
    off.height = outH;
    const octx = off.getContext('2d');

    const mimeCandidates = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
    const recorder = new MediaRecorder(off.captureStream(30), {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: 2_600_000,
    });
    const chunks = [];
    recorder.ondataavailable = (ev) => { if (ev.data?.size) chunks.push(ev.data); };
    const donePromise = new Promise((r) => (recorder.onstop = () => r(new Blob(chunks, { type: mimeType || `video/${ext}` }))));

    recorder.start();
    const durationMs = 9500;
    const startTs = performance.now();
    await new Promise((resolve) => {
      function step(now) {
        const p = Math.min(1, (now - startTs) / durationMs);
        renderer.renderFrame(octx, outW, outH, p, { showHud: false, showCaption: true });
        setExportStatus(`Recording ${Math.round(p * 100)}%…`);
        if (p < 1) requestAnimationFrame(step);
        else resolve();
      }
      requestAnimationFrame(step);
    });
    recorder.stop();
    const blob = await donePromise;
    const filename = `echoes-${aspectTag}.${ext}`;
    triggerDownload(blob, filename);
    setExportStatus(`Saved ${filename} (${formatBytes(blob.size)})`);
  } catch (err) {
    setExportStatus(`Export failed: ${err.message}`);
  } finally {
    isExporting = false;
    downloadMp4Btn.disabled = false;
    downloadGifBtn.disabled = false;
    newPieceBtn.disabled = false;
  }
}

downloadMp4Btn.addEventListener('click', () => runExport('mp4'));
downloadGifBtn.addEventListener('click', () => runExport('gif'));
