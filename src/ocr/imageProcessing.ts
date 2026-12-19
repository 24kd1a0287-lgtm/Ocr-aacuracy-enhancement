/** Canvas-level image preprocessing: cropping, upscaling, deskew, denoise, sharpen, contrast. */

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load the selected image file.'));
    img.src = src;
  });
}

function makeCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** High-quality stepwise upscale (2x per step) using browser smoothing. */
export function upscaleCanvas(source: HTMLCanvasElement, targetW: number): HTMLCanvasElement {
  let cur = source;
  while (cur.width * 2 <= targetW) {
    const next = makeCanvas(cur.width * 2, cur.height * 2);
    const ctx = next.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cur, 0, 0, next.width, next.height);
    cur = next;
  }
  if (cur.width !== targetW) {
    const next = makeCanvas(targetW, (cur.height * targetW) / cur.width);
    const ctx = next.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cur, 0, 0, next.width, next.height);
    cur = next;
  }
  return cur;
}

/** Grayscale conversion + gamma/lightness normalization (auto contrast). */
function toGrayData(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!;
  const { width: w, height: h } = canvas;
  const data = ctx.getImageData(0, 0, w, h).data;
  const gray = new Float32Array(w * h);
  let min = 255;
  let max = 0;
  for (let i = 0; i < w * h; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const v = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[i] = v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { gray, w, h, min, max, rgba: data };
}

export function stretchContrast(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const { gray, w, h, min, max, rgba } = toGrayData(canvas);
  const out = makeCanvas(w, h);
  const octx = out.getContext('2d')!;
  const o = octx.createImageData(w, h);
  const range = max - min;
  for (let i = 0; i < w * h; i++) {
    const v = range > 0 ? ((gray[i] - min) / range) * 255 : gray[i];
    o.data[i * 4] = o.data[i * 4 + 1] = o.data[i * 4 + 2] = v;
    o.data[i * 4 + 3] = rgba[i * 4 + 3];
  }
  octx.putImageData(o, 0, 0);
  return out;
}

export function grayscaleCanvas(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const { gray, w, h, rgba } = toGrayData(canvas);
  const out = makeCanvas(w, h);
  const octx = out.getContext('2d')!;
  const o = octx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    o.data[i * 4] = o.data[i * 4 + 1] = o.data[i * 4 + 2] = gray[i];
    o.data[i * 4 + 3] = rgba[i * 4 + 3];
  }
  octx.putImageData(o, 0, 0);
  return out;
}

/** Grayscale + saturation-based ink-density map, used to locate the printed label. */
export function getInkDensity(canvas: HTMLCanvasElement): { density: Float32Array; w: number; h: number } {
  const ctx = canvas.getContext('2d')!;
  const { width: w, height: h } = canvas;
  const d = ctx.getImageData(0, 0, w, h).data;
  const density = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const r = d[i * 4];
    const g = d[i * 4 + 1];
    const b = d[i * 4 + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    density[i] = Math.min(1, sat * 1.4 + (1 - lum) * 0.8);
  }
  return { density, w, h };
}

/** Small 3x3 box blur for the brightness background estimate. */
function boxBlur3(src: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          sum += src[yy * w + xx];
          n++;
        }
      }
      out[y * w + x] = sum / n;
    }
  }
  return out;
}

/** 3x3 median filter — removes salt-and-pepper noise from printed labels. */
export function medianFilter3(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const ctx = canvas.getContext('2d')!;
  const { width: w, height: h } = canvas;
  const src = ctx.getImageData(0, 0, w, h);
  const out = makeCanvas(w, h);
  const octx = out.getContext('2d')!;
  const o = octx.createImageData(w, h);
  const win = new Uint8Array(9);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let ch = 0; ch < 3; ch++) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = Math.min(h - 1, Math.max(0, y + dy));
          for (let dx = -1; dx <= 1; dx++) {
            const xx = Math.min(w - 1, Math.max(0, x + dx));
            win[n++] = src.data[(yy * w + xx) * 4 + ch];
          }
        }
        // insertion sort of 9 elements
        for (let i = 1; i < n; i++) {
          const v = win[i];
          let j = i - 1;
          while (j >= 0 && win[j] > v) {
            win[j + 1] = win[j];
            j--;
          }
          win[j + 1] = v;
        }
        o.data[(y * w + x) * 4 + ch] = win[4];
      }
      o.data[(y * w + x) * 4 + 3] = src.data[(y * w + x) * 4 + 3];
    }
  }
  octx.putImageData(o, 0, 0);
  return out;
}

