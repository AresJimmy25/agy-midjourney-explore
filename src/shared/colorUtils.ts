import type { ColorFamily, PaletteSwatch } from './types.js';

export const COLOR_FAMILY_ORDER: ColorFamily[] = [
  'red',
  'orange',
  'yellow',
  'green',
  'cyan',
  'blue',
  'purple',
  'pink',
  'neutral',
];

export const COLOR_FAMILY_META: Record<ColorFamily, { label: string; dot: string }> = {
  red: { label: '红', dot: '#E11D48' },
  orange: { label: '橙', dot: '#EA580C' },
  yellow: { label: '黄', dot: '#EAB308' },
  green: { label: '绿', dot: '#16A34A' },
  cyan: { label: '青', dot: '#06B6D4' },
  blue: { label: '蓝', dot: '#2563EB' },
  purple: { label: '紫', dot: '#7C3AED' },
  pink: { label: '粉', dot: '#EC4899' },
  neutral: { label: '黑白灰', dot: '#71717A' },
};

export function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function hexToRgb(hex: string): [number, number, number] | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return [
    parseInt(cleaned.slice(0, 2), 16),
    parseInt(cleaned.slice(2, 4), 16),
    parseInt(cleaned.slice(4, 6), 16),
  ];
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = clampByte(r) / 255;
  const gn = clampByte(g) / 255;
  const bn = clampByte(b) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    switch (max) {
      case rn:
        h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
        break;
      case gn:
        h = ((bn - rn) / d + 2) * 60;
        break;
      default:
        h = ((rn - gn) / d + 4) * 60;
        break;
    }
  }
  return [h, s, l];
}

export function classifyColorFamily(r: number, g: number, b: number): ColorFamily {
  const [h, s, l] = rgbToHsl(r, g, b);
  if (s < 0.14 || l < 0.11 || l > 0.93) {
    return 'neutral';
  }
  if (h >= 345 || h < 15) {
    return l > 0.68 && h >= 335 ? 'pink' : 'red';
  }
  if (h < 42) return 'orange';
  if (h < 68) return 'yellow';
  if (h < 162) return 'green';
  if (h < 198) return 'cyan';
  if (h < 255) return 'blue';
  if (h < 295) return 'purple';
  return 'pink';
}

export function normalizePalette(swatches: Array<Partial<PaletteSwatch>> | undefined): PaletteSwatch[] {
  if (!Array.isArray(swatches)) return [];
  const out: PaletteSwatch[] = [];
  const seen = new Set<string>();
  for (const s of swatches) {
    let rgb: [number, number, number] | null = null;
    if (Array.isArray(s.rgb) && s.rgb.length === 3) {
      rgb = [clampByte(Number(s.rgb[0])), clampByte(Number(s.rgb[1])), clampByte(Number(s.rgb[2]))];
    } else if (typeof s.hex === 'string') {
      rgb = hexToRgb(s.hex);
    }
    if (!rgb) continue;
    const hex = rgbToHex(rgb[0], rgb[1], rgb[2]);
    if (seen.has(hex)) continue;
    seen.add(hex);
    const ratio = typeof s.ratio === 'number' && Number.isFinite(s.ratio) ? Math.max(0, Math.min(1, s.ratio)) : 0.2;
    out.push({
      hex,
      rgb,
      ratio: Number(ratio.toFixed(3)),
      family: classifyColorFamily(rgb[0], rgb[1], rgb[2]),
    });
    if (out.length >= 6) break;
  }
  return out;
}

export function extractColorFamilies(palette: PaletteSwatch[]): ColorFamily[] {
  const families: ColorFamily[] = [];
  for (const s of palette) {
    if (!families.includes(s.family)) families.push(s.family);
  }
  return families;
}

/**
 * Pure-JS quantized dominant color extraction from RGBA pixel buffer (usable in browser Canvas,
 * Chrome Extension OffscreenCanvas, and Node unit tests with zero native dependencies).
 */
export function extractDominantPaletteFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  maxSwatches = 5,
): PaletteSwatch[] {
  // 5-bit per channel quantization (32x32x32 buckets)
  const buckets = new Map<number, { count: number; rSum: number; gSum: number; bSum: number }>();
  let totalPixels = 0;

  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3];
    if (a < 128) continue;
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const entry = buckets.get(key);
    if (entry) {
      entry.count++;
      entry.rSum += r;
      entry.gSum += g;
      entry.bSum += b;
    } else {
      buckets.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
    }
    totalPixels++;
  }

  if (totalPixels === 0) return [];

  // Score buckets: balance pixel share with mild saturation boost so vivid accents aren't completely drowned out
  const candidates = Array.from(buckets.values())
    .map((b) => {
      const r = b.rSum / b.count;
      const g = b.gSum / b.count;
      const bl = b.bSum / b.count;
      const [, sat] = rgbToHsl(r, g, bl);
      const weight = b.count * (1 + sat * 0.45);
      return { r, g, b: bl, count: b.count, weight };
    })
    .sort((a, b) => b.weight - a.weight);

  const picked: Array<{ r: number; g: number; b: number; count: number }> = [];
  const minDistSq = 42 * 42;

  for (const c of candidates) {
    if (picked.length >= maxSwatches) break;
    const tooClose = picked.some((p) => {
      const dr = p.r - c.r;
      const dg = p.g - c.g;
      const db = p.b - c.b;
      return dr * dr + dg * dg + db * db < minDistSq;
    });
    if (!tooClose) {
      picked.push(c);
    }
  }

  // Fill remaining slots with relaxed threshold if image is very monochromatic
  if (picked.length < Math.min(3, maxSwatches)) {
    for (const c of candidates) {
      if (picked.length >= maxSwatches) break;
      const tooClose = picked.some((p) => {
        const dr = p.r - c.r;
        const dg = p.g - c.g;
        const db = p.b - c.b;
        return dr * dr + dg * dg + db * db < 18 * 18;
      });
      if (!tooClose) picked.push(c);
    }
  }

  const pickedSum = picked.reduce((acc, p) => acc + p.count, 0) || totalPixels;
  return picked.map((p) => {
    const r = clampByte(p.r);
    const g = clampByte(p.g);
    const b = clampByte(p.b);
    return {
      hex: rgbToHex(r, g, b),
      rgb: [r, g, b],
      ratio: Number((p.count / pickedSum).toFixed(3)),
      family: classifyColorFamily(r, g, b),
    };
  });
}
