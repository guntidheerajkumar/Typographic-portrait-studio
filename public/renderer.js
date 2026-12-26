// ECHOES — Floating 100-Language Cinema & Smooth Coalescing Text Portrait
//  - Act I  (0.00 -> 0.14): Entered phrase glows cleanly at center
//  - Act II (0.10 -> 0.50): Readable translated phrases FLOAT gracefully across
//                           the entire dark screen while smoothly ZOOMING OUT
//                           so you clearly see real translations in many scripts
//  - Act III (0.42 -> 0.88): All floating phrases glide & JELL TOGETHER smoothly
//                           into the portrait while overlapping soft feathered
//                           blooms reveal the crisp small-font micro-text image
//  - Act IV (0.88 -> 1.00): Peaceful, borderless pure-text portrait with zoom (1x–8x)

export const TIMELINE_DURATION_SEC = 11.4;

const MULTISCRIPT_FONT =
  '"Inter", "Noto Sans", "Noto Sans Arabic", "Noto Sans Devanagari", "Noto Sans Telugu", "Noto Sans Tamil", "Noto Sans Bengali", "Noto Sans CJK SC", "Noto Sans JP", "Noto Sans KR", "Apple Color Emoji", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';

const SERIF_FONT =
  '"Instrument Serif", "Cormorant Garamond", "Playfair Display", Georgia, "Times New Roman", serif';

function clamp(v, min = 0, max = 1) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - clamp(t), 3);
}

function easeInCubic(t) {
  const x = clamp(t);
  return x * x * x;
}

function easeInOutCubic(t) {
  const x = clamp(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }
  return [h, s, l];
}

