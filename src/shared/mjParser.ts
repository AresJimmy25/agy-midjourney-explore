import type { AspectCategory, ImagineDraftParams, MjParams, Moodboard, PaletteSwatch } from './types.js';
import { clampByte, classifyColorFamily, rgbToHex } from './colorUtils.js';

const BOOLEAN_FLAGS = new Set([
  'raw', 'tile', 'fast', 'relax', 'turbo', 'draft', 'thinking', 'stealth', 'public', 'video',
]);

const KNOWN_FLAGS = new Set([
  'ar', 'aspect', 'v', 'version', 'niji', 's', 'stylize', 'c', 'chaos',
  'w', 'weird', 'q', 'quality', 'seed', 'style', 'raw', 'tile', 'sref',
  'sw', 'sv', 'p', 'profile', 'cref', 'cw', 'oref', 'ow', 'no', 'iw', 'stop',
  'r', 'repeat', 'exp', 'fast', 'relax', 'turbo', 'draft', 'thinking', 'motion', 'stealth', 'public',
]);

export const BUILTIN_MJ_MODELS: Array<{ id: string; label: string }> = [
  { id: '9', label: 'Model v 9（最新默认）' },
  { id: '8.2', label: 'Model v 8.2' },
  { id: '8.1', label: 'Model v 8.1' },
  { id: '8', label: 'Model v 8.0' },
  { id: '7', label: 'Model v 7' },
  { id: 'niji7', label: 'Niji 7（二次元最新）' },
  { id: 'niji6', label: 'Niji 6（二次元）' },
  { id: '6.1', label: 'Model v 6.1' },
  { id: '6', label: 'Model v 6' },
  { id: '5.2', label: 'Model v 5.2' },
];

export const DEFAULT_AVAILABLE_MODELS = BUILTIN_MJ_MODELS.map((m) => m.id);

export function emptyMjParams(): MjParams {
  return {
    sref: [],
    profile: [],
    oref: [],
    cref: [],
    other: [],
  };
}

export function defaultImagineDraft(): ImagineDraftParams {
  return {
    prompt: '',
    ar: '16:9',
    version: '9',
    raw: false,
    thinking: false,
    personalizeGlobal: false,
    stealth: false,
    stylize: 100,
    weird: 0,
    chaos: 0,
    sw: undefined,
    iw: undefined,
    ow: undefined,
    cw: undefined,
    quality: '',
    speed: '',
    draft: false,
    tile: false,
    videoMode: '',
    seed: '',
    no: '',
    repeat: 1,
    moodboardIds: [],
    personalizeCodes: [],
    refs: [],
  };
}

/**
 * Parses a Midjourney prompt string into clean prompt text and structured parameters.
 * Normalizes macOS/web en-dash & em-dash flag prefixes (`—ar`, `–sref`) to `--`.
 */
