import { createWorker, type Worker } from 'tesseract.js';
import {
  loadImage,
  upscaleCanvas,
  stretchContrast,
  grayscaleCanvas,
  medianFilter3,
  adaptiveBinarize,
  sharpen,
  estimateSkew,
  rotateCanvas,
  cropCanvas,
} from './imageProcessing';
import { detectLabelBoxes } from './labelDetection';
import { extractFields, mergeFields, type ExtractedFields } from './fieldExtraction';

export interface PassResult {
  name: string;
  text: string;
  confidence: number;
  wordCount: number;
}

export interface OcrOutcome {
  text: string;
  confidence: number;
  fields: ExtractedFields;
  passes: PassResult[];
  regions: { name: string; dataUrl: string }[];
  rotationApplied: number;
  labelCount: number;
}

export type ProgressFn = (stage: string, pct: number) => void;

// tesseract.js v7 only returns word-level data when `blocks: true` is requested
// in the recognize output; parse the nested blocks → paragraphs → lines → words tree.
interface TBbox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
interface TWord {
  text: string;
  confidence: number;
  bbox?: TBbox;
}
interface TLine {
  words?: TWord[];
  text?: string;
  confidence?: number;
}
interface TParagraph {
  lines?: TLine[];
}
interface TBlock {
  paragraphs?: TParagraph[];
}
interface TPage {
  text?: string;
  confidence?: number | null;
  blocks?: TBlock[] | null;
}

function collectWords(page: TPage): TWord[] {
  const words: TWord[] = [];
  for (const block of page.blocks ?? []) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        for (const w of line.words ?? []) {
          if (w.text && w.text.trim().length > 0) words.push({ text: w.text, confidence: w.confidence });
        }
      }
    }
  }
  return words;
}

/**
 * Join recognized words back into lines using word bounding-box rows, so the
 * label's visual line structure is preserved even when punctuation never
 * triggers a line break. Vertical gaps between words larger than the median
 * word height start a new line.
 */
function joinWordsIntoLines(words: TWord[]): string[] {
  if (words.length === 0) return [];
  const heights = words.map((w) => (w.bbox ? w.bbox.y1 - w.bbox.y0 : 0)).filter((h) => h > 0);
  const medianH = heights.length > 0 ? [...heights].sort((a, b) => a - b)[Math.floor(heights.length / 2)] : 12;
  const sorted = [...words].sort((a, b) => (a.bbox?.y0 ?? 0) - (b.bbox?.y0 ?? 0));
  const lines: TWord[][] = [];
  let current: TWord[] = [];
  let currentY: number | null = null;
  for (const w of sorted) {
    const y = w.bbox?.y0 ?? 0;
    if (currentY !== null && Math.abs(y - currentY) > medianH * 1.4) {
      lines.push(current);
      current = [];
    }
    current.push(w);
    currentY = y;
  }
  if (current.length > 0) lines.push(current);
  return lines
    .map((lineWords) =>
      lineWords
        .sort((a, b) => (a.bbox?.x0 ?? 0) - (b.bbox?.x0 ?? 0))
        .map((w) => w.text.trim())
        .join(' ')
        .replace(/\s{2,}/g, ' ')
        .trim()
    )
    .filter((l) => l.length > 0);
}

async function runTesseract(
  worker: Worker,
  canvas: HTMLCanvasElement,
  psm: number
): Promise<PassResult> {
  await worker.setParameters({
    tessedit_pageseg_mode: String(psm) as never,
    preserve_interword_spaces: '1',
  });
  const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
  const page = data as unknown as TPage;
  const words = collectWords(page);
  const lines = joinWordsIntoLines(words);
  const text = lines.length > 0 ? lines.join('\n') : (page.text ?? '');
  const conf =
    words.length > 0
      ? words.reduce((s, w) => s + w.confidence, 0) / words.length
      : (page.confidence ?? 0);
  return { name: `psm${psm}`, text, confidence: Math.round(conf * 10) / 10, wordCount: words.length };
}

interface Variant {
  name: string;
  canvas: HTMLCanvasElement;
}

function buildVariants(base: HTMLCanvasElement): Variant[] {
  const gray = grayscaleCanvas(base);
  const stretched = stretchContrast(base);
  const denoised = medianFilter3(gray);
  const binarized = adaptiveBinarize(stretched, 0.14);
  const binarizedLowK = adaptiveBinarize(stretched, 0.08);
  return [
    { name: 'color', canvas: base },
    { name: 'gray', canvas: gray },
    { name: 'contrast', canvas: stretched },
    { name: 'denoised-sharp', canvas: sharpen(denoised, 1.2) },
    { name: 'sharpened', canvas: sharpen(stretched, 1.1) },
    { name: 'binarized', canvas: binarized },
    { name: 'binarized-soft', canvas: binarizedLowK },
  ];
}