function hslToRgb(h, s, l) {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

export class EchoesRenderer {
  constructor() {
    this.image = null;
    this.originalText = '';
    this.translations = [];
    this.options = {
      density: 'balanced',
      colorMode: 'color',
      showCaption: true,
    };

    this.imgAspect = 1;
    this.dominantColor = [212, 175, 119];
    this.avgLightColor = [244, 239, 230];
    this.artworkW = 1600;
    this.artworkH = 1600;

    this.gradedPhotoCanvas = null;
    this.edgeColorCanvas = null;
    this.portraitCanvas = null; // pure small-font borderless portrait

    this.floatingItems = [];
    this.jellBlobs = [];
    this._maskCanvas = null;
  }

  setScene({ image, originalText, translations, options }) {
    this.image = image;
    this.originalText = String(originalText || '').trim();
    this.translations = Array.isArray(translations) ? translations : [];
    if (options) this.options = { ...this.options, ...options };

    const natW = image.naturalWidth || image.width || 1;
    const natH = image.naturalHeight || image.height || 1;
    this.imgAspect = natW / natH;

    const maxDim = 1600;
    if (this.imgAspect >= 1) {
      this.artworkW = maxDim;
      this.artworkH = Math.max(320, Math.round(maxDim / this.imgAspect));
    } else {
      this.artworkH = maxDim;
      this.artworkW = Math.max(320, Math.round(maxDim * this.imgAspect));
    }

    this._buildGradedPhoto();
    this._buildPortraitMosaic();
    this._buildFloatingItems();
    this._buildJellBlobs();
  }

  /**
   * Immediately swaps live translated phrases into floating text & rebuilds
   * the pure-text portrait mosaic cleanly without disrupting animation timing!
   */
  updateTranslations(translations, { rebuildMosaic = true } = {}) {
    if (!Array.isArray(translations) || !translations.length || !this.image) return;
    this.translations = translations;

    // Update floating readable phrases right away so real scripts appear instantly!
    const liveOnes = translations.filter((t) => t.live && t.text && t.text.toLowerCase() !== this.originalText.toLowerCase());
    const pool = liveOnes.length >= 8 ? liveOnes : translations;
    for (let i = 0; i < this.floatingItems.length; i++) {
      const pick = pool[i % pool.length];
      this.floatingItems[i].text = pick.text || this.originalText;
      this.floatingItems[i].dir = pick.dir || 'ltr';
      this.floatingItems[i].name = pick.name;
      this.floatingItems[i].live = Boolean(pick.live);
    }

    if (rebuildMosaic) {
      this._buildPortraitMosaic();
    }
  }

  _buildGradedPhoto() {
    const w = this.artworkW;
    const h = this.artworkH;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(this.image, 0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    const lum = new Float32Array(w * h);
    const edgeBuf = new Float32Array(w * h);
    let sumR = 0, sumG = 0, sumB = 0, sumW = 0;

    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      lum[p] = l;
      if (l > 0.16 && l < 0.94) {
        const wgt = 0.2 + l;
        sumR += r * wgt;
        sumG += g * wgt;
        sumB += b * wgt;
        sumW += wgt;
      }
    }

    if (sumW > 10) {
      this.dominantColor = [
        Math.round(sumR / sumW),
        Math.round(sumG / sumW),
        Math.round(sumB / sumW),
      ];
      const [dh, ds, dl] = rgbToHsl(...this.dominantColor);
      this.avgLightColor = hslToRgb(dh, Math.min(0.45, ds * 0.7), Math.max(0.78, Math.min(0.92, dl + 0.24)));
    } else {
      this.dominantColor = [212, 175, 119];
      this.avgLightColor = [244, 239, 230];
    }

    for (let y = 0; y < h; y++) {
      const yUp = Math.max(0, y - 1) * w;
      const yMid = y * w;
      const yDn = Math.min(h - 1, y + 1) * w;

      for (let x = 0; x < w; x++) {
        const xL = Math.max(0, x - 1);
        const xR = Math.min(w - 1, x + 1);
        const p = yMid + x;
        const i = p * 4;

        const gx = -lum[yUp + xL] + lum[yUp + xR] - 2 * lum[yMid + xL] + 2 * lum[yMid + xR] - lum[yDn + xL] + lum[yDn + xR];
        const gy = -lum[yUp + xL] - 2 * lum[yUp + x] - lum[yUp + xR] + lum[yDn + xL] + 2 * lum[yDn + x] + lum[yDn + xR];
        const edge = Math.min(1, Math.sqrt(gx * gx + gy * gy) * 1.25);
        edgeBuf[p] = edge;

        // Preserve EXACT natural shades, shadows, skin tones, and midtone depth
        // of the uploaded image (zero over-brightening, zero washed-out gamma!)
        const r = clamp(data[i] * (0.98 + edge * 0.06), 0, 255);
        const g = clamp(data[i + 1] * (0.98 + edge * 0.06), 0, 255);
        const b = clamp(data[i + 2] * (0.98 + edge * 0.06), 0, 255);
        data[i] = Math.round(r);
        data[i + 1] = Math.round(g);
        data[i + 2] = Math.round(b);
        data[i + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);
    this.gradedPhotoCanvas = c;

    const ec = document.createElement('canvas');
    ec.width = w;
    ec.height = h;
    const ectx = ec.getContext('2d');
    const eImg = ectx.createImageData(w, h);
    for (let p = 0, i = 0; p < w * h; p++, i += 4) {
      const e = clamp((edgeBuf[p] - 0.12) * 1.85, 0, 1);
      eImg.data[i] = data[i];
      eImg.data[i + 1] = data[i + 1];
      eImg.data[i + 2] = data[i + 2];
      eImg.data[i + 3] = Math.round(e * 255);
    }
    ectx.putImageData(eImg, 0, 0);
    this.edgeColorCanvas = ec;
  }

  _buildPortraitMosaic() {
    const w = this.artworkW;
    const h = this.artworkH;

    // Small, tight micro-font so the uploaded image is unmistakably clear!
    const fontSize = Math.max(8, Math.round(Math.min(w, h) / 145));
    const lineHeight = fontSize * 0.92;

    const mask = document.createElement('canvas');
    mask.width = w;
    mask.height = h;
    const mctx = mask.getContext('2d');
    mctx.textBaseline = 'top';
    mctx.textAlign = 'start';
    mctx.font = `800 ${fontSize}px ${MULTISCRIPT_FONT}`;
    mctx.fillStyle = '#ffffff';

    const phrases = this.translations.length
      ? this.translations.map((t) => ({ text: (t.text || this.originalText).trim(), dir: t.dir || 'ltr' }))
      : [{ text: this.originalText || 'ECHOES', dir: 'ltr' }];

    const rng = seededRandom(this.originalText.length * 997 + 131);
    const ordered = [...phrases];
    for (let i = ordered.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
    }

    const sepWidth = Math.max(2, fontSize * 0.24);
    let phraseIdx = 0;
    let rowIndex = 0;

    for (let y = -fontSize * 0.2; y < h + lineHeight; y += lineHeight) {
      let x = -((rowIndex * 53) % Math.max(60, fontSize * 14));
      while (x < w + fontSize * 8) {
        const entry = ordered[phraseIdx % ordered.length];
        phraseIdx++;
        const label = entry.text || this.originalText;
        mctx.direction = entry.dir === 'rtl' ? 'rtl' : 'ltr';
        const mw = Math.max(fontSize, mctx.measureText(label).width);
        const drawX = entry.dir === 'rtl' ? x + mw : x;
        mctx.fillText(label, drawX, y);
        mctx.fillText(label, drawX + 0.35, y);
        mctx.direction = 'ltr';
        x += mw + sepWidth;
      }
      rowIndex++;
    }

    // Colorize micro-text directly from the photo
    const primary = document.createElement('canvas');
    primary.width = w;
    primary.height = h;
    const pctx = primary.getContext('2d');
    pctx.drawImage(mask, 0, 0);
    pctx.globalCompositeOperation = 'source-in';
    pctx.drawImage(this.gradedPhotoCanvas, 0, 0);

    // Edge-sharpened contour text layer for unmistakable facial features
    const edges = document.createElement('canvas');
    edges.width = w;
    edges.height = h;
    const ectx = edges.getContext('2d');
    ectx.drawImage(mask, 0, 0);
    ectx.globalCompositeOperation = 'source-in';
    ectx.drawImage(this.edgeColorCanvas, 0, 0);

    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const octx = out.getContext('2d');
    octx.drawImage(primary, 0, 0);
    // Very delicate edge lift so natural shading remains true to the original photo
    octx.globalCompositeOperation = 'lighter';
    octx.globalAlpha = 0.22;
    octx.drawImage(edges, 0, 0);
    octx.globalCompositeOperation = 'source-over';

    // Gentle edge dissolve matching the image's natural shape (NO visible oval/radial cutout!)
    const fadeEdge = document.createElement('canvas');
    fadeEdge.width = w;
    fadeEdge.height = h;
    const fctx = fadeEdge.getContext('2d');
    fctx.fillStyle = '#ffffff';
    fctx.fillRect(0, 0, w, h);

    fctx.globalCompositeOperation = 'destination-in';
    const vFade = fctx.createLinearGradient(0, 0, 0, h);
    vFade.addColorStop(0.0, 'rgba(0,0,0,0)');
    vFade.addColorStop(0.06, 'rgba(0,0,0,1)');
    vFade.addColorStop(0.94, 'rgba(0,0,0,1)');
    vFade.addColorStop(1.0, 'rgba(0,0,0,0)');
    fctx.fillStyle = vFade;
    fctx.fillRect(0, 0, w, h);

    const hFade = fctx.createLinearGradient(0, 0, w, 0);
    hFade.addColorStop(0.0, 'rgba(0,0,0,0)');
    hFade.addColorStop(0.06, 'rgba(0,0,0,1)');
    hFade.addColorStop(0.94, 'rgba(0,0,0,1)');
    hFade.addColorStop(1.0, 'rgba(0,0,0,0)');
    fctx.fillStyle = hFade;
    fctx.fillRect(0, 0, w, h);

    octx.globalCompositeOperation = 'destination-in';
    octx.drawImage(fadeEdge, 0, 0);
    octx.globalCompositeOperation = 'source-over';

    this.portraitCanvas = out;
  }

  _buildFloatingItems() {
    // 56 beautifully spaced, READABLE floating translations in layered parallax depth
    // so you genuinely read many real languages drifting smoothly across the entire screen!
    const rng = seededRandom(9941);
    const list = this.translations.length
      ? this.translations
      : [{ code: 'en', name: 'English', dir: 'ltr', text: this.originalText, live: false }];

    // Prioritize diverse live scripts in the front showcase slots
    const liveOnes = list.filter((t) => t.live && t.text.toLowerCase() !== this.originalText.toLowerCase());
    const pool = liveOnes.length >= 6 ? liveOnes : list;

    this.floatingItems = [];
    const cols = 7;
    const rows = 8;
    let idx = 0;

    // Sample exact RGB from graded photo so floating words smoothly tint into
    // the exact picture colors as they glide & jell into the portrait!
    const photoCtx = this.gradedPhotoCanvas.getContext('2d', { willReadFrequently: true });
    const pw = this.artworkW;
    const ph = this.artworkH;
    const imgData = photoCtx.getImageData(0, 0, pw, ph).data;
    const sampleColor = (nx, ny) => {
      const px = clamp(Math.floor(nx * (pw - 1)), 0, pw - 1);
      const py = clamp(Math.floor(ny * (ph - 1)), 0, ph - 1);
      const off = (py * pw + px) * 4;
      return [imgData[off], imgData[off + 1], imgData[off + 2]];
    };

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const entry = pool[idx % pool.length];
        const baseX = (c + 0.5) / cols + (rng() - 0.5) * 0.08;
        const baseY = (r + 0.5) / rows + (rng() - 0.5) * 0.07;
        const depth = 0.55 + rng() * 0.9;

        // Smooth destination point inside the portrait where this phrase jells home
        const tx = 0.14 + rng() * 0.72;
        const ty = 0.14 + rng() * 0.72;
        const targetColor = sampleColor(tx, ty);

        this.floatingItems.push({
          text: entry.text || this.originalText,
          dir: entry.dir || 'ltr',
          name: entry.name || '',
          live: Boolean(entry.live),
          bx: baseX,
          by: baseY,
          tx,
          ty,
          targetColor,
          depth,
          driftAmpX: 16 + rng() * 26,
          driftAmpY: 12 + rng() * 20,
          phase: rng() * Math.PI * 2,
          speedX: 0.55 + rng() * 0.85,
          speedY: 0.45 + rng() * 0.75,
          sizeMul: 0.82 + rng() * 0.44,
          swirlSide: rng() > 0.5 ? 1 : -1,
          swirlAmt: 0.06 + rng() * 0.14,
          jellStart: 0.42 + rng() * 0.16,
          jellDur: 0.30 + rng() * 0.10,
        });
        idx++;
      }
    }
  }

  _buildJellBlobs() {
    // 26 soft, overlapping organic radial blooms that gently coalesce so the
    // micro-text portrait melts seamlessly into view with ZERO hard lines or blocks!
    const rng = seededRandom(31415);
    const blobs = [];

    // Seed center cluster first, radiating smoothly into soft outer patches
    for (let i = 0; i < 26; i++) {
      const angle = i * 2.399963 + (rng() - 0.5) * 0.3;
      const dist = i === 0 ? 0 : Math.sqrt(i / 26) * 0.46;
      const nx = 0.5 + Math.cos(angle) * dist * 0.92;
      const ny = 0.5 + Math.sin(angle) * dist * 0.92;
      const startT = 0.45 + (dist / 0.48) * 0.18 + (rng() - 0.5) * 0.06;
      const dur = 0.24 + rng() * 0.09;
      blobs.push({
        nx,
        ny,
        maxR: 0.26 + rng() * 0.18,
        startT: clamp(startT, 0.44, 0.68),
        dur,
      });
    }
    this.jellBlobs = blobs;
  }

  getFrameRect(width, height, { showCaption = true } = {}) {
    const isPortraitCanvas = height > width;
    const padX = width * (isPortraitCanvas ? 0.03 : 0.05);
    const padTop = height * (isPortraitCanvas ? 0.03 : 0.03);
    const captionReserve = showCaption ? height * (isPortraitCanvas ? 0.095 : 0.1) : height * 0.03;

    const availW = Math.max(160, width - padX * 2);
    const availH = Math.max(160, height - padTop - captionReserve);
    const availAspect = availW / availH;

    let drawW, drawH;
    if (this.imgAspect > availAspect) {
      drawW = availW;
      drawH = drawW / this.imgAspect;
    } else {
      drawH = availH;
      drawW = drawH * this.imgAspect;
    }

    return {
      x: (width - drawW) / 2,
      y: padTop + (availH - drawH) / 2,
      w: drawW,
      h: drawH,
    };
  }

  renderFrame(ctx, width, height, progress, opts = {}) {
    if (!this.portraitCanvas) return;
    const p = clamp(progress, 0, 1);
    const showCaption = opts.showCaption !== undefined ? opts.showCaption : this.options.showCaption;
    const viewZoom = opts.viewZoom || 1;
    const viewPanX = opts.viewPanX || 0;
    const viewPanY = opts.viewPanY || 0;

    const frame = this.getFrameRect(width, height, { showCaption });
    const minDim = Math.min(width, height);
    const cx = width * 0.5;
    const cy = height * 0.5;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // ─── 1. Clean Pure Dark Obsidian Backdrop (NO radial spotlight ring!) ────
    ctx.save();
    ctx.fillStyle = '#070709';
    ctx.fillRect(0, 0, width, height);

    // ─── 2. Readable Floating Translations → Fluidly Jell Together Into Portrait ──
    const floatAppear = easeOutCubic(clamp((p - 0.08) / 0.14));
    const zoomOutScale = lerp(1.65, 1.0, easeInOutCubic(clamp((p - 0.10) / 0.40)));

    if (floatAppear > 0.005 && viewZoom <= 1.06) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const baseSize = clamp(Math.min(width / 46, height / 28), 14, 28);

      for (let i = 0; i < this.floatingItems.length; i++) {
        const it = this.floatingItems[i];
        const jellT = easeInOutCubic(clamp((p - it.jellStart) / it.jellDur));
        if (jellT >= 0.998) continue;

        // Floating position across the entire browser screen (with smooth zoom-out)
        const driftX =
          it.bx * width +
          Math.sin(p * Math.PI * 2.4 * it.speedX + it.phase) * it.driftAmpX * it.depth;
        const driftY =
          it.by * height +
          Math.cos(p * Math.PI * 2.0 * it.speedY + it.phase) * it.driftAmpY * it.depth;
        const startX = cx + (driftX - cx) * zoomOutScale;
        const startY = cy + (driftY - cy) * zoomOutScale;

        // Destination inside the borderless micro-text portrait
        const targetX = frame.x + it.tx * frame.w;
        const targetY = frame.y + it.ty * frame.h;

        // Silky curved arc pulling each translation softly home like liquid light
        const midX = (startX + targetX) * 0.5 + (targetY - startY) * it.swirlAmt * it.swirlSide;
        const midY = (startY + targetY) * 0.5 - (targetX - startX) * it.swirlAmt * it.swirlSide;
        const inv = 1 - jellT;
        const px = inv * inv * startX + 2 * inv * jellT * midX + jellT * jellT * targetX;
        const py = inv * inv * startY + 2 * inv * jellT * midY + jellT * jellT * targetY;

        // Smoothly shrink from readable floating phrase down to micro-text size as it jells in
        const fontSize = Math.max(
          7,
          baseSize * it.sizeMul * lerp(0.84, 1.15, it.depth * 0.65) * lerp(1.0, 0.30, jellT)
        );
        const fadeOutAtMerge = jellT > 0.65 ? clamp(1 - (jellT - 0.65) / 0.35) : 1;
        const alpha = floatAppear * fadeOutAtMerge * lerp(0.28, 0.90, clamp(it.depth * 0.72));
        if (alpha < 0.01) continue;

        // Tint smoothly from soft ivory/champagne into the EXACT picture pixel color
        const baseColor = i % 4 === 0 ? [231, 204, 160] : this.avgLightColor;
        const r = Math.round(lerp(baseColor[0], it.targetColor[0], jellT));
        const g = Math.round(lerp(baseColor[1], it.targetColor[1], jellT));
        const b = Math.round(lerp(baseColor[2], it.targetColor[2], jellT));

        ctx.save();
        ctx.font = `500 ${fontSize.toFixed(1)}px ${MULTISCRIPT_FONT}`;
        ctx.direction = it.dir === 'rtl' ? 'rtl' : 'ltr';
        ctx.globalAlpha = alpha;
        ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
        if (jellT > 0.12 && jellT < 0.85) {
          ctx.shadowColor = `rgba(${r}, ${g}, ${b}, 0.5)`;
          ctx.shadowBlur = 10;
        }
        ctx.fillText(it.text, px, py, width * lerp(0.21, 0.12, jellT));
        ctx.restore();
      }
      ctx.restore();
    }

    // ─── 3. ACT I Hero Phrase ────────────────────────────────────────────────
    const act1 = easeOutCubic(clamp(p / 0.13));
    const heroFadeOut = p > 0.22 ? clamp(1 - (p - 0.22) / 0.14) : 1;
    const heroAlpha = act1 * heroFadeOut;
    if (heroAlpha > 0.01 && viewZoom <= 1.05) {
      ctx.save();
      const heroFontSize = clamp(
        minDim * (this.originalText.length > 34 ? 0.052 : this.originalText.length > 18 ? 0.068 : 0.09),
        22,
        78
      );
      const scaleHero = lerp(1.0, 0.56, easeInOutCubic(clamp((p - 0.08) / 0.28)));
      ctx.translate(cx, cy);
      ctx.scale(scaleHero, scaleHero);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `400 ${heroFontSize}px ${SERIF_FONT}`;
      ctx.globalAlpha = heroAlpha;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.94)';
      ctx.shadowBlur = 24;
      ctx.fillStyle = '#f6f1e8';

      const lines = this._wrapText(ctx, this.originalText, width * 0.82);
      const lh = heroFontSize * 1.18;
      const startY = -((lines.length - 1) * lh) / 2;
      lines.forEach((line, idx) => ctx.fillText(line, 0, startY + idx * lh));
      ctx.restore();
    }

    // ─── 4. ACT III & IV: Smooth Seamless Cross-Dissolve Into Pure-Text Portrait ──
    // NO radial circles, NO oval masks — just silky fluid coalescence straight
    // as the floating translated phrases jell together!
    if (p >= 0.44) {
      const revealAlpha = easeInOutCubic(clamp((p - 0.44) / 0.42));
      ctx.save();
      ctx.translate(cx + viewPanX, cy + viewPanY);
      ctx.scale(viewZoom, viewZoom);
      ctx.translate(-cx, -cy);
      ctx.globalAlpha = revealAlpha;
      ctx.drawImage(this.portraitCanvas, frame.x, frame.y, frame.w, frame.h);
      ctx.globalAlpha = 1;
      ctx.restore();
    }

    // ─── 5. Subtle Caption Below Artwork (fades out gently when zoomed in) ──
    const zoomCapFade = viewZoom > 1.04 ? clamp(1 - (viewZoom - 1.04) / 0.35) : 1;
    if (showCaption && zoomCapFade > 0.01 && p > 0.80) {
      const capAlpha = easeOutCubic(clamp((p - 0.80) / 0.14)) * zoomCapFade;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.shadowColor = 'rgba(0,0,0,0.92)';
      ctx.shadowBlur = 14;

      const phraseSize = clamp(minDim * 0.028, 13, 24);
      const capY = frame.y + frame.h + Math.min(height * 0.01, 10);

      ctx.globalAlpha = capAlpha * 0.92;
      ctx.font = `400 ${phraseSize}px ${SERIF_FONT}`;
      ctx.fillStyle = '#f4efe6';
      const shortPhrase =
        this.originalText.length > 56 ? this.originalText.slice(0, 54) + '…' : this.originalText;
      ctx.fillText(shortPhrase, cx, capY);

      const metaSize = clamp(minDim * 0.0125, 9, 11.5);
      ctx.globalAlpha = capAlpha * 0.6;
      ctx.font = `500 ${metaSize}px ${MULTISCRIPT_FONT}`;
      ctx.fillStyle = '#d4af77';
      const countLabel = this.translations.length || 100;
      ctx.fillText(`TRANSLATED INTO ${countLabel} LANGUAGES`, cx, capY + phraseSize * 1.25);

      ctx.restore();
    }

    ctx.restore();
  }

  _wrapText(ctx, text, maxWidth) {
    const words = text.split(/\s+/);
    if (words.length <= 1) return [text];
    const lines = [];
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${current} ${words[i]}`;
      if (ctx.measureText(test).width > maxWidth) {
        lines.push(current);
        current = words[i];
      } else {
        current = test;
      }
    }
    lines.push(current);
    return lines.slice(0, 3);
  }
}
