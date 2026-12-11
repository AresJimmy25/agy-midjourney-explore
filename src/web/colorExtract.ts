import { extractDominantPaletteFromRgba } from '../shared/colorUtils.js';
import type { PaletteSwatch } from '../shared/types.js';

export interface AnalyzedImage {
  width: number;
  height: number;
  thumbDataUrl: string;
  palette: PaletteSwatch[];
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法解码图片'));
    img.src = src;
  });
}

/**
 * Decodes an image data URL in browser Canvas to measure dimensions,
 * generate a compact WebP/JPEG thumbnail, and extract a 5-color dominant palette.
 */
export async function analyzeImageDataUrl(dataUrl: string, maxThumbSide = 440): Promise<AnalyzedImage> {
  const img = await loadImageElement(dataUrl);
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;

  // 1. Sample 64x64 canvas for fast deterministic palette extraction
  const sampleCanvas = document.createElement('canvas');
  const sampleW = 64;
  const sampleH = Math.max(16, Math.min(96, Math.round((height / Math.max(1, width)) * sampleW)));
  sampleCanvas.width = sampleW;
  sampleCanvas.height = sampleH;
  const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  let palette: PaletteSwatch[] = [];
  if (sampleCtx) {
    sampleCtx.drawImage(img, 0, 0, sampleW, sampleH);
    const imgData = sampleCtx.getImageData(0, 0, sampleW, sampleH);
    palette = extractDominantPaletteFromRgba(imgData.data, 5);
  }

  // 2. Build compact thumbnail for masonry grid
  const scale = Math.min(1, maxThumbSide / Math.max(width, height, 1));
  const thumbW = Math.max(1, Math.round(width * scale));
  const thumbH = Math.max(1, Math.round(height * scale));
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = thumbW;
  thumbCanvas.height = thumbH;
  const thumbCtx = thumbCanvas.getContext('2d');
  let thumbDataUrl = dataUrl;
  if (thumbCtx) {
    thumbCtx.drawImage(img, 0, 0, thumbW, thumbH);
    const webp = thumbCanvas.toDataURL('image/webp', 0.82);
    thumbDataUrl = webp.startsWith('data:image/webp') ? webp : thumbCanvas.toDataURL('image/jpeg', 0.84);
  }

  return { width, height, thumbDataUrl, palette };
}

export async function extractPaletteOnly(dataUrl: string): Promise<{ palette: PaletteSwatch[]; width: number; height: number }> {
  const img = await loadImageElement(dataUrl);
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  const sampleCanvas = document.createElement('canvas');
  const sampleW = 64;
  const sampleH = Math.max(16, Math.min(96, Math.round((height / Math.max(1, width)) * sampleW)));
  sampleCanvas.width = sampleW;
  sampleCanvas.height = sampleH;
  const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { palette: [], width, height };
  ctx.drawImage(img, 0, 0, sampleW, sampleH);
  const imgData = ctx.getImageData(0, 0, sampleW, sampleH);
  return {
    palette: extractDominantPaletteFromRgba(imgData.data, 5),
    width,
    height,
  };
}
