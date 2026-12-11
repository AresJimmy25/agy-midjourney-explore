import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { extname, join, resolve } from 'node:path';
import {
  COLOR_FAMILY_ORDER,
  extractColorFamilies,
  normalizePalette,
} from '../shared/colorUtils.js';
import {
  aggregateMoodboardPalette,
  classifyAspect,
  composeMidjourneyCommand,
  DEFAULT_AVAILABLE_MODELS,
  deriveItemTitle,
  extractJobInfoFromUrl,
  parseMidjourneyPrompt,
} from '../shared/mjParser.js';
import type {
  BridgeCommand,
  BridgeCommandType,
  CaptureItemInput,
  Collection,
  ColorFamily,
  GenerationJob,
  GenerationStatus,
  ImagineDraftParams,
  JobActionKind,
  LibraryFilters,
  LibraryStats,
  MidjourneyItem,
  Moodboard,
  PaletteSwatch,
  WebAccountSnapshot,
  WebExploreFeedItem,
} from '../shared/types.js';

interface LibraryFileSchema {
  version: number;
  revision: number;
  collections: Collection[];
  items: MidjourneyItem[];
  moodboards: Moodboard[];
  generations: GenerationJob[];
  webFeed: WebExploreFeedItem[];
  webFeedTab: string;
  webFeedSyncedAt?: string;
  webAccount: WebAccountSnapshot;
  commands: BridgeCommand[];
}

export interface BridgeConfig {
  host: string;
  port: number;
  token: string;
  workspaceRoot?: string;
}

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

const MIME_TO_EXT: Record<string, string> = {
  'image/webp': '.webp',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/avif': '.avif',
};

const EXT_TO_MIME: Record<string, string> = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
};

function defaultCollections(): Collection[] {
  const now = new Date().toISOString();
  return [
    { id: 'col-lighting', name: '光影构图', color: '#F59E0B', createdAt: now },
    { id: 'col-character', name: '角色设计', color: '#EC4899', createdAt: now },
    { id: 'col-scene', name: '场景氛围', color: '#06B6D4', createdAt: now },
    { id: 'col-sref', name: '风格 SREF', color: '#8B5CF6', createdAt: now },
  ];
}

function parseDataUrl(dataUrl: string): { mime: string; ext: string; buffer: Buffer } | null {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const ext = MIME_TO_EXT[mime] || '.png';
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) return null;
  return { mime, ext, buffer };
}

function atomicWriteJson(filePath: string, data: unknown, mode?: number): void {
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  if (mode !== undefined) {
    try {
      chmodSync(tmpPath, mode);
    } catch {
      // ignore
    }
  }
  renameSync(tmpPath, filePath);
}

export class LibraryStore {
  public readonly dataDir: string;
  public readonly imagesDir: string;
  public readonly thumbsDir: string;
  public readonly libraryPath: string;
  public readonly bridgeConfigPath: string;
  public readonly dataDirHash: string;

  private data: LibraryFileSchema;
  private lastMtimeMs = 0;
  private bridgeConfig: BridgeConfig;

  constructor(dataDir: string) {
    this.dataDir = resolve(dataDir);
    this.imagesDir = join(this.dataDir, 'images');
    this.thumbsDir = join(this.dataDir, 'thumbs');
    this.libraryPath = join(this.dataDir, 'library.json');
    this.bridgeConfigPath = join(this.dataDir, 'bridge.json');
    this.dataDirHash = createHash('sha256').update(this.dataDir).digest('hex').slice(0, 16);

    mkdirSync(this.dataDir, { recursive: true });
    mkdirSync(this.imagesDir, { recursive: true });
    mkdirSync(this.thumbsDir, { recursive: true });

    this.bridgeConfig = this.loadOrInitBridgeConfig();
    this.data = this.loadOrInitLibrary();
  }

  private loadOrInitBridgeConfig(): BridgeConfig {
    const envPort = Number(process.env.MJ_EXPLORE_BRIDGE_PORT || 0);
    if (existsSync(this.bridgeConfigPath)) {
      try {
        const parsed = JSON.parse(readFileSync(this.bridgeConfigPath, 'utf8')) as Partial<BridgeConfig>;
        if (parsed && typeof parsed.token === 'string' && parsed.token.length >= 16) {
          return {
            host: '127.0.0.1',
            port: envPort > 1024 && envPort < 65535 ? envPort : Number(parsed.port) || 47821,
            token: parsed.token,
            workspaceRoot: typeof parsed.workspaceRoot === 'string' ? parsed.workspaceRoot : undefined,
          };
        }
      } catch {
        // regenerate
      }
    }
    const cfg: BridgeConfig = {
      host: '127.0.0.1',
      port: envPort > 1024 && envPort < 65535 ? envPort : 47821,
      token: randomBytes(16).toString('hex'),
    };
    atomicWriteJson(this.bridgeConfigPath, cfg, 0o600);
    return cfg;
  }

  public getBridgeConfig(): BridgeConfig {
    if (existsSync(this.bridgeConfigPath)) {
      try {
        const parsed = JSON.parse(readFileSync(this.bridgeConfigPath, 'utf8')) as Partial<BridgeConfig>;
        if (parsed && typeof parsed.token === 'string' && parsed.token.length >= 16) {
          this.bridgeConfig = {
            host: '127.0.0.1',
            port: this.bridgeConfig.port,
            token: parsed.token,
            workspaceRoot: typeof parsed.workspaceRoot === 'string' ? parsed.workspaceRoot : this.bridgeConfig.workspaceRoot,
          };
        }
      } catch {
        // keep cached
      }
    }
    return { ...this.bridgeConfig };
  }

  public rotateBridgeToken(): BridgeConfig {
    this.bridgeConfig = {
      ...this.getBridgeConfig(),
      token: randomBytes(16).toString('hex'),
    };
    atomicWriteJson(this.bridgeConfigPath, this.bridgeConfig, 0o600);
    return { ...this.bridgeConfig };
  }

  public setSavedWorkspaceRoot(workspaceRoot: string | undefined): void {
    this.bridgeConfig = {
      ...this.getBridgeConfig(),
      workspaceRoot: workspaceRoot ? resolve(workspaceRoot) : undefined,
    };
    atomicWriteJson(this.bridgeConfigPath, this.bridgeConfig, 0o600);
  }