/** Adaptive local-contrast binarization (mean+c k) so faint small print becomes solid text. */
export function adaptiveBinarize(canvas: HTMLCanvasElement, k = 0.14): HTMLCanvasElement {
  const ctx = canvas.getContext('2d')!;
  const { width: w, height: h } = canvas;
  const d = ctx.getImageData(0, 0, w, h);
  const px = d.data;
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    gray[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  }
  const bg = boxBlur3(gray, w, h);
  for (let i = 0; i < w * h; i++) {
    const v = gray[i] > bg[i] * (1 - k) ? 255 : 0;
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v;
  }
  const out = makeCanvas(w, h);
  out.getContext('2d')!.putImageData(d, 0, 0);
  return out;
}

/** Unsharp-mask sharpening for soft/curved label photos. */
export function sharpen(canvas: HTMLCanvasElement, amount = 0.9): HTMLCanvasElement {
  const ctx = canvas.getContext('2d')!;
  const { width: w, height: h } = canvas;
  const d = ctx.getImageData(0, 0, w, h);
  const px = d.data;
  const out = makeCanvas(w, h);
  const octx = out.getContext('2d')!;
  const o = octx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let ch = 0; ch < 3; ch++) {
        const idx = (y * w + x) * 4 + ch;
        const c = px[idx];
        const at = (xx: number, yy: number) =>
          px[(Math.min(h - 1, Math.max(0, yy)) * w + Math.min(w - 1, Math.max(0, xx))) * 4 + ch];
        const blur = (at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1)) / 4;
        const v = c + amount * (c - blur);
        o.data[idx] = Math.min(255, Math.max(0, v));
      }
      o.data[(y * w + x) * 4 + 3] = px[(y * w + x) * 4 + 3];
    }
  }
  octx.putImageData(o, 0, 0);
  return out;
}

/** Normalized darkness map for deskew scoring (lower = darker = ink). */
function inkScore(gray: Float32Array, w: number, h: number): Float32Array {
  const score = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) score[i] = 1 - gray[i] / 255;
  return score;
}

function rowVarianceProfile(score: Float32Array, w: number, h: number, angleDeg: number): number {
  const rad = (angleDeg * Math.PI) / 180;
  const tan = Math.tan(rad);
  const rows = Math.ceil(h + Math.abs(tan) * w);
  const sums = new Float64Array(rows);
  const counts = new Float64Array(rows);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const r = Math.round(y + tan * x);
      if (r < 0 || r >= rows) continue;
      sums[r] += score[y * w + x];
      counts[r]++;
    }
  }
  let mean = 0;
  let n = 0;
  for (let i = 0; i < rows; i++) {
    if (counts[i] === 0) continue;
    mean += sums[i] / counts[i];
    n++;
  }
  if (n === 0) return 0;
  mean /= n;
  let varSum = 0;
  for (let i = 0; i < rows; i++) {
    if (counts[i] === 0) continue;
    const v = sums[i] / counts[i];
    varSum += (v - mean) * (v - mean);
  }
  return varSum / n;
}

export function estimateSkew(canvas: HTMLCanvasElement): number {
  const ctx = canvas.getContext('2d')!;
  const { width: w, height: h } = canvas;
  const d = ctx.getImageData(0, 0, w, h).data;
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    gray[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  }
  const score = inkScore(gray, w, h);
  const sw = Math.min(200, w);
  const sh = Math.max(1, Math.round((h * sw) / w));
  const grid = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const sx = Math.floor((x * w) / sw);
      const sy = Math.floor((y * h) / sh);
      grid[y * sw + x] = score[sy * w + sx];
    }
  }
  let best = 0;
  let bestVar = -1;
  for (let a = -12; a <= 12; a += 0.5) {
    const v = rowVarianceProfile(grid, sw, sh, a);
    if (v > bestVar) {
      bestVar = v;
      best = a;
    }
  }
  return best;
}

export function rotateCanvas(canvas: HTMLCanvasElement, deg: number): HTMLCanvasElement {
  const rad = (deg * Math.PI) / 180;
  const w = canvas.width;
  const h = canvas.height;
  const out = makeCanvas(w, h);
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.translate(w / 2, h / 2);
  ctx.rotate(rad);
  ctx.drawImage(canvas, -w / 2, -h / 2);
  return out;
}

/** Crop a region of the source canvas; scale < 1 upscales so the crop lands near targetW. */
export function cropCanvas(
  source: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  targetW?: number
): HTMLCanvasElement {
  const c = makeCanvas(sw, sh);
  c.getContext('2d')!.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
  if (targetW && sw < targetW) return upscaleCanvas(c, targetW);
  return c;
}

export function canvasToDataUrl(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL('image/png');
}
