// Lightweight pure-JavaScript GIF89a encoder (median-cut 128-color quantization + LZW).
// Used as a zero-dependency client-side fallback when ffmpeg is unavailable.

class ByteWriter {
  constructor() {
    this.data = [];
  }
  writeByte(val) {
    this.data.push(val & 0xff);
  }
  writeShort(val) {
    this.data.push(val & 0xff, (val >> 8) & 0xff);
  }
  writeBytes(arr, offset = 0, length = arr.length) {
    for (let i = 0; i < length; i++) this.data.push(arr[offset + i] & 0xff);
  }
  writeASCII(str) {
    for (let i = 0; i < str.length; i++) this.data.push(str.charCodeAt(i) & 0xff);
  }
  toUint8Array() {
    return new Uint8Array(this.data);
  }
}

// Fast 5-5-5 histogram median-cut palette quantizer
function buildPalette(pixels, maxColors = 128) {
  const hist = new Uint32Array(32768); // 5 bits per channel
  const pixelCount = pixels.length >> 2;
  const stride = pixelCount > 120000 ? 4 : pixelCount > 45000 ? 2 : 1;

  for (let i = 0; i < pixels.length; i += 4 * stride) {
    const r = pixels[i] >> 3;
    const g = pixels[i + 1] >> 3;
    const b = pixels[i + 2] >> 3;
    hist[(r << 10) | (g << 5) | b]++;
  }

  const buckets = [];
  const initEntries = [];
  for (let idx = 0; idx < 32768; idx++) {
    const count = hist[idx];
    if (count > 0) {
      initEntries.push({
        r: (idx >> 10) & 31,
        g: (idx >> 5) & 31,
        b: idx & 31,
        count,
      });
    }
  }

  if (initEntries.length === 0) {
    return [[7, 7, 9]];
  }

  buckets.push(initEntries);

  while (buckets.length < maxColors) {
    // Pick bucket with widest weighted range
    let bestIdx = -1;
    let bestScore = -1;
    let bestChannel = 'r';

    for (let i = 0; i < buckets.length; i++) {
      const b = buckets[i];
      if (b.length <= 1) continue;
      let rMin = 31, rMax = 0, gMin = 31, gMax = 0, bMin = 31, bMax = 0, total = 0;
      for (let j = 0; j < b.length; j++) {
        const e = b[j];
        if (e.r < rMin) rMin = e.r;
        if (e.r > rMax) rMax = e.r;
        if (e.g < gMin) gMin = e.g;
        if (e.g > gMax) gMax = e.g;
        if (e.b < bMin) bMin = e.b;
        if (e.b > bMax) bMax = e.b;
        total += e.count;
      }
      const rSpan = rMax - rMin;
      const gSpan = gMax - gMin;
      const bSpan = bMax - bMin;
      const maxSpan = Math.max(rSpan, gSpan, bSpan);
      const score = maxSpan * Math.sqrt(total);
      if (score > bestScore && maxSpan > 0) {
        bestScore = score;
        bestIdx = i;
        bestChannel = rSpan >= gSpan && rSpan >= bSpan ? 'r' : gSpan >= bSpan ? 'g' : 'b';
      }
    }

    if (bestIdx === -1) break;

    const bucket = buckets[bestIdx];
    bucket.sort((a, b) => a[bestChannel] - b[bestChannel]);
    let total = 0;
    for (let i = 0; i < bucket.length; i++) total += bucket[i].count;
    let acc = 0;
    let split = 1;
    for (let i = 0; i < bucket.length - 1; i++) {
      acc += bucket[i].count;
      if (acc >= total * 0.5) {
        split = i + 1;
        break;
      }
    }
    buckets.splice(bestIdx, 1, bucket.slice(0, split), bucket.slice(split));
  }

  const palette = buckets.map((b) => {
    let r = 0, g = 0, bl = 0, total = 0;
    for (let i = 0; i < b.length; i++) {
      const e = b[i];
      r += e.r * e.count;
      g += e.g * e.count;
      bl += e.b * e.count;
      total += e.count;
    }
    return [
      Math.min(255, Math.round((r / total) * 8.225)),
      Math.min(255, Math.round((g / total) * 8.225)),
      Math.min(255, Math.round((bl / total) * 8.225)),
    ];
  });

  // Pad to power of 2
  let size = 2;
  while (size < palette.length) size <<= 1;
  while (palette.length < size) palette.push([7, 7, 9]);
  return palette;
}

function mapPixelsToPalette(pixels, palette) {
  const out = new Uint8Array(pixels.length >> 2);
  const lut = new Int16Array(32768).fill(-1);

  for (let i = 0, p = 0; i < pixels.length; i += 4, p++) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let idx = lut[key];
    if (idx === -1) {
      let bestDist = Infinity;
      idx = 0;
      for (let c = 0; c < palette.length; c++) {
        const pal = palette[c];
        const dr = r - pal[0];
        const dg = g - pal[1];
        const db = b - pal[2];
        const dist = dr * dr * 2 + dg * dg * 4 + db * db * 3;
        if (dist < bestDist) {
          bestDist = dist;
          idx = c;
          if (dist === 0) break;
        }
      }
      lut[key] = idx;
    }
    out[p] = idx;
  }
  return out;
}