export function parseMidjourneyPrompt(rawPrompt: string): { cleanPrompt: string; params: MjParams } {
  const params = emptyMjParams();
  if (!rawPrompt || !rawPrompt.trim()) {
    return { cleanPrompt: '', params };
  }

  const normalized = rawPrompt
    .replace(/\r\n/g, '\n')
    .replace(/(^|\s)[—–]([a-zA-Z]+)/g, '$1--$2')
    .trim();

  const flagRegex = /(?:^|\s)--([a-zA-Z][a-zA-Z0-9_-]*)(?=\s|$)/g;
  const matches: Array<{ flag: string; fullStart: number; valueStart: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = flagRegex.exec(normalized)) !== null) {
    const flag = m[1].toLowerCase();
    if (!KNOWN_FLAGS.has(flag) && flag.length > 14) continue;
    const matchText = m[0];
    const leadingWs = matchText.startsWith('--') ? 0 : 1;
    matches.push({
      flag,
      fullStart: m.index + leadingWs,
      valueStart: m.index + matchText.length,
    });
  }

  if (matches.length === 0) {
    return { cleanPrompt: normalized, params };
  }

  const cleanPrompt = normalized.slice(0, matches[0].fullStart).trim();

  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const nextStart = i + 1 < matches.length ? matches[i + 1].fullStart : normalized.length;
    const rawVal = normalized.slice(cur.valueStart, nextStart).trim();

    switch (cur.flag) {
      case 'ar':
      case 'aspect':
        if (rawVal) params.ar = rawVal.split(/\s+/)[0];
        break;
      case 'v':
      case 'version':
        if (rawVal) params.version = rawVal.split(/\s+/)[0];
        break;
      case 'niji':
        params.niji = rawVal ? rawVal.split(/\s+/)[0] : '6';
        break;
      case 's':
      case 'stylize':
        if (rawVal) params.stylize = rawVal.split(/\s+/)[0];
        break;
      case 'c':
      case 'chaos':
        if (rawVal) params.chaos = rawVal.split(/\s+/)[0];
        break;
      case 'w':
      case 'weird':
        if (rawVal) params.weird = rawVal.split(/\s+/)[0];
        break;
      case 'q':
      case 'quality':
        if (rawVal) params.quality = rawVal.split(/\s+/)[0];
        break;
      case 'sw':
        if (rawVal) params.sw = rawVal.split(/\s+/)[0];
        break;
      case 'iw':
        if (rawVal) params.iw = rawVal.split(/\s+/)[0];
        break;
      case 'ow':
        if (rawVal) params.ow = rawVal.split(/\s+/)[0];
        break;
      case 'cw':
        if (rawVal) params.cw = rawVal.split(/\s+/)[0];
        break;
      case 'seed':
        if (rawVal) params.seed = rawVal.split(/\s+/)[0];
        break;
      case 'style':
        if (rawVal) {
          params.style = rawVal;
          if (rawVal.toLowerCase().split(/\s+/).includes('raw')) {
            params.raw = true;
          }
        }
        break;
      case 'raw':
        params.raw = true;
        break;
      case 'tile':
        params.tile = true;
        break;
      case 'draft':
        params.draft = true;
        break;
      case 'thinking':
        params.thinking = true;
        break;
      case 'fast':
      case 'relax':
      case 'turbo':
        params.speed = cur.flag;
        break;
      case 'sref':
        if (rawVal) {
          for (const tok of rawVal.split(/\s+/).filter(Boolean)) {
            if (!params.sref.includes(tok)) params.sref.push(tok);
          }
        }
        break;
      case 'p':
      case 'profile':
        if (rawVal) {
          for (const tok of rawVal.split(/\s+/).filter(Boolean)) {
            if (!params.profile.includes(tok)) params.profile.push(tok);
          }
        } else if (!params.profile.includes('default')) {
          params.profile.push('default');
        }
        break;
      case 'oref':
        if (rawVal) {
          for (const tok of rawVal.split(/\s+/).filter(Boolean)) {
            if (!params.oref.includes(tok)) params.oref.push(tok);
          }
        }
        break;
      case 'cref':
        if (rawVal) {
          for (const tok of rawVal.split(/\s+/).filter(Boolean)) {
            if (!params.cref.includes(tok)) params.cref.push(tok);
          }
        }
        break;
      case 'no':
        if (rawVal) params.no = params.no ? `${params.no}, ${rawVal}` : rawVal;
        break;
      default:
        params.other.push({
          flag: cur.flag,
          value: BOOLEAN_FLAGS.has(cur.flag) && !rawVal ? 'true' : rawVal,
        });
        break;
    }
  }

  return { cleanPrompt, params };
}

/**
 * Composes a production-ready Midjourney Web Imagine command string from structured UI controls,
 * mounted reference slots, and selected Moodboards.
 */
