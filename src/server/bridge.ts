import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type {
  BridgeCommand,
  BridgeStatus,
  CaptureItemInput,
  ChromeLiveState,
  GenerationStatus,
  WebAccountSnapshot,
} from '../shared/types.js';
import type { LibraryStore } from './store.js';

const MAX_BODY_BYTES = 35 * 1024 * 1024;
const HEARTBEAT_TTL_MS = 15_000;

function constantTimeTokenMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  return origin.startsWith('chrome-extension://');
}

function setCorsHeaders(res: ServerResponse, origin: string | undefined): void {
  if (origin && origin.startsWith('chrome-extension://')) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-MJ-Bridge-Token');
  res.setHeader('Access-Control-Max-Age', '600');
}

function sendJson(res: ServerResponse, status: number, body: unknown, origin?: string): void {
  setCorsHeaders(res, origin);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) throw new Error('PAYLOAD_TOO_LARGE');
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  return JSON.parse(text);
}

export class LocalBridgeServer {
  private server: Server | null = null;
  private role: 'leader' | 'follower' | 'stopped' = 'stopped';
  private lastError?: string;
  private readonly store: LibraryStore;
  private readonly extensionDir: string;
  private lastHeartbeatMs = 0;
  private chromeHasMjTab = false;
  private chromeActiveUrl?: string;

  constructor(store: LibraryStore, extensionDir: string) {
    this.store = store;
    this.extensionDir = extensionDir;
  }

  public getChromeState(): ChromeLiveState {
    const alive = this.lastHeartbeatMs > 0 && Date.now() - this.lastHeartbeatMs < HEARTBEAT_TTL_MS;
    return {
      connected: alive,
      hasMidjourneyTab: alive && this.chromeHasMjTab,
      activeUrl: alive ? this.chromeActiveUrl : undefined,
      lastHeartbeatAt: this.lastHeartbeatMs > 0 ? new Date(this.lastHeartbeatMs).toISOString() : undefined,
    };
  }

  public getStatus(): BridgeStatus {
    const cfg = this.store.getBridgeConfig();
    return {
      running: this.role === 'leader' || this.role === 'follower',
      role: this.role,
      host: cfg.host,
      port: cfg.port,
      token: cfg.token,
      extensionDir: this.extensionDir,
      revision: this.store.getRevision(),
      chrome: this.getChromeState(),
      error: this.lastError,
    };
  }