  private defaultWebAccount(): WebAccountSnapshot {
    return {
      availableModels: [...DEFAULT_AVAILABLE_MODELS],
      defaultVersion: '9',
    };
  }

  private normalizeSchema(parsed: Partial<LibraryFileSchema>): LibraryFileSchema {
    return {
      version: 3,
      revision: typeof parsed.revision === 'number' ? parsed.revision : 1,
      collections: Array.isArray(parsed.collections) ? parsed.collections : defaultCollections(),
      items: Array.isArray(parsed.items) ? parsed.items : [],
      moodboards: Array.isArray(parsed.moodboards) ? parsed.moodboards : [],
      generations: Array.isArray(parsed.generations) ? parsed.generations : [],
      webFeed: Array.isArray(parsed.webFeed) ? parsed.webFeed : [],
      webFeedTab: typeof parsed.webFeedTab === 'string' ? parsed.webFeedTab : 'top',
      webFeedSyncedAt: typeof parsed.webFeedSyncedAt === 'string' ? parsed.webFeedSyncedAt : undefined,
      webAccount: parsed.webAccount && Array.isArray(parsed.webAccount.availableModels)
        ? parsed.webAccount
        : this.defaultWebAccount(),
      commands: Array.isArray(parsed.commands) ? parsed.commands : [],
    };
  }

  private loadOrInitLibrary(): LibraryFileSchema {
    if (existsSync(this.libraryPath)) {
      try {
        const st = statSync(this.libraryPath);
        const parsed = JSON.parse(readFileSync(this.libraryPath, 'utf8')) as Partial<LibraryFileSchema>;
        this.lastMtimeMs = st.mtimeMs;
        return this.normalizeSchema(parsed);
      } catch {
        // fall through
      }
    }
    const fresh: LibraryFileSchema = {
      version: 3,
      revision: 1,
      collections: defaultCollections(),
      items: [],
      moodboards: [],
      generations: [],
      webFeed: [],
      webFeedTab: 'top',
      webAccount: this.defaultWebAccount(),
      commands: [],
    };
    this.saveLibrary(fresh);
    return fresh;
  }

  public syncFromDiskIfChanged(): void {
    if (!existsSync(this.libraryPath)) return;
    try {
      const st = statSync(this.libraryPath);
      if (st.mtimeMs !== this.lastMtimeMs) {
        const parsed = JSON.parse(readFileSync(this.libraryPath, 'utf8')) as Partial<LibraryFileSchema>;
        this.lastMtimeMs = st.mtimeMs;
        this.data = this.normalizeSchema(parsed);
      }
    } catch {
      // keep cached
    }
  }

  private saveLibrary(next?: LibraryFileSchema): void {
    if (next) this.data = next;
    this.data.revision = (this.data.revision || 0) + 1;
    atomicWriteJson(this.libraryPath, this.data);
    try {
      this.lastMtimeMs = statSync(this.libraryPath).mtimeMs;
    } catch {
      // ignore
    }
  }

  public getRevision(): number {
    this.syncFromDiskIfChanged();
    return this.data.revision;
  }

  public getCollections(): Collection[] {
    this.syncFromDiskIfChanged();
    return [...this.data.collections];
  }

  public getAllItems(): MidjourneyItem[] {
    this.syncFromDiskIfChanged();
    return [...this.data.items];
  }

  public getItemById(idOrJobId: string): MidjourneyItem | undefined {
    this.syncFromDiskIfChanged();
    return this.data.items.find((it) => it.id === idOrJobId || it.jobId === idOrJobId);
  }

  public getMoodboards(): Moodboard[] {
    this.syncFromDiskIfChanged();
    return [...this.data.moodboards];
  }

  public getMoodboardById(idOrCode: string): Moodboard | undefined {
    this.syncFromDiskIfChanged();
    const needle = idOrCode.trim().toLowerCase();
    return this.data.moodboards.find(
      (m) =>
        m.id === idOrCode ||
        (m.mjCode && m.mjCode.toLowerCase() === needle) ||
        m.name.toLowerCase() === needle,
    );
  }

  public getGenerations(): GenerationJob[] {
    this.syncFromDiskIfChanged();
    return [...this.data.generations];
  }

  public getGenerationById(id: string): GenerationJob | undefined {
    this.syncFromDiskIfChanged();
    return this.data.generations.find((g) => g.id === id);
  }

  public getPendingGenerations(): GenerationJob[] {
    this.syncFromDiskIfChanged();
    return this.data.generations.filter((g) => g.status === 'queued');
  }

  public getWebFeed(): { items: WebExploreFeedItem[]; tab: string; syncedAt?: string } {
    this.syncFromDiskIfChanged();
    // Cross-link any feed item that already exists in permanent saved library
    const mapped = this.data.webFeed.map((f) => {
      const existing = this.data.items.find(
        (it) => it.jobId === f.jobId && (it.imageIndex === undefined || it.imageIndex === f.imageIndex),
      );
      return existing ? { ...f, savedItemId: existing.id } : { ...f, savedItemId: undefined };
    });
    return {
      items: mapped,
      tab: this.data.webFeedTab,
      syncedAt: this.data.webFeedSyncedAt,
    };
  }

  public getWebAccount(): WebAccountSnapshot {
    this.syncFromDiskIfChanged();
    return { ...this.data.webAccount };
  }

  public updateWebAccount(patch: Partial<WebAccountSnapshot>): WebAccountSnapshot {
    this.syncFromDiskIfChanged();
    const cur = this.data.webAccount || this.defaultWebAccount();
    this.data.webAccount = {
      username: patch.username || cur.username,
      plan: patch.plan || cur.plan,
      fastTimeRemaining: patch.fastTimeRemaining || cur.fastTimeRemaining,
      availableModels:
        Array.isArray(patch.availableModels) && patch.availableModels.length > 0
          ? Array.from(new Set([...patch.availableModels.map(String), ...DEFAULT_AVAILABLE_MODELS]))
          : Array.from(new Set([...cur.availableModels, ...DEFAULT_AVAILABLE_MODELS])),
      defaultVersion: patch.defaultVersion || cur.defaultVersion || '9',
      syncedAt: new Date().toISOString(),
    };
    this.saveLibrary();
    return { ...this.data.webAccount };
  }

