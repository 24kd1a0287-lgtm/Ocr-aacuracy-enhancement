import { getInkDensity } from './imageProcessing';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Locates printed label areas by building an integral image of the
 * ink/saturation density map and sliding a window over candidate scales.
 * Returns up to `count` non-overlapping candidate boxes, largest first.
 */
export function detectLabelBoxes(canvas: HTMLCanvasElement, count = 2): Box[] {
  const { density, w, h } = getInkDensity(canvas);
  // integral image
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    for (let x = 0; x < w; x++) {
      rowSum += density[y * w + x];
      integral[(y + 1) * (w + 1) + (x + 1)] = integral[y * (w + 1) + (x + 1)] + rowSum;
    }
  }
  const areaSum = (x: number, y: number, bw: number, bh: number) => {
    const x2 = Math.min(w, x + bw);
    const y2 = Math.min(h, y + bh);
    const x1 = Math.max(0, x);
    const y1 = Math.max(0, y);
    return integral[y2 * (w + 1) + x2] - integral[y1 * (w + 1) + x2] - integral[y2 * (w + 1) + x1] + integral[y1 * (w + 1) + x1];
  };

  // density split into thirds: front/back label bands of the package
  const bands: Box[] = [
    { x: 0, y: 0, w, h: Math.round(h / 2) },
    { x: 0, y: Math.round(h / 2), w, h: h - Math.round(h / 2) },
  ];
  if (w > h) {
    // landscape photos: left/right split is more meaningful
    bands[0] = { x: 0, y: 0, w: Math.round(w / 2), h };
    bands[1] = { x: Math.round(w / 2), y: 0, w: w - Math.round(w / 2), h };
  }

  const candidates: { box: Box; score: number }[] = [];
  for (const band of bands) {
    let bestBox: Box | null = null;
    let bestScore = 0;
    for (const scale of [0.9, 0.75, 0.6, 0.45]) {
      const bw = Math.round(band.w * scale);
      const bh = Math.round(band.h * scale);
      if (bw < 40 || bh < 40) continue;
      const stepX = Math.max(8, Math.round(bw / 8));
      const stepY = Math.max(8, Math.round(bh / 8));
      for (let y = band.y; y + bh <= band.y + band.h + 1; y += stepY) {
        for (let x = band.x; x + bw <= band.x + band.w + 1; x += stepX) {
          const sum = areaSum(x, y, bw, bh);
          const norm = sum / (bw * bh);
          // label = a window with a healthy amount of printed ink, not the full package
          const score = norm > 0.06 && norm < 0.75 ? norm * (1 - Math.abs(norm - 0.35)) : 0;
          if (score > bestScore) {
            bestScore = score;
            bestBox = { x, y, w: bw, h: bh };
          }
        }
      }
      if (bestBox) break;
    }
    if (bestBox) candidates.push({ box: bestBox, score: bestScore });
  }

  const kept: Box[] = [];
  for (const { box } of candidates.sort((a, b) => b.score - a.score)) {
    if (kept.length >= count) break;
    const overlaps = kept.some(
      (k) =>
        Math.max(0, Math.min(k.x + k.w, box.x + box.w) - Math.max(k.x, box.x)) *
          Math.max(0, Math.min(k.y + k.h, box.y + box.h) - Math.max(k.y, box.y)) >
        0.5 * Math.min(k.w * k.h, box.w * box.h)
    );
    if (!overlaps) kept.push(box);
  }
  if (kept.length === 0) kept.push({ x: 0, y: 0, w, h });
  return kept;
}