  public async start(): Promise<BridgeStatus> {
    const cfg = this.store.getBridgeConfig();
    if (this.server) return this.getStatus();

    const srv = createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    return await new Promise<BridgeStatus>((resolveStart) => {
      srv.once('error', async (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE') {
          const healthyPeer = await this.probeExistingPeer(cfg.host, cfg.port);
          if (healthyPeer) {
            this.role = 'follower';
            this.lastError = undefined;
            resolveStart(this.getStatus());
            return;
          }
        }
        this.role = 'stopped';
        this.lastError = err.message;
        resolveStart(this.getStatus());
      });

      srv.listen(cfg.port, cfg.host, () => {
        this.server = srv;
        this.role = 'leader';
        this.lastError = undefined;
        resolveStart(this.getStatus());
      });
    });
  }

  public async stop(): Promise<void> {
    const srv = this.server;
    this.server = null;
    this.role = 'stopped';
    if (!srv) return;
    await new Promise<void>((resolveClose) => {
      srv.close(() => resolveClose());
    });
  }

  private async probeExistingPeer(host: string, port: number): Promise<boolean> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1200);
      const resp = await fetch(`http://${host}:${port}/health`, { signal: controller.signal });
      clearTimeout(timer);
      if (!resp.ok) return false;
      const body = (await resp.json()) as { service?: string; dataDirHash?: string };
      return body.service === 'midjourney-explore' && body.dataDirHash === this.store.dataDirHash;
    } catch {
      return false;
    }
  }

  private compactMoodboards() {
    return this.store.getMoodboards().map((m) => ({
      id: m.id,
      name: m.name,
      mjCode: m.mjCode,
      count: m.itemIds.length,
    }));
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (!isAllowedOrigin(origin)) {
      sendJson(res, 403, { ok: false, error: 'Origin not permitted' });
      return;
    }

    if (req.method === 'OPTIONS') {
      setCorsHeaders(res, origin);
      res.statusCode = 204;
      res.end();
      return;
    }

    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const path = urlObj.pathname;

      if (req.method === 'GET' && path === '/health') {
        sendJson(
          res,
          200,
          {
            ok: true,
            service: 'midjourney-explore',
            version: '3.1.0',
            dataDirHash: this.store.dataDirHash,
            revision: this.store.getRevision(),
            itemCount: this.store.getAllItems().length,
            moodboardCount: this.store.getMoodboards().length,
            webFeedCount: this.store.getWebFeed().items.length,
          },
          origin,
        );
        return;
      }

    const tokenHeader = String(req.headers['x-mj-bridge-token'] || '');
    const expectedToken = this.store.getBridgeConfig().token;
    if (!tokenHeader || !constantTimeTokenMatch(tokenHeader, expectedToken)) {
      sendJson(res, 401, { ok: false, error: '无效的配对 Token，请在 Antigravity 侧栏复制最新配对 Token。' }, origin);
      return;
    }

    try {
      if (req.method === 'GET' && path === '/status') {
        sendJson(
          res,
          200,
          {
            ok: true,
            revision: this.store.getRevision(),
            itemCount: this.store.getAllItems().length,
            moodboardCount: this.store.getMoodboards().length,
            pendingGenerations: this.store.getPendingGenerations().length,
            collections: this.store.getCollections(),
            moodboards: this.compactMoodboards(),
            allTags: this.store.getAllTags().slice(0, 30),
          },
          origin,
        );
        return;
      }

      if (req.method === 'POST' && path === '/bridge/heartbeat') {
        const body = (await readJsonBody(req)) as {
          hasMidjourneyTab?: boolean;
          activeUrl?: string;
          account?: Partial<WebAccountSnapshot>;
        };
        this.lastHeartbeatMs = Date.now();
        this.chromeHasMjTab = Boolean(body.hasMidjourneyTab);
        this.chromeActiveUrl = typeof body.activeUrl === 'string' ? body.activeUrl : undefined;

        if (body.account && (body.account.username || body.account.plan || body.account.availableModels?.length)) {
          this.store.updateWebAccount(body.account);
        }

        const pendingJobs = this.store.getPendingGenerations().map((j) => ({
          id: j.id,
          composedCommand: j.composedCommand,
          prompt: j.prompt,
          localUploads: this.store.buildLocalUploadsForJob(j),
          createdAt: j.createdAt,
        }));
        const pendingCommands = this.store.getPendingCommands();
        sendJson(
          res,
          200,
          {
            ok: true,
            revision: this.store.getRevision(),
            pendingJobs,
            pendingCommands,
          },
          origin,
        );
        return;
      }

      if (req.method === 'GET' && path === '/commands/pending') {
        const pendingJobs = this.store.getPendingGenerations().map((j) => ({
          id: j.id,
          composedCommand: j.composedCommand,
          prompt: j.prompt,
          localUploads: this.store.buildLocalUploadsForJob(j),
          createdAt: j.createdAt,
        }));
        sendJson(
          res,
          200,
          { ok: true, pendingJobs, pendingCommands: this.store.getPendingCommands() },
          origin,
        );
        return;
      }

      const cmdPatchMatch = path.match(/^\/commands\/([a-zA-Z0-9_-]+)$/);
      if (req.method === 'PATCH' && cmdPatchMatch) {
        const cmdId = cmdPatchMatch[1];
        const body = (await readJsonBody(req)) as {
          status?: BridgeCommand['status'];
          message?: string;
        };
        const updated = this.store.updateCommand(cmdId, body);
        if (!updated) {
          sendJson(res, 404, { ok: false, error: '指令不存在' }, origin);
          return;
        }
        sendJson(res, 200, { ok: true, command: updated, revision: this.store.getRevision() }, origin);
        return;
      }

      if (req.method === 'POST' && path === '/web-feed/sync') {
        const body = (await readJsonBody(req)) as {
          tab?: string;
          items?: Array<{
            jobId?: string;
            imageIndex?: number;
            prompt?: string;
            author?: string;
            sourceUrl?: string;
            imageUrl?: string;
            thumbDataUrl?: string;
            width?: number;
            height?: number;
          }>;
        };
        const resSync = this.store.setWebExploreFeed(body.tab || 'top', Array.isArray(body.items) ? body.items : []);
        sendJson(res, 200, { ok: true, ...resSync, revision: this.store.getRevision() }, origin);
        return;
      }

      if (req.method === 'POST' && path === '/creations/sync') {
        const body = (await readJsonBody(req)) as {
          jobs?: Array<{
            jobId: string;
            prompt?: string;
            author?: string;
            items: CaptureItemInput[];
          }>;
        };
        const resSync = this.store.syncWebCreations(Array.isArray(body.jobs) ? body.jobs : []);
        sendJson(res, 200, { ok: true, ...resSync, revision: this.store.getRevision() }, origin);
        return;
      }

      if (req.method === 'POST' && path === '/account/sync') {
        const body = (await readJsonBody(req)) as Partial<WebAccountSnapshot>;
        const account = this.store.updateWebAccount(body);
        sendJson(res, 200, { ok: true, account, revision: this.store.getRevision() }, origin);
        return;
      }

      if (req.method === 'POST' && path === '/capture') {
        const body = (await readJsonBody(req)) as CaptureItemInput;
        const { item, created } = this.store.captureItem(body);
        sendJson(
          res,
          created ? 201 : 200,
          {
            ok: true,
            created,
            item: {
              id: item.id,
              jobId: item.jobId,
              title: item.title,
              collectionId: item.collectionId,
              tags: item.tags,
              palette: item.palette,
              params: item.params,
            },
            collections: this.store.getCollections(),
            moodboards: this.compactMoodboards(),
            allTags: this.store.getAllTags().slice(0, 24),
            revision: this.store.getRevision(),
          },
          origin,
        );
        return;
      }

      const patchItemMatch = path.match(/^\/items\/([a-zA-Z0-9_-]+)$/);
      if (req.method === 'PATCH' && patchItemMatch) {
        const itemId = patchItemMatch[1];
        const body = (await readJsonBody(req)) as {
          collectionId?: string | null;
          moodboardId?: string | null;
          tags?: string[];
          notes?: string;
          starred?: boolean;
        };
        const updated = this.store.updateItem(itemId, body);
        if (!updated) {
          sendJson(res, 404, { ok: false, error: '作品不存在' }, origin);
          return;
        }
        sendJson(
          res,
          200,
          {
            ok: true,
            item: {
              id: updated.id,
              collectionId: updated.collectionId,
              tags: updated.tags,
              notes: updated.notes,
              starred: updated.starred,
            },
            revision: this.store.getRevision(),
          },
          origin,
        );
        return;
      }

      if (req.method === 'POST' && path === '/moodboards/sync') {
        const body = (await readJsonBody(req)) as {
          name?: string;
          mjCode?: string;
          description?: string;
          sourceUrl?: string;
          items?: CaptureItemInput[];
        };
        const synced = this.store.syncWebMoodboard({
          name: body.name || 'Midjourney Moodboard',
          mjCode: body.mjCode,
          description: body.description,
          sourceUrl: body.sourceUrl,
          items: Array.isArray(body.items) ? body.items : [],
        });
        sendJson(
          res,
          synced.created ? 201 : 200,
          {
            ok: true,
            ...synced,
            revision: this.store.getRevision(),
          },
          origin,
        );
        return;
      }

      const genPatchMatch = path.match(/^\/generations\/([a-zA-Z0-9_-]+)$/);
      if (req.method === 'PATCH' && genPatchMatch) {
        const genId = genPatchMatch[1];
        const body = (await readJsonBody(req)) as {
          status?: GenerationStatus;
          statusMessage?: string;
          progress?: number;
          mjJobId?: string;
        };
        const updated = this.store.updateGenerationJob(genId, body);
        if (!updated) {
          sendJson(res, 404, { ok: false, error: '生图任务不存在' }, origin);
          return;
        }
        sendJson(res, 200, { ok: true, job: updated, revision: this.store.getRevision() }, origin);
        return;
      }

      const genResultsMatch = path.match(/^\/generations\/([a-zA-Z0-9_-]+)\/results$/);
      if (req.method === 'POST' && genResultsMatch) {
        const genId = genResultsMatch[1];
        const body = (await readJsonBody(req)) as {
          mjJobId?: string;
          items?: CaptureItemInput[];
        };
        const attached = this.store.attachGenerationResults(
          genId,
          Array.isArray(body.items) ? body.items : [],
          body.mjJobId,
        );
        if (!attached) {
          sendJson(res, 404, { ok: false, error: '生图任务不存在' }, origin);
          return;
        }
        sendJson(
          res,
          200,
          {
            ok: true,
            job: attached.job,
            savedCount: attached.items.length,
            revision: this.store.getRevision(),
          },
          origin,
        );
        return;
      }

      if (req.method === 'POST' && path === '/collections') {
        const body = (await readJsonBody(req)) as { name?: string; color?: string };
        if (!body.name || !body.name.trim()) {
          sendJson(res, 400, { ok: false, error: '缺少分组名称' }, origin);
          return;
        }
        const collection = this.store.createCollection(body.name, body.color);
        sendJson(res, 201, { ok: true, collection, collections: this.store.getCollections() }, origin);
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Not found' }, origin);
    } catch (err) {
      if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, { ok: false, error: '请求体积超出 35 MB 上限' }, origin);
        return;
      }
      sendJson(
        res,
        400,
        { ok: false, error: err instanceof Error ? err.message : '请求解析失败' },
        origin,
      );
    }
  }
}