  public setWebExploreFeed(
    tab: string,
    rawItems: Array<{
      jobId?: string;
      imageIndex?: number;
      prompt?: string;
      author?: string;
      sourceUrl?: string;
      imageUrl?: string;
      thumbDataUrl?: string;
      width?: number;
      height?: number;
    }>,
  ): { count: number; tab: string } {
    this.syncFromDiskIfChanged();
    const cleanTab = (tab || 'top').trim() || 'top';
    const nextFeed: WebExploreFeedItem[] = [];
    const seen = new Set<string>();

    for (const r of (rawItems || []).slice(0, 48)) {
      const fromUrl = extractJobInfoFromUrl(r.imageUrl || r.sourceUrl);
      const jobId = (r.jobId || fromUrl.jobId || '').trim().toLowerCase();
      if (!jobId) continue;
      const imageIndex = typeof r.imageIndex === 'number' ? r.imageIndex : fromUrl.imageIndex ?? 0;
      const key = `${jobId}:${imageIndex}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const prompt = (r.prompt || '').trim();
      const { cleanPrompt, params } = parseMidjourneyPrompt(prompt);
      const imageUrl = r.imageUrl || `https://cdn.midjourney.com/${jobId}/0_${imageIndex}.webp`;
      const sourceUrl = r.sourceUrl || `https://alpha.midjourney.com/jobs/${jobId}?index=${imageIndex}`;

      nextFeed.push({
        jobId,
        imageIndex,
        title: deriveItemTitle(cleanPrompt, `MJ ${jobId.slice(0, 8)}`),
        prompt,
        cleanPrompt,
        params,
        author: r.author?.trim() || undefined,
        sourceUrl,
        imageUrl,
        thumbDataUrl:
          typeof r.thumbDataUrl === 'string' && r.thumbDataUrl.startsWith('data:image/') && r.thumbDataUrl.length < 180_000
            ? r.thumbDataUrl
            : undefined,
        width: r.width,
        height: r.height,
        tab: cleanTab,
      });
    }

    this.data.webFeed = nextFeed;
    this.data.webFeedTab = cleanTab;
    this.data.webFeedSyncedAt = new Date().toISOString();
    this.saveLibrary();
    return { count: nextFeed.length, tab: cleanTab };
  }

  public saveWebFeedItemToLibrary(
    jobId: string,
    imageIndex = 0,
    options?: { collectionId?: string; moodboardId?: string },
  ): MidjourneyItem | null {
    this.syncFromDiskIfChanged();
    const feedItem = this.data.webFeed.find((f) => f.jobId === jobId.toLowerCase() && f.imageIndex === imageIndex);
    if (!feedItem) return null;
    const { item } = this.captureItem({
      jobId: feedItem.jobId,
      imageIndex: feedItem.imageIndex,
      title: feedItem.title,
      prompt: feedItem.prompt,
      author: feedItem.author,
      sourceUrl: feedItem.sourceUrl,
      sourceTab: feedItem.tab,
      imageUrl: feedItem.imageUrl,
      imageDataUrl: feedItem.thumbDataUrl,
      thumbDataUrl: feedItem.thumbDataUrl,
      width: feedItem.width,
      height: feedItem.height,
      collectionId: options?.collectionId,
      moodboardId: options?.moodboardId,
    });
    return item;
  }

  public syncWebCreations(rawJobs: Array<{
    jobId: string;
    prompt?: string;
    author?: string;
    items: CaptureItemInput[];
  }>): { syncedJobs: number; syncedImages: number } {
    this.syncFromDiskIfChanged();
    let syncedJobs = 0;
    let syncedImages = 0;

    for (const rj of (rawJobs || []).slice(0, 20)) {
      const mjJobId = (rj.jobId || '').trim().toLowerCase();
      if (!mjJobId) continue;

      const savedIds: string[] = [];
      for (const img of (rj.items || []).slice(0, 4)) {
        const { item } = this.captureItem(
          {
            ...img,
            jobId: mjJobId,
            prompt: img.prompt || rj.prompt,
            author: img.author || rj.author,
            sourceTab: 'create',
            tags: Array.from(new Set([...(img.tags || []), '网页生图'])),
          },
          true,
        );
        savedIds.push(item.id);
        syncedImages++;
      }

      const existingGen = this.data.generations.find((g) => g.mjJobId === mjJobId);
      const now = new Date().toISOString();
      if (existingGen) {
        for (const id of savedIds) {
          if (!existingGen.resultItemIds.includes(id)) existingGen.resultItemIds.push(id);
        }
        existingGen.status = 'completed';
        existingGen.progress = 100;
        existingGen.statusMessage = `已同步网页端 ${existingGen.resultItemIds.length} 张成图`;
        existingGen.updatedAt = now;
      } else {
        const parsed = parseMidjourneyPrompt(rj.prompt || '');
        const draft: ImagineDraftParams = {
          prompt: parsed.cleanPrompt || rj.prompt || '',
          ar: parsed.params.ar || '1:1',
          version: parsed.params.niji ? `niji${parsed.params.niji}` : parsed.params.version || '9',
          raw: Boolean(parsed.params.raw),
          thinking: Boolean(parsed.params.thinking),
          personalizeGlobal: parsed.params.profile.includes('default'),
          stealth: false,
          stylize: Number(parsed.params.stylize) || 100,
          weird: Number(parsed.params.weird) || 0,
          chaos: Number(parsed.params.chaos) || 0,
          draft: Boolean(parsed.params.draft),
          tile: Boolean(parsed.params.tile),
          moodboardIds: [],
          personalizeCodes: parsed.params.profile.filter((p) => p !== 'default'),
          refs: parsed.params.sref.map((s, idx) => ({ id: `s-${idx}`, kind: 'sref', value: s })),
        };
        this.data.generations.unshift({
          id: `gen-${randomBytes(5).toString('hex')}`,
          prompt: draft.prompt,
          composedCommand: rj.prompt || draft.prompt,
          draft,
          moodboardNames: [],
          status: 'completed',
          statusMessage: `从 Midjourney 网页端同步（${savedIds.length} 张成图）`,
          progress: 100,
          mjJobId,
          resultItemIds: savedIds,
          createdAt: now,
          updatedAt: now,
        });
      }
      syncedJobs++;
    }

    if (this.data.generations.length > 120) {
      this.data.generations = this.data.generations.slice(0, 120);
    }
    this.saveLibrary();
    return { syncedJobs, syncedImages };
  }

