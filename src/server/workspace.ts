import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import type { ExportResult, MidjourneyItem, Moodboard, WorkspaceExportTarget } from '../shared/types.js';

function sanitizeSlug(text: string): string {
  const cleaned = text
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return cleaned || 'mj-ref';
}

function formatDateCompact(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '20260101';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function nonOverwritingPath(dir: string, baseName: string, ext: string): string {
  let candidate = join(dir, `${baseName}${ext}`);
  if (!existsSync(candidate)) return candidate;
  for (let i = 2; i < 999; i++) {
    candidate = join(dir, `${baseName}_${i}${ext}`);
    if (!existsSync(candidate)) return candidate;
  }
  return join(dir, `${baseName}_${Date.now()}${ext}`);
}

export function detectWorkspaceTarget(preferredRoot?: string, pluginRoot?: string): WorkspaceExportTarget | null {
  const candidates: string[] = [];
  if (preferredRoot) candidates.push(resolve(preferredRoot));
  if (process.env.MJ_EXPLORE_WORKSPACE) candidates.push(resolve(process.env.MJ_EXPLORE_WORKSPACE));

  const cwd = resolve(process.cwd());
  const normalizedPluginRoot = pluginRoot ? resolve(pluginRoot) : '';
  if (!normalizedPluginRoot || !cwd.startsWith(normalizedPluginRoot)) {
    candidates.push(cwd);
  }

  for (const root of candidates) {
    if (!existsSync(root)) continue;
    try {
      if (!statSync(root).isDirectory()) continue;
    } catch {
      continue;
    }

    const videoStyleDir = join(root, 'videoStyle');
    const categories: string[] = [];
    let hasVideoStyle = false;
    if (existsSync(videoStyleDir) && statSync(videoStyleDir).isDirectory()) {
      hasVideoStyle = true;
      for (const entry of readdirSync(videoStyleDir, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.name.startsWith('.')) {
          categories.push(entry.name);
        }
      }
      categories.sort((a, b) => a.localeCompare(b, 'zh-CN'));
    }

    return {
      workspaceRoot: root,
      videoStyleDir: hasVideoStyle ? videoStyleDir : undefined,
      categories,
    };
  }

  return null;
}

export function exportItemToDirectory(
  item: MidjourneyItem,
  options: {
    workspaceRoot: string;
    category?: string;
    subDir?: string;
    includeMetadata?: boolean;
  },
): ExportResult {
  const root = resolve(options.workspaceRoot);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error(`工作区目录不存在：${root}`);
  }

  let targetDir: string;
  if (options.category && options.category.trim()) {
    const safeCat = options.category.trim().replace(/[\\/]/g, '_');
    const dateStamp = formatDateCompact(item.capturedAt);
    targetDir = join(root, 'videoStyle', safeCat, dateStamp, 'midjourney-explore');
  } else if (options.subDir && options.subDir.trim()) {
    const resolvedSub = resolve(root, options.subDir.trim());
    if (!resolvedSub.startsWith(root)) {
      throw new Error('目标子目录不能超出工作区根目录');
    }
    targetDir = resolvedSub;
  } else {
    targetDir = join(root, 'outputs', 'midjourney-refs');
  }

  mkdirSync(targetDir, { recursive: true });

  const dateStamp = formatDateCompact(item.capturedAt);
  const slug = sanitizeSlug(item.title || item.cleanPrompt || item.id);
  const shortId = (item.jobId || item.id).slice(0, 8);
  const baseName = `${dateStamp}_${slug}_${shortId}`;

  let imageOutPath: string | undefined;
  const sourceImg = item.imagePath && existsSync(item.imagePath) ? item.imagePath : item.thumbPath;
  if (sourceImg && existsSync(sourceImg)) {
    const ext = extname(sourceImg) || '.webp';
    imageOutPath = nonOverwritingPath(targetDir, baseName, ext);
    copyFileSync(sourceImg, imageOutPath);
  }

  let metaOutPath: string | undefined;
  if (options.includeMetadata !== false) {
    metaOutPath = nonOverwritingPath(targetDir, baseName, '.mj.json');
    const metaPayload = {
      source: 'midjourney-explore-plugin',
      exportedAt: new Date().toISOString(),
      id: item.id,
      jobId: item.jobId,
      imageIndex: item.imageIndex,
      title: item.title,
      prompt: item.prompt,
      cleanPrompt: item.cleanPrompt,
      params: item.params,
      author: item.author,
      sourceUrl: item.sourceUrl,
      sourceTab: item.sourceTab,
      dimensions: item.width && item.height ? { width: item.width, height: item.height } : undefined,
      aspectCategory: item.aspectCategory,
      palette: item.palette,
      tags: item.tags,
      notes: item.notes,
      imageFile: imageOutPath,
    };
    writeFileSync(metaOutPath, JSON.stringify(metaPayload, null, 2), 'utf8');
  }

  return {
    itemId: item.id,
    imageOutPath,
    metaOutPath,
    targetDir,
  };
}