function lzwEncode(writer, indices, minCodeSize) {
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = endCode + 1;
  const maxTableSize = 4096;

  // Sub-block buffer
  const subBlock = new Uint8Array(255);
  let subLen = 0;
  let curAccum = 0;
  let curBits = 0;

  const flushSub = () => {
    if (subLen > 0) {
      writer.writeByte(subLen);
      writer.writeBytes(subBlock, 0, subLen);
      subLen = 0;
    }
  };

  const outputCode = (code) => {
    curAccum |= code << curBits;
    curBits += codeSize;
    while (curBits >= 8) {
      subBlock[subLen++] = curAccum & 0xff;
      if (subLen === 255) flushSub();
      curAccum >>= 8;
      curBits -= 8;
    }
  };

  writer.writeByte(minCodeSize);
  const dict = new Int32Array(maxTableSize * 256).fill(-1);
  const resetDict = () => {
    dict.fill(-1);
    codeSize = minCodeSize + 1;
    nextCode = endCode + 1;
  };

  outputCode(clearCode);
  let prefix = indices[0];

  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const lookup = (prefix << 8) | k;
    const hit = dict[lookup];
    if (hit !== -1) {
      prefix = hit;
    } else {
      outputCode(prefix);
      if (nextCode < maxTableSize) {
        dict[lookup] = nextCode++;
        if (nextCode === 1 << codeSize && codeSize < 12) {
          codeSize++;
        }
      } else {
        outputCode(clearCode);
        resetDict();
      }
      prefix = k;
    }
  }

  outputCode(prefix);
  outputCode(endCode);

  if (curBits > 0) {
    subBlock[subLen++] = curAccum & 0xff;
  }
  flushSub();
  writer.writeByte(0); // block terminator
}

/**
 * Encodes an array of ImageData frames into a looping GIF Blob.
 */
export async function encodeGifFromImageData(frames, width, height, { fps = 10, maxColors = 128, onProgress } = {}) {
  const writer = new ByteWriter();
  const delayCs = Math.max(2, Math.round(100 / fps));

  // Build shared palette from sampled frames (first, middle, late, last) for tiny file size & smooth gradients
  const sampleIndices = [0, Math.floor(frames.length * 0.25), Math.floor(frames.length * 0.55), Math.floor(frames.length * 0.8), frames.length - 1];
  const uniqueSamples = [...new Set(sampleIndices.filter((i) => i >= 0 && i < frames.length))];
  const combinedLen = uniqueSamples.reduce((acc, idx) => acc + frames[idx].data.length, 0);
  const combined = new Uint8ClampedArray(combinedLen);
  let offset = 0;
  for (const idx of uniqueSamples) {
    combined.set(frames[idx].data, offset);
    offset += frames[idx].data.length;
  }

  const palette = buildPalette(combined, maxColors);
  const colorTableBits = Math.max(1, Math.ceil(Math.log2(palette.length)) - 1);
  const colorTableSize = 1 << (colorTableBits + 1);
  const minCodeSize = Math.max(2, colorTableBits + 1);

  // Header
  writer.writeASCII('GIF89a');
  writer.writeShort(width);
  writer.writeShort(height);
  writer.writeByte(0xf0 | colorTableBits); // GCT flag + resolution + size
  writer.writeByte(0); // bg color index
  writer.writeByte(0); // aspect ratio

  // Global Color Table
  for (let i = 0; i < colorTableSize; i++) {
    const c = palette[i] || [7, 7, 9];
    writer.writeByte(c[0]);
    writer.writeByte(c[1]);
    writer.writeByte(c[2]);
  }

  // Netscape loop extension (infinite loop)
  writer.writeByte(0x21);
  writer.writeByte(0xff);
  writer.writeByte(11);
  writer.writeASCII('NETSCAPE2.0');
  writer.writeByte(3);
  writer.writeByte(1);
  writer.writeShort(0);
  writer.writeByte(0);

  for (let i = 0; i < frames.length; i++) {
    const indexed = mapPixelsToPalette(frames[i].data, palette);

    // Graphic Control Extension
    writer.writeByte(0x21);
    writer.writeByte(0xf9);
    writer.writeByte(4);
    writer.writeByte(0x04); // dispose: keep
    writer.writeShort(i === frames.length - 1 ? delayCs * 4 : delayCs);
    writer.writeByte(0); // transparent index (unused)
    writer.writeByte(0);

    // Image Descriptor
    writer.writeByte(0x2c);
    writer.writeShort(0);
    writer.writeShort(0);
    writer.writeShort(width);
    writer.writeShort(height);
    writer.writeByte(0); // no local color table

    lzwEncode(writer, indexed, minCodeSize);

    if (onProgress) onProgress((i + 1) / frames.length);
    if (i % 2 === 0) await new Promise((r) => setTimeout(r, 0));
  }

  writer.writeByte(0x3b); // trailer
  return new Blob([writer.toUint8Array()], { type: 'image/gif' });
}