  /* ==================== Bidirectional Bridge Commands ==================== */

  public enqueueCommand(type: BridgeCommandType, payload: Record<string, unknown> = {}): BridgeCommand {
    this.syncFromDiskIfChanged();
    const now = new Date().toISOString();
    const cmd: BridgeCommand = {
      id: `cmd-${randomBytes(5).toString('hex')}`,
      type,
      payload,
      status: 'pending',
      message: '已下发指令，等待 Chrome 扩展执行…',
      createdAt: now,
      updatedAt: now,
    };
    this.data.commands.unshift(cmd);
    if (this.data.commands.length > 40) this.data.commands = this.data.commands.slice(0, 40);
    this.saveLibrary();
    return { ...cmd };
  }

  public getPendingCommands(): BridgeCommand[] {
    this.syncFromDiskIfChanged();
    // Expire stale pending commands older than 5 minutes
    const cutoff = Date.now() - 5 * 60 * 1000;
    return this.data.commands.filter(
      (c) => c.status === 'pending' && new Date(c.createdAt).getTime() >= cutoff,
    );
  }

  public getRecentCommands(limit = 10): BridgeCommand[] {
    this.syncFromDiskIfChanged();
    return this.data.commands.slice(0, limit).map((c) => ({ ...c }));
  }

  public updateCommand(
    id: string,
    patch: { status?: BridgeCommand['status']; message?: string },
  ): BridgeCommand | null {
    this.syncFromDiskIfChanged();
    const cmd = this.data.commands.find((c) => c.id === id);
    if (!cmd) return null;
    if (patch.status) cmd.status = patch.status;
    if (patch.message !== undefined) cmd.message = patch.message;
    cmd.updatedAt = new Date().toISOString();
    this.saveLibrary();
    return { ...cmd };
  }

  public buildLocalUploadsForJob(job: GenerationJob): Array<{ kind: string; fileName: string; dataUrl: string }> {
    const uploads: Array<{ kind: string; fileName: string; dataUrl: string }> = [];
    for (const ref of job.draft.refs || []) {
      if (!ref.isLocalUpload || !ref.itemId) continue;
      const img = this.readImageDataUrl(ref.itemId, 'full');
      if (!img) continue;
      const ext = MIME_TO_EXT[img.mimeType] || '.png';
      uploads.push({
        kind: ref.kind,
        fileName: `${ref.kind}_${ref.itemId.slice(0, 8)}${ext}`,
        dataUrl: img.dataUrl,
      });
    }
    return uploads;
  }

  public enqueueJobAction(input: {
    jobId: string;
    imageIndex?: number;
    action: JobActionKind;
    sourceItemId?: string;
  }): { command: BridgeCommand; generation: GenerationJob } {
    this.syncFromDiskIfChanged();
    const cleanJobId = input.jobId.trim().toLowerCase();
    const idx = typeof input.imageIndex === 'number' ? input.imageIndex : 0;
    const sourceItem = input.sourceItemId ? this.getItemById(input.sourceItemId) : this.getItemById(cleanJobId);

    const actionLabels: Record<JobActionKind, string> = {
      upscale_4k: '4K Upscale 超清放大',
      upscale_subtle: 'Upscale Subtle 精细放大',
      upscale_creative: 'Upscale Creative 创意放大',
      vary_subtle: 'Vary Subtle 微调变化',
      vary_strong: 'Vary Strong 强力变化',
      rerun: 'Rerun 重新抽卡',
      zoom_1_5: 'Zoom 1.5x 扩图',
      zoom_2: 'Zoom 2x 扩图',
      pan_left: 'Pan Left 向左延展',
      pan_right: 'Pan Right 向右延展',
      pan_up: 'Pan Up 向上延展',
      pan_down: 'Pan Down 向下延展',
      animate_low: 'Animate 视频生成 (Low)',
      animate_high: 'Animate 视频生成 (High)',
    };

    const now = new Date().toISOString();
    const gen: GenerationJob = {
      id: `gen-${randomBytes(5).toString('hex')}`,
      prompt: sourceItem?.cleanPrompt || `[${actionLabels[input.action]}]`,
      composedCommand: `[${actionLabels[input.action]}] job:${cleanJobId}#${idx} ${sourceItem?.prompt || ''}`.trim(),
      draft: {
        prompt: sourceItem?.cleanPrompt || '',
        ar: sourceItem?.params.ar || '16:9',
        version: sourceItem?.params.niji ? `niji${sourceItem.params.niji}` : sourceItem?.params.version || '9',
        raw: Boolean(sourceItem?.params.raw),
        thinking: Boolean(sourceItem?.params.thinking),
        personalizeGlobal: false,
        stealth: false,
        stylize: 100,
        weird: 0,
        chaos: 0,
        draft: false,
        tile: false,
        moodboardIds: [],
        personalizeCodes: [],
        refs: [],
      },
      moodboardNames: [],
      status: 'dispatched',
      statusMessage: `已发往 Chrome 执行网页端 ${actionLabels[input.action]}…`,
      progress: 5,
      mjJobId: cleanJobId,
      resultItemIds: [],
      createdAt: now,
      updatedAt: now,
    };

    this.data.generations.unshift(gen);
    const cmd = this.enqueueCommand('RUN_JOB_ACTION', {
      genId: gen.id,
      jobId: cleanJobId,
      imageIndex: idx,
      action: input.action,
      actionLabel: actionLabels[input.action],
      sourcePrompt: sourceItem?.prompt || '',
    });
    return { command: cmd, generation: { ...gen } };
  }