interface OcrJob {
  region: string;
  variant: string;
  canvas: HTMLCanvasElement;
  psm: number;
}

const WORKER_COUNT = 4;

/** Runs the full multi-pass OCR pipeline on a single image. */
export async function runOcrPipeline(
  file: File,
  onProgress: ProgressFn
): Promise<OcrOutcome> {
  onProgress('Loading image', 5);
  const img = await loadImage(URL.createObjectURL(file));
  const source = document.createElement('canvas');
  source.width = img.naturalWidth;
  source.height = img.naturalHeight;
  source.getContext('2d')!.drawImage(img, 0, 0);

  // upscale small photos so small print survives enhancement
  const targetW = 1600;
  const working = source.width < targetW ? upscaleCanvas(source, targetW) : source;

  onProgress('Detecting label regions', 12);
  const boxes = detectLabelBoxes(working, 2);
  const regions: { name: string; dataUrl: string }[] = [];

  // deskew the full image once
  onProgress('Correcting rotation', 18);
  const skew = estimateSkew(working);
  const deskewed = Math.abs(skew) > 0.5 ? rotateCanvas(working, skew) : working;
  const rotationApplied = Math.abs(skew) > 0.5 ? skew : 0;

  const regionsToProcess: { name: string; canvas: HTMLCanvasElement }[] = [];
  boxes.forEach((b, i) => {
    const pad = Math.round(Math.min(b.w, b.h) * 0.04);
    const crop = cropCanvas(
      deskewed,
      Math.max(0, b.x - pad),
      Math.max(0, b.y - pad),
      Math.min(working.width - Math.max(0, b.x - pad), b.w + pad * 2),
      Math.min(working.height - Math.max(0, b.y - pad), b.h + pad * 2),
      1400
    );
    regionsToProcess.push({ name: `Label ${i + 1}`, canvas: crop });
    regions.push({ name: `Label ${i + 1}`, dataUrl: crop.toDataURL('image/png') });
  });
  regionsToProcess.push({ name: 'Full image', canvas: deskewed });
  regions.push({ name: 'Full image', dataUrl: deskewed.toDataURL('image/png') });

  // Build the job list up front, then spread it across parallel workers.
  const jobs: OcrJob[] = [];
  for (const region of regionsToProcess) {
    const variants = buildVariants(region.canvas);
    const chosen = [variants[0], variants[3], variants[5], variants[6]];
    for (const variant of chosen) {
      const psms = region.name === 'Full image' ? [3, 6] : [6, 11];
      for (const psm of psms) jobs.push({ region: region.name, variant: variant.name, canvas: variant.canvas, psm });
    }
  }

  onProgress('Starting OCR engine', 22);
  const workers = await Promise.all(
    Array.from({ length: WORKER_COUNT }, () => createWorker('eng', 1, { logger: () => {} }))
  );

  const passes: PassResult[] = [];
  const fieldsAcc: ExtractedFields = {};
  let done = 0;

  const queues = workers.map((worker, w) =>
    jobs.filter((_, i) => i % workers.length === w).map((job) => async () => {
      const res = await runTesseract(worker, job.canvas, job.psm);
      done++;
      onProgress(`OCR ${job.region} · ${job.variant}`, 24 + Math.round((done / jobs.length) * 68));
      return { job, res };
    })
  );
  try {
    // Jobs sharing a worker must run sequentially, or one job's page-layout
    // setting could be overwritten by another before recognition starts.
    const results = (await Promise.all(
      queues.map((q) => q.reduce((p, fn) => p.then(fn), Promise.resolve<{ job: OcrJob | null; res: PassResult | null }>({ job: null, res: null })))
    )).flat();
    for (const { job, res } of results) {
      if (!job || !res) continue;
      if (res.wordCount > 0) {
        passes.push({ ...res, name: `${job.region}/${job.variant}/psm${job.psm}` });
        mergeFields(fieldsAcc, extractFields(res.text));
      }
    }
  } finally {
    await Promise.all(workers.map((w) => w.terminate()));
  }

  onProgress('Extracting fields', 95);
  const sortedPasses = [...passes].sort((a, b) => b.confidence - a.confidence);
  const chosenText = sortedPasses[0]?.text ?? '';

  onProgress('Done', 100);
  return {
    text: chosenText,
    confidence: sortedPasses[0]?.confidence ?? 0,
    fields: fieldsAcc,
    passes: sortedPasses.slice(0, 8),
    regions,
    rotationApplied,
    labelCount: boxes.length,
  };
}