export function composeMidjourneyCommand(
  draft: ImagineDraftParams,
  moodboards: Moodboard[] = [],
  moodboardFallbackUrls?: Map<string, string[]>,
): string {
  const parts: string[] = [];

  // 1. Leading image prompts (Midjourney syntax puts image URLs before text prompt)
  const imageRefs = draft.refs.filter((r) => r.kind === 'image' && r.value.trim());
  for (const ref of imageRefs) {
    parts.push(ref.value.trim());
  }

  // 2. Main text prompt (strip trailing duplicate flags already controlled by UI? No, preserve user's text cleanly)
  const trimmedPrompt = (draft.prompt || '').trim();
  if (trimmedPrompt) {
    parts.push(trimmedPrompt);
  }

  // Helper to avoid duplicating a flag the user manually typed into prompt
  const hasFlagInText = (flag: string) =>
    new RegExp(`(?:^|\\s)--${flag}(?:\\s|$)`, 'i').test(trimmedPrompt);

  // 3. Collect Moodboard codes (--p) and fallback srefs
  const pCodes = new Set<string>();
  const srefVals = new Set<string>();

  for (const c of draft.personalizeCodes || []) {
    if (c.trim()) pCodes.add(c.trim());
  }
  for (const r of draft.refs) {
    if (r.kind === 'sref' && r.value.trim()) srefVals.add(r.value.trim());
  }
  for (const mbId of draft.moodboardIds || []) {
    const mb = moodboards.find((m) => m.id === mbId);
    if (!mb) continue;
    if (mb.mjCode && mb.mjCode.trim()) {
      pCodes.add(mb.mjCode.trim());
    } else if (moodboardFallbackUrls) {
      const urls = moodboardFallbackUrls.get(mb.id) || [];
      for (const u of urls.slice(0, 4)) srefVals.add(u);
    }
  }

  const orefVals = draft.refs.filter((r) => r.kind === 'oref' && r.value.trim()).map((r) => r.value.trim());
  const crefVals = draft.refs.filter((r) => r.kind === 'cref' && r.value.trim()).map((r) => r.value.trim());

  if (draft.ar && draft.ar !== '1:1' && !hasFlagInText('ar') && !hasFlagInText('aspect')) {
    parts.push(`--ar ${draft.ar}`);
  } else if (draft.ar === '1:1' && !hasFlagInText('ar') && !hasFlagInText('aspect')) {
    // 1:1 is MJ default; keep clean unless explicit needed
  }

  if (draft.version && !hasFlagInText('v') && !hasFlagInText('version') && !hasFlagInText('niji')) {
    const nijiMatch = draft.version.trim().match(/^niji\s*([0-9.]+)$/i);
    if (nijiMatch) parts.push(`--niji ${nijiMatch[1]}`);
    else parts.push(`--v ${draft.version.trim().replace(/^v\s*/i, '')}`);
  }

  if (draft.raw && !hasFlagInText('raw') && !hasFlagInText('style')) {
    const verNum = parseFloat(draft.version.replace(/^v/i, ''));
    parts.push(!Number.isNaN(verNum) && verNum >= 7 ? '--raw' : '--style raw');
  }

  if (draft.thinking && !hasFlagInText('thinking')) {
    parts.push('--thinking');
  }

  if (typeof draft.stylize === 'number' && draft.stylize !== 100 && !hasFlagInText('s') && !hasFlagInText('stylize')) {
    parts.push(`--s ${Math.max(0, Math.min(1000, Math.round(draft.stylize)))}`);
  }

  if (typeof draft.chaos === 'number' && draft.chaos > 0 && !hasFlagInText('c') && !hasFlagInText('chaos')) {
    parts.push(`--c ${Math.max(0, Math.min(100, Math.round(draft.chaos)))}`);
  }

  if (typeof draft.weird === 'number' && draft.weird > 0 && !hasFlagInText('w') && !hasFlagInText('weird')) {
    parts.push(`--w ${Math.max(0, Math.min(3000, Math.round(draft.weird)))}`);
  }

  if (imageRefs.length > 0 && typeof draft.iw === 'number' && draft.iw !== 1 && !hasFlagInText('iw')) {
    parts.push(`--iw ${Number(draft.iw.toFixed(2))}`);
  }

  if (srefVals.size > 0 && !hasFlagInText('sref')) {
    parts.push(`--sref ${Array.from(srefVals).join(' ')}`);
    if (typeof draft.sw === 'number' && draft.sw !== 100 && !hasFlagInText('sw')) {
      parts.push(`--sw ${Math.max(0, Math.min(1000, Math.round(draft.sw)))}`);
    }
  }

  if (orefVals.length > 0 && !hasFlagInText('oref')) {
    parts.push(`--oref ${orefVals.join(' ')}`);
    if (typeof draft.ow === 'number' && draft.ow !== 100 && !hasFlagInText('ow')) {
      parts.push(`--ow ${Math.max(1, Math.min(1000, Math.round(draft.ow)))}`);
    }
  }

  if (crefVals.length > 0 && !hasFlagInText('cref')) {
    parts.push(`--cref ${crefVals.join(' ')}`);
    if (typeof draft.cw === 'number' && draft.cw !== 100 && !hasFlagInText('cw')) {
      parts.push(`--cw ${Math.max(0, Math.min(100, Math.round(draft.cw)))}`);
    }
  }

  if (pCodes.size > 0 && !hasFlagInText('p') && !hasFlagInText('profile')) {
    parts.push(`--p ${Array.from(pCodes).join(' ')}`);
  } else if (draft.personalizeGlobal && !hasFlagInText('p') && !hasFlagInText('profile')) {
    parts.push('--p');
  }

  if (draft.quality && !hasFlagInText('q') && !hasFlagInText('quality')) {
    parts.push(`--q ${draft.quality}`);
  }

  if (draft.no && draft.no.trim() && !hasFlagInText('no')) {
    parts.push(`--no ${draft.no.trim()}`);
  }

  if (draft.seed && /^\d+$/.test(draft.seed.trim()) && !hasFlagInText('seed')) {
    parts.push(`--seed ${draft.seed.trim()}`);
  }

  if (draft.tile && !hasFlagInText('tile')) parts.push('--tile');
  if (draft.draft && !hasFlagInText('draft')) parts.push('--draft');
  if (draft.stealth && !hasFlagInText('stealth')) parts.push('--stealth');
  if (draft.videoMode && !hasFlagInText('video')) {
    parts.push(`--motion ${draft.videoMode}`);
  }
  if (draft.speed && !hasFlagInText(draft.speed)) parts.push(`--${draft.speed}`);
  if (typeof draft.repeat === 'number' && draft.repeat > 1 && !hasFlagInText('r') && !hasFlagInText('repeat')) {
    parts.push(`--r ${Math.min(10, Math.round(draft.repeat))}`);
  }

  return parts.join(' ').trim();
}