export function exportMoodboardToDirectory(
  moodboard: Moodboard,
  items: MidjourneyItem[],
  options: {
    workspaceRoot: string;
    category?: string;
    subDir?: string;
  },
): { targetDir: string; manifestPath: string; exportedImages: number; results: ExportResult[] } {
  const root = resolve(options.workspaceRoot);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error(`工作区目录不存在：${root}`);
  }

  const slug = sanitizeSlug(moodboard.name);
  const dateStamp = formatDateCompact(new Date().toISOString());

  let targetDir: string;
  if (options.category && options.category.trim()) {
    const safeCat = options.category.trim().replace(/[\\/]/g, '_');
    targetDir = join(root, 'videoStyle', safeCat, dateStamp, `moodboard_${slug}`);
  } else if (options.subDir && options.subDir.trim()) {
    const resolvedSub = resolve(root, options.subDir.trim());
    if (!resolvedSub.startsWith(root)) throw new Error('目标子目录不能超出工作区根目录');
    targetDir = join(resolvedSub, `moodboard_${slug}`);
  } else {
    targetDir = join(root, 'outputs', 'midjourney-moodboards', `${dateStamp}_${slug}`);
  }

  mkdirSync(targetDir, { recursive: true });

  const results: ExportResult[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const sourceImg = item.imagePath && existsSync(item.imagePath) ? item.imagePath : item.thumbPath;
    let imageOutPath: string | undefined;
    if (sourceImg && existsSync(sourceImg)) {
      const ext = extname(sourceImg) || '.webp';
      const base = `${String(i + 1).padStart(2, '0')}_${sanitizeSlug(item.title || item.id)}`;
      imageOutPath = nonOverwritingPath(targetDir, base, ext);
      copyFileSync(sourceImg, imageOutPath);
    }
    results.push({ itemId: item.id, imageOutPath, targetDir });
  }

  const manifestPath = nonOverwritingPath(targetDir, 'moodboard', '.json');
  writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        source: 'midjourney-explore-moodboard',
        exportedAt: new Date().toISOString(),
        id: moodboard.id,
        name: moodboard.name,
        description: moodboard.description,
        mjCode: moodboard.mjCode,
        mjFlag: moodboard.mjCode ? `--p ${moodboard.mjCode}` : undefined,
        sourceUrl: moodboard.sourceUrl,
        palette: moodboard.palette,
        tags: moodboard.tags,
        items: items.map((it, idx) => ({
          id: it.id,
          title: it.title,
          prompt: it.prompt,
          sref: it.params.sref,
          imageFile: results[idx]?.imageOutPath,
          palette: it.palette.map((s) => s.hex),
        })),
      },
      null,
      2,
    ),
    'utf8',
  );

  return {
    targetDir,
    manifestPath,
    exportedImages: results.filter((r) => Boolean(r.imageOutPath)).length,
    results,
  };
}