  public getAllTags(): string[] {
    this.syncFromDiskIfChanged();
    const counts = new Map<string, number>();
    for (const item of this.data.items) {
      for (const tag of item.tags) {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag]) => tag);
  }

  public getStats(): LibraryStats {
    this.syncFromDiskIfChanged();
    const byColorFamily = {} as Record<ColorFamily, number>;
    for (const fam of COLOR_FAMILY_ORDER) byColorFamily[fam] = 0;

    let starred = 0;
    let withSref = 0;
    for (const it of this.data.items) {
      if (it.starred) starred++;
      if (it.params.sref.length > 0) withSref++;
      for (const fam of it.colorFamilies) {
        if (fam in byColorFamily) byColorFamily[fam]++;
      }
    }
    return {
      total: this.data.items.length,
      starred,
      withSref,
      collections: this.data.collections.length,
      moodboards: this.data.moodboards.length,
      generations: this.data.generations.length,
      byColorFamily,
    };
  }

  public queryItems(filters: LibraryFilters = {}): MidjourneyItem[] {
    this.syncFromDiskIfChanged();
    let list = [...this.data.items];

    if (filters.collectionId) {
      if (filters.collectionId === '__uncategorized__') {
        list = list.filter((it) => !it.collectionId);
      } else {
        list = list.filter((it) => it.collectionId === filters.collectionId);
      }
    }
    if (filters.starredOnly) list = list.filter((it) => it.starred);
    if (filters.tag) {
      const targetTag = filters.tag.trim().toLowerCase();
      list = list.filter((it) => it.tags.some((t) => t.toLowerCase() === targetTag));
    }
    if (filters.colorFamily) {
      list = list.filter((it) => it.colorFamilies.includes(filters.colorFamily as ColorFamily));
    }
    if (filters.aspectCategory) {
      list = list.filter((it) => it.aspectCategory === filters.aspectCategory);
    }
    if (filters.hasSref) {
      list = list.filter((it) => it.params.sref.length > 0);
    }
    if (filters.sref) {
      const needle = filters.sref.trim().toLowerCase();
      list = list.filter((it) => it.params.sref.some((s) => s.toLowerCase().includes(needle)));
    }
    if (filters.query && filters.query.trim()) {
      const tokens = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
      list = list.filter((it) => {
        const haystack = [
          it.title,
          it.prompt,
          it.cleanPrompt,
          it.author || '',
          it.notes,
          it.jobId || '',
          it.tags.join(' '),
          it.params.sref.join(' '),
          it.params.profile.join(' '),
          it.params.ar || '',
          it.params.version || '',
        ]
          .join(' ')
          .toLowerCase();
        return tokens.every((tok) => haystack.includes(tok));
      });
    }

    const sortBy = filters.sortBy || 'newest';
    if (sortBy === 'oldest') list.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
    else if (sortBy === 'title') list.sort((a, b) => a.title.localeCompare(b.title));
    else list.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));

    return list;
  }

  private recomputeMoodboardPalette(mb: Moodboard): void {
    const palettes: PaletteSwatch[][] = [];
    const validIds: string[] = [];
    for (const id of mb.itemIds) {
      const item = this.data.items.find((x) => x.id === id);
      if (!item) continue;
      validIds.push(id);
      if (item.palette.length > 0) palettes.push(item.palette);
    }
    mb.itemIds = validIds;
    mb.palette = aggregateMoodboardPalette(palettes, 6);
  }

  public captureItem(input: CaptureItemInput, deferSave = false): { item: MidjourneyItem; created: boolean } {
    this.syncFromDiskIfChanged();

    const fromImage = extractJobInfoFromUrl(input.imageUrl);
    const fromSource = extractJobInfoFromUrl(input.sourceUrl);
    const jobId = (input.jobId || fromSource.jobId || fromImage.jobId || '').trim().toLowerCase() || undefined;
    const imageIndex =
      typeof input.imageIndex === 'number'
        ? input.imageIndex
        : fromSource.imageIndex ?? fromImage.imageIndex;

    const rawPrompt = (input.prompt || '').trim();
    const { cleanPrompt, params } = parseMidjourneyPrompt(rawPrompt);
    const normalizedPalette = normalizePalette(input.palette);
    const cleanTags = Array.from(
      new Set((input.tags || []).map((t) => t.trim()).filter(Boolean).slice(0, 24)),
    );

    const existing = this.data.items.find((it) => {
      if (jobId && it.jobId === jobId) {
        if (imageIndex === undefined || it.imageIndex === undefined) return true;
        return it.imageIndex === imageIndex;
      }
      if (input.imageUrl && it.imageUrl && it.imageUrl === input.imageUrl) {
        return true;
      }
      return false;
    });

    const now = new Date().toISOString();
    const id = existing ? existing.id : randomUUID();

    let imagePath = existing?.imagePath;
    let thumbPath = existing?.thumbPath;
    let mimeType = existing?.mimeType;

    if (input.imageDataUrl) {
      const parsed = parseDataUrl(input.imageDataUrl);
      if (parsed) {
        const dest = join(this.imagesDir, `${id}${parsed.ext}`);
        writeFileSync(dest, parsed.buffer);
        imagePath = dest;
        mimeType = parsed.mime;
      }
    }

    if (input.thumbDataUrl) {
      const parsed = parseDataUrl(input.thumbDataUrl);
      if (parsed) {
        const dest = join(this.thumbsDir, `${id}${parsed.ext}`);
        writeFileSync(dest, parsed.buffer);
        thumbPath = dest;
      }
    }

    const width = input.width || existing?.width;
    const height = input.height || existing?.height;
    const finalPrompt = rawPrompt || existing?.prompt || '';
    const finalParsed = rawPrompt
      ? { cleanPrompt, params }
      : { cleanPrompt: existing?.cleanPrompt || '', params: existing?.params || params };
    const { aspectRatio, aspectCategory } = classifyAspect(width, height, finalParsed.params.ar);
    const finalPalette = normalizedPalette.length > 0 ? normalizedPalette : existing?.palette || [];
    const finalSourceUrl =
      input.sourceUrl ||
      existing?.sourceUrl ||
      (jobId
        ? `https://alpha.midjourney.com/jobs/${jobId}${imageIndex !== undefined ? `?index=${imageIndex}` : ''}`
        : undefined);

    let savedItem: MidjourneyItem;
    let created = false;

    if (existing) {
      existing.jobId = jobId || existing.jobId;
      existing.imageIndex = imageIndex ?? existing.imageIndex;
      existing.prompt = finalPrompt;
      existing.cleanPrompt = finalParsed.cleanPrompt;
      existing.params = finalParsed.params;
      existing.title = input.title?.trim() || deriveItemTitle(finalParsed.cleanPrompt, existing.title);
      existing.author = input.author?.trim() || existing.author;
      existing.sourceUrl = finalSourceUrl;
      existing.sourceTab = input.sourceTab || existing.sourceTab;
      existing.imageUrl = input.imageUrl || existing.imageUrl;
      existing.imagePath = imagePath;
      existing.thumbPath = thumbPath || imagePath;
      existing.mimeType = mimeType;
      existing.width = width;
      existing.height = height;
      existing.aspectRatio = aspectRatio ?? existing.aspectRatio;
      existing.aspectCategory = aspectCategory ?? existing.aspectCategory;
      existing.palette = finalPalette;
      existing.colorFamilies = extractColorFamilies(finalPalette);
      if (input.collectionId !== undefined) existing.collectionId = input.collectionId || undefined;
      if (cleanTags.length > 0) existing.tags = Array.from(new Set([...existing.tags, ...cleanTags]));
      if (input.notes !== undefined) existing.notes = input.notes;
      if (input.starred !== undefined) existing.starred = input.starred;
      existing.updatedAt = now;
      savedItem = existing;
    } else {
      created = true;
      savedItem = {
        id,
        jobId,
        imageIndex,
        title: input.title?.trim() || deriveItemTitle(finalParsed.cleanPrompt, jobId ? `MJ ${jobId.slice(0, 8)}` : undefined),
        prompt: finalPrompt,
        cleanPrompt: finalParsed.cleanPrompt,
        params: finalParsed.params,
        author: input.author?.trim() || undefined,
        sourceUrl: finalSourceUrl,
        sourceTab: input.sourceTab || 'top',
        imageUrl: input.imageUrl,
        imagePath,
        thumbPath: thumbPath || imagePath,
        mimeType,
        width,
        height,
        aspectRatio,
        aspectCategory,
        palette: finalPalette,
        colorFamilies: extractColorFamilies(finalPalette),
        collectionId: input.collectionId || undefined,
        tags: cleanTags,
        notes: input.notes || '',
        starred: Boolean(input.starred),
        capturedAt: now,
        updatedAt: now,
      };
      this.data.items.unshift(savedItem);
    }

    if (input.moodboardId) {
      const mb = this.data.moodboards.find((m) => m.id === input.moodboardId);
      if (mb) {
        if (!mb.itemIds.includes(savedItem.id)) mb.itemIds.unshift(savedItem.id);
        this.recomputeMoodboardPalette(mb);
        mb.updatedAt = now;
      }
    }

    if (!deferSave) this.saveLibrary();
    return { item: { ...savedItem }, created };
  }

  public updateItem(
    id: string,
    patch: {
      title?: string;
      prompt?: string;
      collectionId?: string | null;
      moodboardId?: string | null;
      tags?: string[];
      notes?: string;
      starred?: boolean;
      palette?: PaletteSwatch[];
      width?: number;
      height?: number;
    },
  ): MidjourneyItem | null {
    this.syncFromDiskIfChanged();
    const item = this.data.items.find((it) => it.id === id);
    if (!item) return null;

    if (typeof patch.prompt === 'string') {
      item.prompt = patch.prompt.trim();
      const parsed = parseMidjourneyPrompt(item.prompt);
      item.cleanPrompt = parsed.cleanPrompt;
      item.params = parsed.params;
      if (patch.title === undefined) item.title = deriveItemTitle(parsed.cleanPrompt, item.title);
    }
    if (typeof patch.title === 'string' && patch.title.trim()) item.title = patch.title.trim();
    if (patch.collectionId !== undefined) item.collectionId = patch.collectionId ? patch.collectionId : undefined;
    if (Array.isArray(patch.tags)) {
      item.tags = Array.from(new Set(patch.tags.map((t) => t.trim()).filter(Boolean).slice(0, 24)));
    }
    if (typeof patch.notes === 'string') item.notes = patch.notes;
    if (typeof patch.starred === 'boolean') item.starred = patch.starred;

    let paletteChanged = false;
    if (Array.isArray(patch.palette)) {
      item.palette = normalizePalette(patch.palette);
      item.colorFamilies = extractColorFamilies(item.palette);
      paletteChanged = true;
    }
    if (typeof patch.width === 'number' && patch.width > 0) item.width = patch.width;
    if (typeof patch.height === 'number' && patch.height > 0) item.height = patch.height;

    const aspect = classifyAspect(item.width, item.height, item.params.ar);
    if (aspect.aspectRatio) item.aspectRatio = aspect.aspectRatio;
    if (aspect.aspectCategory) item.aspectCategory = aspect.aspectCategory;

    if (typeof patch.moodboardId === 'string' && patch.moodboardId) {
      const mb = this.data.moodboards.find((m) => m.id === patch.moodboardId);
      if (mb) {
        if (!mb.itemIds.includes(item.id)) mb.itemIds.unshift(item.id);
        this.recomputeMoodboardPalette(mb);
        mb.updatedAt = new Date().toISOString();
      }
    }

    if (paletteChanged) {
      for (const mb of this.data.moodboards) {
        if (mb.itemIds.includes(item.id)) this.recomputeMoodboardPalette(mb);
      }
    }

    item.updatedAt = new Date().toISOString();
    this.saveLibrary();
    return { ...item };
  }

  public deleteItems(ids: string[]): { deleted: number } {
    this.syncFromDiskIfChanged();
    const idSet = new Set(ids);
    const removed = this.data.items.filter((it) => idSet.has(it.id));
    if (removed.length === 0) return { deleted: 0 };

    for (const it of removed) {
      this.safeRemoveLocalFile(it.imagePath);
      if (it.thumbPath && it.thumbPath !== it.imagePath) this.safeRemoveLocalFile(it.thumbPath);
    }
    this.data.items = this.data.items.filter((it) => !idSet.has(it.id));

    for (const mb of this.data.moodboards) {
      const prevLen = mb.itemIds.length;
      mb.itemIds = mb.itemIds.filter((x) => !idSet.has(x));
      if (mb.itemIds.length !== prevLen) this.recomputeMoodboardPalette(mb);
    }

    this.saveLibrary();
    return { deleted: removed.length };
  }

  private safeRemoveLocalFile(filePath?: string): void {
    if (!filePath) return;
    const resolved = resolve(filePath);
    if (!resolved.startsWith(this.dataDir)) return;
    try {
      if (existsSync(resolved)) unlinkSync(resolved);
    } catch {
      // ignore
    }
  }

  /* ==================== Collections ==================== */

  public createCollection(name: string, color?: string): Collection {
    this.syncFromDiskIfChanged();
    const trimmed = name.trim();
    if (!trimmed) throw new Error('分组名称不能为空');
    const existing = this.data.collections.find((c) => c.name.toLowerCase() === trimmed.toLowerCase());
    if (existing) return existing;

    const col: Collection = {
      id: `col-${randomBytes(4).toString('hex')}`,
      name: trimmed,
      color: color || '#6366F1',
      createdAt: new Date().toISOString(),
    };
    this.data.collections.push(col);
    this.saveLibrary();
    return col;
  }

  public renameCollection(id: string, name: string, color?: string): Collection | null {
    this.syncFromDiskIfChanged();
    const col = this.data.collections.find((c) => c.id === id);
    if (!col) return null;
    if (name.trim()) col.name = name.trim();
    if (color) col.color = color;
    this.saveLibrary();
    return { ...col };
  }

  public deleteCollection(id: string): boolean {
    this.syncFromDiskIfChanged();
    const before = this.data.collections.length;
    this.data.collections = this.data.collections.filter((c) => c.id !== id);
    if (this.data.collections.length === before) return false;
    for (const it of this.data.items) {
      if (it.collectionId === id) it.collectionId = undefined;
    }
    this.saveLibrary();
    return true;
  }

  /* ==================== Moodboards ==================== */

  public createMoodboard(input: {
    name: string;
    description?: string;
    mjCode?: string;
    sourceUrl?: string;
    source?: 'local' | 'web_synced';
    itemIds?: string[];
    tags?: string[];
  }): Moodboard {
    this.syncFromDiskIfChanged();
    const name = input.name.trim();
    if (!name) throw new Error('Moodboard 名称不能为空');

    const now = new Date().toISOString();
    const cleanCode = input.mjCode?.trim().replace(/^--p\s+/i, '') || undefined;
    const uniqueItemIds = Array.from(new Set(input.itemIds || []));

    const mb: Moodboard = {
      id: `mb-${randomBytes(4).toString('hex')}`,
      name,
      description: (input.description || '').trim(),
      mjCode: cleanCode,
      sourceUrl: input.sourceUrl?.trim() || undefined,
      source: input.source || 'local',
      itemIds: uniqueItemIds,
      palette: [],
      tags: Array.from(new Set((input.tags || []).map((t) => t.trim()).filter(Boolean))),
      createdAt: now,
      updatedAt: now,
    };
    this.recomputeMoodboardPalette(mb);
    this.data.moodboards.unshift(mb);
    this.saveLibrary();
    return { ...mb };
  }

  public updateMoodboard(
    id: string,
    patch: {
      name?: string;
      description?: string;
      mjCode?: string | null;
      sourceUrl?: string | null;
      itemIds?: string[];
      tags?: string[];
    },
  ): Moodboard | null {
    this.syncFromDiskIfChanged();
    const mb = this.data.moodboards.find((m) => m.id === id);
    if (!mb) return null;

    if (typeof patch.name === 'string' && patch.name.trim()) mb.name = patch.name.trim();
    if (typeof patch.description === 'string') mb.description = patch.description.trim();
    if (patch.mjCode !== undefined) {
      mb.mjCode = patch.mjCode ? patch.mjCode.trim().replace(/^--p\s+/i, '') : undefined;
    }
    if (patch.sourceUrl !== undefined) {
      mb.sourceUrl = patch.sourceUrl ? patch.sourceUrl.trim() : undefined;
    }
    if (Array.isArray(patch.itemIds)) {
      mb.itemIds = Array.from(new Set(patch.itemIds));
      this.recomputeMoodboardPalette(mb);
    }
    if (Array.isArray(patch.tags)) {
      mb.tags = Array.from(new Set(patch.tags.map((t) => t.trim()).filter(Boolean)));
    }
    mb.updatedAt = new Date().toISOString();
    this.saveLibrary();
    return { ...mb };
  }

  public addItemsToMoodboard(moodboardId: string, itemIds: string[]): Moodboard | null {
    this.syncFromDiskIfChanged();
    const mb = this.data.moodboards.find((m) => m.id === moodboardId);
    if (!mb) return null;
    for (const id of itemIds) {
      if (!mb.itemIds.includes(id) && this.data.items.some((x) => x.id === id)) {
        mb.itemIds.unshift(id);
      }
    }
    this.recomputeMoodboardPalette(mb);
    mb.updatedAt = new Date().toISOString();
    this.saveLibrary();
    return { ...mb };
  }

  public removeItemFromMoodboard(moodboardId: string, itemId: string): Moodboard | null {
    this.syncFromDiskIfChanged();
    const mb = this.data.moodboards.find((m) => m.id === moodboardId);
    if (!mb) return null;
    mb.itemIds = mb.itemIds.filter((x) => x !== itemId);
    this.recomputeMoodboardPalette(mb);
    mb.updatedAt = new Date().toISOString();
    this.saveLibrary();
    return { ...mb };
  }

  public deleteMoodboard(id: string): boolean {
    this.syncFromDiskIfChanged();
    const before = this.data.moodboards.length;
    this.data.moodboards = this.data.moodboards.filter((m) => m.id !== id);
    if (this.data.moodboards.length === before) return false;
    this.saveLibrary();
    return true;
  }

  public syncWebMoodboard(input: {
    name: string;
    mjCode?: string;
    description?: string;
    sourceUrl?: string;
    items?: CaptureItemInput[];
  }): { moodboard: Moodboard; created: boolean; syncedImages: number } {
    this.syncFromDiskIfChanged();
    const cleanName = (input.name || 'Midjourney Moodboard').trim();
    const cleanCode = input.mjCode?.trim().replace(/^--p\s+/i, '') || undefined;

    let mb = this.data.moodboards.find(
      (m) =>
        (cleanCode && m.mjCode && m.mjCode.toLowerCase() === cleanCode.toLowerCase()) ||
        (m.source === 'web_synced' && m.name.toLowerCase() === cleanName.toLowerCase()),
    );

    const now = new Date().toISOString();
    let created = false;
    if (!mb) {
      created = true;
      mb = {
        id: `mb-${randomBytes(4).toString('hex')}`,
        name: cleanName,
        description: (input.description || '').trim(),
        mjCode: cleanCode,
        sourceUrl: input.sourceUrl?.trim() || 'https://alpha.midjourney.com/personalize',
        source: 'web_synced',
        itemIds: [],
        palette: [],
        tags: ['Moodboard'],
        createdAt: now,
        updatedAt: now,
      };
      this.data.moodboards.unshift(mb);
    } else {
      mb.name = cleanName;
      if (cleanCode) mb.mjCode = cleanCode;
      if (input.description) mb.description = input.description.trim();
      if (input.sourceUrl) mb.sourceUrl = input.sourceUrl.trim();
      mb.source = 'web_synced';
      mb.updatedAt = now;
    }

    let syncedImages = 0;
    for (const imgInput of input.items || []) {
      const { item } = this.captureItem(
        {
          ...imgInput,
          sourceTab: imgInput.sourceTab || 'moodboard',
          tags: Array.from(new Set([...(imgInput.tags || []), `MB:${cleanName}`])),
        },
        true,
      );
      if (!mb.itemIds.includes(item.id)) {
        mb.itemIds.push(item.id);
      }
      syncedImages++;
    }

    this.recomputeMoodboardPalette(mb);
    this.saveLibrary();
    return { moodboard: { ...mb }, created, syncedImages };
  }

  /* ==================== Generation Jobs (Create Studio) ==================== */

  public createGenerationJob(draft: ImagineDraftParams): GenerationJob {
    this.syncFromDiskIfChanged();

    // For local Moodboards that do not have an official --p code yet, collect fallback CDN URLs or --sref codes
    const fallbackMap = new Map<string, string[]>();
    const moodboardNames: string[] = [];
    for (const mbId of draft.moodboardIds || []) {
      const mb = this.data.moodboards.find((m) => m.id === mbId);
      if (!mb) continue;
      moodboardNames.push(mb.name);
      if (!mb.mjCode) {
        const refs: string[] = [];
        for (const itemId of mb.itemIds) {
          const item = this.data.items.find((x) => x.id === itemId);
          if (!item) continue;
          if (item.params.sref.length > 0) {
            refs.push(item.params.sref[0]);
          } else if (item.imageUrl && /^https?:\/\//i.test(item.imageUrl)) {
            refs.push(item.imageUrl);
          }
          if (refs.length >= 4) break;
        }
        fallbackMap.set(mb.id, refs);
      }
    }

    const composedCommand = composeMidjourneyCommand(draft, this.data.moodboards, fallbackMap);
    if (!composedCommand) {
      throw new Error('请输入生图提示词或添加参考图后再提交');
    }

    const now = new Date().toISOString();
    const job: GenerationJob = {
      id: `gen-${randomBytes(5).toString('hex')}`,
      prompt: (draft.prompt || '').trim(),
      composedCommand,
      draft,
      moodboardNames,
      status: 'queued',
      statusMessage: '已加入生图队列，等待 Chrome 扩展提交到 Midjourney 网页端…',
      progress: 0,
      resultItemIds: [],
      createdAt: now,
      updatedAt: now,
    };

    this.data.generations.unshift(job);
    // Cap history cleanly at 120 records
    if (this.data.generations.length > 120) {
      this.data.generations = this.data.generations.slice(0, 120);
    }
    this.saveLibrary();
    return { ...job };
  }

  public updateGenerationJob(
    id: string,
    patch: {
      status?: GenerationStatus;
      statusMessage?: string;
      progress?: number;
      mjJobId?: string;
    },
  ): GenerationJob | null {
    this.syncFromDiskIfChanged();
    const job = this.data.generations.find((g) => g.id === id);
    if (!job) return null;
    if (patch.status) job.status = patch.status;
    if (patch.statusMessage !== undefined) job.statusMessage = patch.statusMessage;
    if (typeof patch.progress === 'number') job.progress = Math.max(0, Math.min(100, Math.round(patch.progress)));
    if (patch.mjJobId) job.mjJobId = patch.mjJobId.toLowerCase();
    job.updatedAt = new Date().toISOString();
    this.saveLibrary();
    return { ...job };
  }

  public retryGenerationJob(id: string): GenerationJob | null {
    return this.updateGenerationJob(id, {
      status: 'queued',
      statusMessage: '已重新加入队列，等待 Chrome 扩展提交…',
      progress: 0,
    });
  }

  public attachGenerationResults(
    id: string,
    results: CaptureItemInput[],
    mjJobId?: string,
  ): { job: GenerationJob; items: MidjourneyItem[] } | null {
    this.syncFromDiskIfChanged();
    const job = this.data.generations.find((g) => g.id === id);
    if (!job) return null;

    const savedItems: MidjourneyItem[] = [];
    for (const r of results) {
      const { item } = this.captureItem(
        {
          ...r,
          prompt: r.prompt || job.composedCommand,
          sourceTab: 'create',
          tags: Array.from(new Set([...(r.tags || []), '生图成品'])),
        },
        true,
      );
      savedItems.push(item);
      if (!job.resultItemIds.includes(item.id)) {
        job.resultItemIds.push(item.id);
      }
      if (!job.mjJobId && item.jobId) {
        job.mjJobId = item.jobId;
      }
    }

    if (mjJobId) job.mjJobId = mjJobId.toLowerCase();
    job.status = 'completed';
    job.progress = 100;
    job.statusMessage = `已同步 ${savedItems.length} 张生图成品到本地参考库`;
    job.updatedAt = new Date().toISOString();
    this.saveLibrary();
    return { job: { ...job }, items: savedItems };
  }

  public deleteGenerationJob(id: string): boolean {
    this.syncFromDiskIfChanged();
    const before = this.data.generations.length;
    this.data.generations = this.data.generations.filter((g) => g.id !== id);
    if (this.data.generations.length === before) return false;
    this.saveLibrary();
    return true;
  }

  public readImageDataUrl(itemId: string, kind: 'thumb' | 'full'): { dataUrl: string; mimeType: string; bytes: number } | null {
    this.syncFromDiskIfChanged();
    const item = this.data.items.find((it) => it.id === itemId);
    if (!item) return null;
    const targetPath = kind === 'thumb' ? item.thumbPath || item.imagePath : item.imagePath || item.thumbPath;
    if (!targetPath) return null;
    const resolved = resolve(targetPath);
    if (!resolved.startsWith(this.dataDir) || !existsSync(resolved)) return null;
    const buf = readFileSync(resolved);
    const ext = extname(resolved).toLowerCase();
    const mimeType = EXT_TO_MIME[ext] || item.mimeType || 'image/webp';
    return {
      dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
      mimeType,
      bytes: buf.length,
    };
  }
}