/**
 * Merges palettes from multiple reference images on a Moodboard into 6 representative board swatches.
 */
export function aggregateMoodboardPalette(palettes: PaletteSwatch[][], maxSwatches = 6): PaletteSwatch[] {
  const flat: PaletteSwatch[] = [];
  for (const pal of palettes) {
    for (const s of pal) flat.push(s);
  }
  if (flat.length === 0) return [];

  // Cluster similar colors (Euclidean distance < 46)
  const clusters: Array<{ rSum: number; gSum: number; bSum: number; weight: number }> = [];
  for (const s of flat) {
    const w = Math.max(0.05, s.ratio || 0.2);
    let matched = false;
    for (const cl of clusters) {
      const cr = cl.rSum / cl.weight;
      const cg = cl.gSum / cl.weight;
      const cb = cl.bSum / cl.weight;
      const dSq = (cr - s.rgb[0]) ** 2 + (cg - s.rgb[1]) ** 2 + (cb - s.rgb[2]) ** 2;
      if (dSq < 46 * 46) {
        cl.rSum += s.rgb[0] * w;
        cl.gSum += s.rgb[1] * w;
        cl.bSum += s.rgb[2] * w;
        cl.weight += w;
        matched = true;
        break;
      }
    }
    if (!matched) {
      clusters.push({
        rSum: s.rgb[0] * w,
        gSum: s.rgb[1] * w,
        bSum: s.rgb[2] * w,
        weight: w,
      });
    }
  }

  clusters.sort((a, b) => b.weight - a.weight);
  const top = clusters.slice(0, maxSwatches);
  const sumW = top.reduce((acc, c) => acc + c.weight, 0) || 1;
  return top.map((c) => {
    const r = clampByte(c.rSum / c.weight);
    const g = clampByte(c.gSum / c.weight);
    const b = clampByte(c.bSum / c.weight);
    return {
      hex: rgbToHex(r, g, b),
      rgb: [r, g, b],
      ratio: Number((c.weight / sumW).toFixed(3)),
      family: classifyColorFamily(r, g, b),
    };
  });
}

export function extractJobInfoFromUrl(url: string | undefined): { jobId?: string; imageIndex?: number } {
  if (!url) return {};
  const cdnMatch = url.match(
    /cdn\.midjourney\.com\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/\d+_(\d+))?/i,
  );
  if (cdnMatch) {
    return {
      jobId: cdnMatch[1].toLowerCase(),
      imageIndex: cdnMatch[2] !== undefined ? Number(cdnMatch[2]) : undefined,
    };
  }
  const pageMatch = url.match(
    /midjourney\.com\/jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
  );
  if (pageMatch) {
    const idxMatch = url.match(/[?&]index=(\d+)/i);
    return {
      jobId: pageMatch[1].toLowerCase(),
      imageIndex: idxMatch ? Number(idxMatch[1]) : undefined,
    };
  }
  return {};
}

export function classifyAspect(width?: number, height?: number, arParam?: string): {
  aspectRatio?: number;
  aspectCategory?: AspectCategory;
} {
  let ratio: number | undefined;
  if (width && height && width > 0 && height > 0) {
    ratio = Number((width / height).toFixed(3));
  } else if (arParam) {
    const m = arParam.match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
    if (m) {
      const w = Number(m[1]);
      const h = Number(m[2]);
      if (w > 0 && h > 0) ratio = Number((w / h).toFixed(3));
    }
  }
  if (!ratio) return {};
  let aspectCategory: AspectCategory = 'square';
  if (ratio >= 1.85) aspectCategory = 'ultrawide';
  else if (ratio > 1.12) aspectCategory = 'landscape';
  else if (ratio < 0.88) aspectCategory = 'portrait';
  return { aspectRatio: ratio, aspectCategory };
}

export function deriveItemTitle(cleanPrompt: string, fallback?: string): string {
  const base = (cleanPrompt || fallback || 'Untitled Midjourney Reference')
    .replace(/\s+/g, ' ')
    .trim();
  if (base.length <= 56) return base;
  const cut = base.slice(0, 56);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > 24 ? cut.slice(0, lastSpace) : cut).trim() + '…';
}
