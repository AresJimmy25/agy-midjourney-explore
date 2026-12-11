import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { COLOR_FAMILY_ORDER } from '../shared/colorUtils.js';
import { defaultImagineDraft } from '../shared/mjParser.js';
import type {
  AspectCategory,
  BootstrapPayload,
  BridgeCommandType,
  CaptureItemInput,
  ColorFamily,
  ImagineDraftParams,
  JobActionKind,
  LibraryFilters,
  MidjourneyItem,
  PaletteSwatch,
  StudioTab,
} from '../shared/types.js';
import { LocalBridgeServer } from './bridge.js';
import { LibraryStore } from './store.js';
import {
  detectWorkspaceTarget,
  exportItemToDirectory,
  exportMoodboardToDirectory,
} from './workspace.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(__dirname, '..');
const PLUGIN_VERSION = '3.1.0';
const APP_URI = 'ui://midjourney-explore/app.html';

function parseDataDir(): string {
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--data-dir=')) return arg.slice('--data-dir='.length);
    if (arg.startsWith('--data_dir=')) return arg.slice('--data_dir='.length);
  }
  return process.env.MJ_EXPLORE_DATA_DIR || join(PLUGIN_ROOT, '.data');
}

function resolveAppHtmlPath(): string {
  if (process.env.MJ_EXPLORE_APP_HTML && existsSync(process.env.MJ_EXPLORE_APP_HTML)) {
    return process.env.MJ_EXPLORE_APP_HTML;
  }
  return join(PLUGIN_ROOT, 'dist', 'app.html');
}

let htmlCache: { path: string; stamp: string; content: string } | null = null;
function readAppHtml(): string {
  const htmlPath = resolveAppHtmlPath();
  if (!existsSync(htmlPath)) {
    throw new Error(`未找到界面构建产物 ${htmlPath}，请先在插件目录运行 npm run build。`);
  }
  const st = statSync(htmlPath);
  const stamp = `${st.mtimeMs}:${st.size}`;
  if (!htmlCache || htmlCache.path !== htmlPath || htmlCache.stamp !== stamp) {
    htmlCache = { path: htmlPath, stamp, content: readFileSync(htmlPath, 'utf8') };
  }
  return htmlCache.content;
}

const store = new LibraryStore(parseDataDir());
const EXTENSION_DIR = join(PLUGIN_ROOT, 'chrome-extension');
const bridge = new LocalBridgeServer(store, EXTENSION_DIR);

function syncExtensionLocalConfig(): void {
  if (process.env.MJ_EXPLORE_NO_EXT_SYNC === '1') return;
  try {
    if (!existsSync(EXTENSION_DIR)) return;
    const cfg = store.getBridgeConfig();
    const outPath = join(EXTENSION_DIR, 'local-config.json');
    writeFileSync(
      outPath,
      JSON.stringify({ host: cfg.host, port: cfg.port, token: cfg.token }, null, 2),
      { encoding: 'utf8', mode: 0o600 },
    );
    try {
      chmodSync(outPath, 0o600);
    } catch {
      // ignore
    }
  } catch {
    // non-fatal
  }
}

function buildBootstrap(options?: {
  initialTab?: StudioTab;
  initialFilter?: Partial<LibraryFilters>;
  initialSelectedId?: string;
  initialMoodboardId?: string;
  prefillPrompt?: string;
  explicitWorkspaceRoot?: string;
}): BootstrapPayload {
  const savedRoot = options?.explicitWorkspaceRoot || store.getBridgeConfig().workspaceRoot;
  const feed = store.getWebFeed();
  return {
    revision: store.getRevision(),
    items: store.getAllItems(),
    collections: store.getCollections(),
    moodboards: store.getMoodboards(),
    generations: store.getGenerations(),
    webFeed: feed.items,
    webFeedTab: feed.tab,
    webFeedSyncedAt: feed.syncedAt,
    webAccount: store.getWebAccount(),
    recentCommands: store.getRecentCommands(8),
    allTags: store.getAllTags(),
    stats: store.getStats(),
    bridge: bridge.getStatus(),
    workspace: detectWorkspaceTarget(savedRoot, PLUGIN_ROOT),
    initialTab: options?.initialTab,
    initialFilter: options?.initialFilter,
    initialSelectedId: options?.initialSelectedId,
    initialMoodboardId: options?.initialMoodboardId,
    prefillPrompt: options?.prefillPrompt,
  };
}

function okResult(text: string, structuredContent?: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text }],
    ...(structuredContent ? { structuredContent } : {}),
  };
}

function errResult(message: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
  };
}

function formatItemSummaryForModel(item: MidjourneyItem): Record<string, unknown> {
  return {
    id: item.id,
    jobId: item.jobId,
    title: item.title,
    prompt: item.prompt,
    cleanPrompt: item.cleanPrompt,
    params: item.params,
    author: item.author,
    sourceUrl: item.sourceUrl,
    imagePath: item.imagePath,
    width: item.width,
    height: item.height,
    aspectCategory: item.aspectCategory,
    palette: item.palette.map((p) => p.hex),
    colorFamilies: item.colorFamilies,
    collectionId: item.collectionId,
    tags: item.tags,
    notes: item.notes,
    starred: item.starred,
    capturedAt: item.capturedAt,
  };
}

const TOOLS = [
  {
    name: 'open_midjourney_explore',
    title: 'Midjourney Explore',
    description:
      '打开 Midjourney Explore 左侧栏 / 对话侧边窗工作台（支持「生图 Create」「灵感库 Explore」「情绪板 Moodboards」三大模块）。无参数时打开默认工作台。',
    inputSchema: {
      type: 'object',
      properties: {
        tab: {
          type: 'string',
          enum: ['explore', 'create', 'moodboards'],
          description: '可选：默认打开的页签（explore / create / moodboards）。',
        },
        prefillPrompt: { type: 'string', description: '可选：打开 create 生图页签时预填的提示词。' },
        moodboardId: { type: 'string', description: '可选：打开 moodboards 页签时定位的情绪板 ID、名称或 --p 代码。' },
        query: { type: 'string', description: '可选：按关键词、Prompt 或作者筛选灵感库。' },
        collection: { type: 'string', description: '可选：按分组名称或 ID 筛选。' },
        tag: { type: 'string', description: '可选：按标签筛选。' },
        colorFamily: { type: 'string', enum: COLOR_FAMILY_ORDER, description: '可选：按主色系筛选。' },
        aspectCategory: {
          type: 'string',
          enum: ['portrait', 'landscape', 'square', 'ultrawide'],
          description: '可选：按画幅筛选。',
        },
        sref: { type: 'string', description: '可选：按 --sref 参数筛选。' },
        selectedId: { type: 'string', description: '可选：直接展开某张作品详情。' },
        workspaceRoot: { type: 'string', description: '可选：当前活动工作区绝对路径（识别 videoStyle/）。' },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'global', title: 'Midjourney Explore' },
          { type: 'aux_pane', title: 'Midjourney Explore' },
        ],
      },
    },
  },
  {
    name: 'search_midjourney_library',
    title: 'Search Midjourney Reference Library',
    description:
      '按关键词、--sref 参数、主色系、画幅、分组、标签或星标检索已收藏的 Midjourney 视觉参考图，返回本地原图路径（imagePath）、完整 Prompt、拆解参数和主色调色卡。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        collection: { type: 'string' },
        tag: { type: 'string' },
        colorFamily: { type: 'string', enum: COLOR_FAMILY_ORDER },
        aspectCategory: { type: 'string', enum: ['portrait', 'landscape', 'square', 'ultrawide'] },
        sref: { type: 'string' },
        hasSref: { type: 'boolean' },
        starredOnly: { type: 'boolean' },
        limit: { type: 'number' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_midjourney_item',
    title: 'Get Midjourney Reference Details',
    description: '按作品 id 或 Midjourney jobId 读取单条收藏的完整详情与本地原图路径（imagePath）。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_midjourney_moodboards',
    title: 'List Midjourney Moodboards',
    description: '列出所有情绪板（Moodboards），包含名称、Midjourney --p 代码、整板聚合主色调色卡以及包含的参考图本地路径。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'create_midjourney_moodboard',
    title: 'Create Midjourney Moodboard',
    description: '创建一个新的情绪板（可附带 Midjourney --p 代码和初始参考图 ID 列表）。',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        mjCode: { type: 'string', description: '可选：Midjourney 官方情绪板 --p 代码。' },
        itemIds: { type: 'array', items: { type: 'string' } },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'submit_midjourney_imagine',
    title: 'Submit Midjourney Web Imagine Job',
    description:
      '组装完整 Midjourney Imagine 命令（支持 --ar、--v/--niji、--raw、--s、--w、--c、--sref、--no 以及挂载 Moodboard）并排入本机 Chrome 扩展生图队列，由用户已登录的 Midjourney 网页端提交执行并回传成品。',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: '核心画面描述提示词。' },
        ar: { type: 'string', description: '画幅比例，如 16:9 / 9:16 / 2:3 / 1:1。' },
        version: { type: 'string', description: '模型版本，如 9 / 8.2 / 8.1 / 8 / 7 / niji7 / niji6 / 6.1。默认 9。' },
        raw: { type: 'boolean', description: '是否启用 Raw 模式。' },
        thinking: { type: 'boolean', description: '是否启用 V9 Thinking 深度思考模式（--thinking）。' },
        stylize: { type: 'number', description: '风格化强度 0-1000，默认 100。' },
        chaos: { type: 'number', description: '多样性/Chaos 0-100。' },
        weird: { type: 'number', description: '怪诞度 Weirdness 0-3000。' },
        no: { type: 'string', description: '负面排除词（--no）。' },
        moodboardIds: { type: 'array', items: { type: 'string' }, description: '要挂载的情绪板 ID 或名称列表。' },
        srefs: { type: 'array', items: { type: 'string' }, description: '附加 --sref 代码或图片 URL。' },
        speed: { type: 'string', enum: ['fast', 'relax', 'turbo'] },
        draft: { type: 'boolean' },
        tile: { type: 'boolean' },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_midjourney_generations',
    title: 'List Midjourney Generation Tasks',
    description: '查看通过本插件发往 Midjourney 网页端的生图任务状态、组合命令和已回传的本地成图路径。',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number' } },
      additionalProperties: false,
    },
  },
  {
    name: 'sync_midjourney_web',
    title: 'Sync Live Midjourney Web Session',
    description:
      '通过本机 Chrome 扩展直接从用户已登录的 Midjourney 网页端拉取实时内容（Explore 实时流、网页端历史出图记录、全部 Moodboards 情绪板及账号模型状态）。',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          enum: ['workspace', 'explore', 'creations', 'moodboards'],
          description: '要读取的目标：workspace（全量）、explore（Explore 实时流）、creations（我的出图记录）、moodboards（网页全部 Moodboards）。',
        },
        exploreTab: {
          type: 'string',
          enum: ['top', 'hot', 'random', 'likes'],
          description: '当 target 为 explore 或 workspace 时指定分区，默认 top。',
        },
        exploreQuery: { type: 'string', description: '可选：Explore 站内搜索关键词。' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'export_midjourney_item',
    title: 'Export Midjourney Reference to Workspace',
    description: '将收藏库中的一张或多张参考图与 .mj.json 元数据导出到指定工作区目录（或 videoStyle/<画风分类>/ 下），永不覆盖已有文件。',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' } },
        workspaceRoot: { type: 'string' },
        category: { type: 'string' },
        subDir: { type: 'string' },
      },
      required: ['ids', 'workspaceRoot'],
      additionalProperties: false,
    },
  },

  // --- App-only tools ---
  {
    name: 'app_get_bootstrap',
    title: 'Get Studio Bootstrap',
    description: 'Load full library, moodboards, generation tasks, bridge & Chrome live state.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_get_revision',
    title: 'Poll Revision & Chrome Heartbeat',
    description: 'Lightweight poll for real-time updates and Chrome live connection status.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_get_thumbs',
    title: 'Load Thumbnail Batch',
    description: 'Fetch local base64 thumbnails for a batch of item IDs.',
    inputSchema: {
      type: 'object',
      properties: { ids: { type: 'array', items: { type: 'string' } } },
      required: ['ids'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_get_image',
    title: 'Load Full Image',
    description: 'Fetch local base64 full-resolution image.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_capture_manual',
    title: 'Manual Import Reference',
    description: 'Import an image or prompt manually (optionally straight into a Moodboard).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        prompt: { type: 'string' },
        author: { type: 'string' },
        sourceUrl: { type: 'string' },
        imageUrl: { type: 'string' },
        imageDataUrl: { type: 'string' },
        thumbDataUrl: { type: 'string' },
        width: { type: 'number' },
        height: { type: 'number' },
        palette: { type: 'array', items: { type: 'object' } },
        collectionId: { type: 'string' },
        moodboardId: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        notes: { type: 'string' },
      },
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_update_item',
    title: 'Update Reference Metadata',
    description: 'Update item metadata, collection, tags, notes, starred state, or palette.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        prompt: { type: 'string' },
        collectionId: { type: ['string', 'null'] },
        moodboardId: { type: ['string', 'null'] },
        tags: { type: 'array', items: { type: 'string' } },
        notes: { type: 'string' },
        starred: { type: 'boolean' },
        palette: { type: 'array', items: { type: 'object' } },
        width: { type: 'number' },
        height: { type: 'number' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_delete_items',
    title: 'Delete References',
    description: 'Delete one or more items.',
    inputSchema: {
      type: 'object',
      properties: { ids: { type: 'array', items: { type: 'string' } } },
      required: ['ids'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_manage_collection',
    title: 'Manage Collections',
    description: 'Create, rename, or delete a collection.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'rename', 'delete'] },
        id: { type: 'string' },
        name: { type: 'string' },
        color: { type: 'string' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_manage_moodboard',
    title: 'Manage Moodboards',
    description: 'Create, update, delete a Moodboard, or add/remove reference items.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'update', 'delete', 'add_items', 'remove_item'] },
        id: { type: 'string' },
        name: { type: 'string' },
        description: { type: 'string' },
        mjCode: { type: ['string', 'null'] },
        sourceUrl: { type: ['string', 'null'] },
        itemIds: { type: 'array', items: { type: 'string' } },
        itemId: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['action'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_export_moodboard',
    title: 'Export Moodboard to Workspace',
    description: 'Export all reference images and moodboard.json style bible into workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        moodboardId: { type: 'string' },
        workspaceRoot: { type: 'string' },
        category: { type: 'string' },
        subDir: { type: 'string' },
      },
      required: ['moodboardId', 'workspaceRoot'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_submit_generation',
    title: 'Queue Imagine Generation Job',
    description: 'Compose and queue a Midjourney Imagine task for the Chrome extension to run.',
    inputSchema: {
      type: 'object',
      properties: {
        draft: { type: 'object' },
      },
      required: ['draft'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_retry_generation',
    title: 'Retry Generation Job',
    description: 'Re-queue an existing generation task.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_delete_generation',
    title: 'Delete Generation Job',
    description: 'Remove a generation job from history.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_export_items',
    title: 'Export Selected Items to Workspace',
    description: 'Export one or more items to workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' } },
        workspaceRoot: { type: 'string' },
        category: { type: 'string' },
        subDir: { type: 'string' },
      },
      required: ['ids', 'workspaceRoot'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_set_workspace_root',
    title: 'Set Workspace Root',
    description: 'Save workspace root and scan videoStyle/ categories.',
    inputSchema: {
      type: 'object',
      properties: { workspaceRoot: { type: 'string' } },
      required: ['workspaceRoot'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_trigger_web_sync',
    title: 'Trigger Live Chrome Web Sync',
    description: 'Enqueue a live read command to Chrome extension (Explore feed, My Creations, Moodboards, or Full Workspace).',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', enum: ['workspace', 'explore', 'creations', 'moodboards'] },
        exploreTab: { type: 'string' },
        exploreQuery: { type: 'string' },
      },
      required: ['target'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_save_web_feed_item',
    title: 'Save Web Explore Feed Item to Permanent Library',
    description: 'Promote an item from the live Web Explore stream into permanent saved library (optionally into a Moodboard).',
    inputSchema: {
      type: 'object',
      properties: {
        jobId: { type: 'string' },
        imageIndex: { type: 'number' },
        collectionId: { type: 'string' },
        moodboardId: { type: 'string' },
      },
      required: ['jobId'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_run_job_action',
    title: 'Run Midjourney Web Job Action',
    description: 'Execute Upscale / Vary / Rerun / Zoom / Pan / Animate on a Midjourney job via Chrome extension.',
    inputSchema: {
      type: 'object',
      properties: {
        jobId: { type: 'string' },
        imageIndex: { type: 'number' },
        action: { type: 'string' },
        sourceItemId: { type: 'string' },
      },
      required: ['jobId', 'action'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_rotate_bridge_token',
    title: 'Rotate Bridge Pairing Token',
    description: 'Rotate local bridge token and sync extension local-config.json.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: { ui: { visibility: ['app'] } },
  },
];

function resolveCollectionIdByNameOrId(val?: string): string | undefined {
  if (!val || !val.trim()) return undefined;
  const cols = store.getCollections();
  const byId = cols.find((c) => c.id === val);
  if (byId) return byId.id;
  const lower = val.trim().toLowerCase();
  return cols.find((c) => c.name.toLowerCase() === lower)?.id || val;
}

const server = new Server(
  { name: 'midjourney-explore', version: PLUGIN_VERSION },
  { capabilities: { tools: {}, resources: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: 'Midjourney Explore Studio App',
      description: 'Midjourney 左侧栏与侧边窗完整生图 + 灵感库 + 情绪板工作台',
      mimeType: 'text/html;profile=mcp-app',
      _meta: { ui: { prefersBorder: false } },
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
  if (req.params.uri !== APP_URI) {
    throw new Error(`Unknown resource URI: ${req.params.uri}`);
  }
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: 'text/html;profile=mcp-app',
        text: readAppHtml(),
        _meta: { ui: { prefersBorder: false } },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const name = req.params.name;
  const args = (req.params.arguments || {}) as Record<string, unknown>;

  try {
    switch (name) {
      case 'open_midjourney_explore': {
        const initialFilter: Partial<LibraryFilters> = {};
        if (typeof args.query === 'string' && args.query.trim()) initialFilter.query = args.query.trim();
        if (typeof args.collection === 'string' && args.collection.trim()) {
          initialFilter.collectionId = resolveCollectionIdByNameOrId(args.collection);
        }
        if (typeof args.tag === 'string' && args.tag.trim()) initialFilter.tag = args.tag.trim();
        if (typeof args.colorFamily === 'string' && args.colorFamily) {
          initialFilter.colorFamily = args.colorFamily as ColorFamily;
        }
        if (typeof args.aspectCategory === 'string' && args.aspectCategory) {
          initialFilter.aspectCategory = args.aspectCategory as AspectCategory;
        }
        if (typeof args.sref === 'string' && args.sref.trim()) initialFilter.sref = args.sref.trim();

        const initialTab =
          args.tab === 'create' || args.tab === 'moodboards' || args.tab === 'explore'
            ? (args.tab as StudioTab)
            : undefined;
        const selectedId = typeof args.selectedId === 'string' ? args.selectedId : undefined;
        const mbArg = typeof args.moodboardId === 'string' ? args.moodboardId.trim() : undefined;
        const resolvedMbId = mbArg ? store.getMoodboardById(mbArg)?.id || mbArg : undefined;
        const prefillPrompt = typeof args.prefillPrompt === 'string' ? args.prefillPrompt.trim() : undefined;
        const explicitWs =
          typeof args.workspaceRoot === 'string' && args.workspaceRoot.trim()
            ? args.workspaceRoot.trim()
            : undefined;
        if (explicitWs && existsSync(explicitWs)) store.setSavedWorkspaceRoot(explicitWs);

        const payload = buildBootstrap({
          initialTab,
          initialFilter,
          initialSelectedId: selectedId,
          initialMoodboardId: resolvedMbId,
          prefillPrompt,
          explicitWorkspaceRoot: explicitWs,
        });
        const summary = `已打开 Midjourney Explore 工作台（${payload.stats.total} 张灵感收藏，${payload.stats.moodboards} 个 Moodboards，${payload.stats.generations} 条生图记录；本地桥 ${payload.bridge.running ? `127.0.0.1:${payload.bridge.port}` : '未启动'}，Chrome ${payload.bridge.chrome.connected ? '已连线' : '待连接'}）。`;

        return okResult(summary, {
          stats: payload.stats,
          initialTab: payload.initialTab,
          initialFilter: payload.initialFilter,
          initialSelectedId: payload.initialSelectedId,
          initialMoodboardId: payload.initialMoodboardId,
          prefillPrompt: payload.prefillPrompt,
          bridgeRunning: payload.bridge.running,
          bridgePort: payload.bridge.port,
          chromeConnected: payload.bridge.chrome.connected,
        });
      }

      case 'search_midjourney_library': {
        const filters: LibraryFilters = {
          query: typeof args.query === 'string' ? args.query : undefined,
          collectionId: typeof args.collection === 'string' ? resolveCollectionIdByNameOrId(args.collection) : undefined,
          tag: typeof args.tag === 'string' ? args.tag : undefined,
          colorFamily: typeof args.colorFamily === 'string' ? (args.colorFamily as ColorFamily) : undefined,
          aspectCategory: typeof args.aspectCategory === 'string' ? (args.aspectCategory as AspectCategory) : undefined,
          sref: typeof args.sref === 'string' ? args.sref : undefined,
          hasSref: typeof args.hasSref === 'boolean' ? args.hasSref : undefined,
          starredOnly: typeof args.starredOnly === 'boolean' ? args.starredOnly : undefined,
        };
        const limit = Math.max(1, Math.min(100, Number(args.limit) || 20));
        const matched = store.queryItems(filters);
        const sliced = matched.slice(0, limit).map(formatItemSummaryForModel);
        return okResult(
          JSON.stringify({ totalMatched: matched.length, returned: sliced.length, items: sliced }, null, 2),
          { totalMatched: matched.length, items: sliced },
        );
      }

      case 'get_midjourney_item': {
        const id = String(args.id || '').trim();
        if (!id) return errResult('请提供作品 id 或 jobId。');
        const item = store.getItemById(id);
        if (!item) return errResult(`未找到作品：${id}`);
        const detail = formatItemSummaryForModel(item);
        return okResult(JSON.stringify(detail, null, 2), { item: detail });
      }

      case 'list_midjourney_moodboards': {
        const mbs = store.getMoodboards().map((m) => ({
          id: m.id,
          name: m.name,
          description: m.description,
          mjCode: m.mjCode,
          mjFlag: m.mjCode ? `--p ${m.mjCode}` : undefined,
          source: m.source,
          sourceUrl: m.sourceUrl,
          itemCount: m.itemIds.length,
          palette: m.palette.map((s) => s.hex),
          imagePaths: m.itemIds
            .map((id) => store.getItemById(id)?.imagePath)
            .filter((p): p is string => Boolean(p)),
          tags: m.tags,
        }));
        return okResult(JSON.stringify({ count: mbs.length, moodboards: mbs }, null, 2), { moodboards: mbs });
      }

      case 'create_midjourney_moodboard': {
        const mb = store.createMoodboard({
          name: String(args.name || ''),
          description: typeof args.description === 'string' ? args.description : undefined,
          mjCode: typeof args.mjCode === 'string' ? args.mjCode : undefined,
          itemIds: Array.isArray(args.itemIds) ? args.itemIds.map(String) : undefined,
          tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
        });
        return okResult(JSON.stringify(mb, null, 2), { moodboard: mb });
      }

      case 'submit_midjourney_imagine': {
        const prompt = String(args.prompt || '').trim();
        if (!prompt) return errResult('请提供 prompt 提示词。');
        const draft: ImagineDraftParams = {
          ...defaultImagineDraft(),
          prompt,
          ar: typeof args.ar === 'string' && args.ar ? args.ar : '16:9',
          version: typeof args.version === 'string' && args.version ? args.version : '9',
          raw: Boolean(args.raw),
          thinking: Boolean(args.thinking),
          stylize: typeof args.stylize === 'number' ? args.stylize : 100,
          chaos: typeof args.chaos === 'number' ? args.chaos : 0,
          weird: typeof args.weird === 'number' ? args.weird : 0,
          no: typeof args.no === 'string' ? args.no : '',
          speed:
            args.speed === 'fast' || args.speed === 'relax' || args.speed === 'turbo' ? args.speed : '',
          draft: Boolean(args.draft),
          tile: Boolean(args.tile),
          moodboardIds: Array.isArray(args.moodboardIds)
            ? args.moodboardIds
                .map((x) => store.getMoodboardById(String(x))?.id || String(x))
                .filter(Boolean)
            : [],
          refs: Array.isArray(args.srefs)
            ? args.srefs.map((v, i) => ({ id: `sref-${i}`, kind: 'sref' as const, value: String(v) }))
            : [],
        };
        const job = store.createGenerationJob(draft);
        return okResult(
          JSON.stringify({ queued: true, chromeConnected: bridge.getChromeState().connected, job }, null, 2),
          { job },
        );
      }

      case 'list_midjourney_generations': {
        const limit = Math.max(1, Math.min(50, Number(args.limit) || 15));
        const gens = store.getGenerations().slice(0, limit).map((g) => ({
          id: g.id,
          status: g.status,
          statusMessage: g.statusMessage,
          progress: g.progress,
          composedCommand: g.composedCommand,
          moodboardNames: g.moodboardNames,
          mjJobId: g.mjJobId,
          resultImagePaths: g.resultItemIds
            .map((id) => store.getItemById(id)?.imagePath)
            .filter((p): p is string => Boolean(p)),
          createdAt: g.createdAt,
        }));
        return okResult(JSON.stringify({ count: gens.length, generations: gens }, null, 2), { generations: gens });
      }

      case 'sync_midjourney_web': {
        const target = String(args.target || 'workspace');
        const map: Record<string, BridgeCommandType> = {
          workspace: 'SYNC_WEB_WORKSPACE',
          explore: 'SYNC_EXPLORE_FEED',
          creations: 'SYNC_MY_CREATIONS',
          moodboards: 'SYNC_WEB_MOODBOARDS',
        };
        const cmdType = map[target] || 'SYNC_WEB_WORKSPACE';
        const cmd = store.enqueueCommand(cmdType, {
          exploreTab: typeof args.exploreTab === 'string' ? args.exploreTab : 'top',
          exploreQuery: typeof args.exploreQuery === 'string' ? args.exploreQuery : '',
        });
        return okResult(
          JSON.stringify({ queued: true, chromeConnected: bridge.getChromeState().connected, command: cmd }, null, 2),
          { command: cmd },
        );
      }

      case 'export_midjourney_item': {
        const ids = Array.isArray(args.ids) ? args.ids.map(String) : [];
        const workspaceRoot = String(args.workspaceRoot || '').trim();
        if (ids.length === 0 || !workspaceRoot) return errResult('请提供 ids 和 workspaceRoot。');
        const results = [];
        for (const id of ids) {
          const item = store.getItemById(id);
          if (!item) continue;
          results.push(
            exportItemToDirectory(item, {
              workspaceRoot,
              category: typeof args.category === 'string' ? args.category : undefined,
              subDir: typeof args.subDir === 'string' ? args.subDir : undefined,
            }),
          );
        }
        return okResult(JSON.stringify({ exported: results.length, results }, null, 2), { results });
      }

      // --- App-only handlers ---
      case 'app_get_bootstrap': {
        const payload = buildBootstrap();
        return okResult('ok', payload as unknown as Record<string, unknown>);
      }

      case 'app_get_revision': {
        const st = bridge.getStatus();
        return okResult('ok', {
          revision: store.getRevision(),
          total: store.getAllItems().length,
          bridgeRunning: st.running,
          bridgeRole: st.role,
          chrome: st.chrome,
        });
      }

      case 'app_get_thumbs': {
        const ids = Array.isArray(args.ids) ? args.ids.map(String).slice(0, 40) : [];
        const thumbs: Record<string, string> = {};
        let totalBytes = 0;
        const maxPayloadBytes = 680 * 1024;
        for (const id of ids) {
          const res = store.readImageDataUrl(id, 'thumb');
          if (!res) continue;
          if (totalBytes > 0 && totalBytes + res.dataUrl.length > maxPayloadBytes) break;
          thumbs[id] = res.dataUrl;
          totalBytes += res.dataUrl.length;
        }
        return okResult('ok', { thumbs });
      }

      case 'app_get_image': {
        const id = String(args.id || '');
        const res = store.readImageDataUrl(id, 'full');
        if (!res) return errResult('本地图片文件不存在');
        return okResult('ok', { id, dataUrl: res.dataUrl, mimeType: res.mimeType, bytes: res.bytes });
      }

      case 'app_capture_manual': {
        const input: CaptureItemInput = {
          title: typeof args.title === 'string' ? args.title : undefined,
          prompt: typeof args.prompt === 'string' ? args.prompt : undefined,
          author: typeof args.author === 'string' ? args.author : undefined,
          sourceUrl: typeof args.sourceUrl === 'string' ? args.sourceUrl : undefined,
          sourceTab: 'manual',
          imageUrl: typeof args.imageUrl === 'string' ? args.imageUrl : undefined,
          imageDataUrl: typeof args.imageDataUrl === 'string' ? args.imageDataUrl : undefined,
          thumbDataUrl: typeof args.thumbDataUrl === 'string' ? args.thumbDataUrl : undefined,
          width: typeof args.width === 'number' ? args.width : undefined,
          height: typeof args.height === 'number' ? args.height : undefined,
          palette: Array.isArray(args.palette) ? (args.palette as PaletteSwatch[]) : undefined,
          collectionId: typeof args.collectionId === 'string' ? args.collectionId : undefined,
          moodboardId: typeof args.moodboardId === 'string' ? args.moodboardId : undefined,
          tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
          notes: typeof args.notes === 'string' ? args.notes : undefined,
        };
        const { item, created } = store.captureItem(input);
        return okResult('ok', { item, created, bootstrap: buildBootstrap() });
      }

      case 'app_update_item': {
        const id = String(args.id || '');
        const updated = store.updateItem(id, {
          title: typeof args.title === 'string' ? args.title : undefined,
          prompt: typeof args.prompt === 'string' ? args.prompt : undefined,
          collectionId: args.collectionId === null ? null : typeof args.collectionId === 'string' ? args.collectionId : undefined,
          moodboardId: args.moodboardId === null ? null : typeof args.moodboardId === 'string' ? args.moodboardId : undefined,
          tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
          notes: typeof args.notes === 'string' ? args.notes : undefined,
          starred: typeof args.starred === 'boolean' ? args.starred : undefined,
          palette: Array.isArray(args.palette) ? (args.palette as PaletteSwatch[]) : undefined,
          width: typeof args.width === 'number' ? args.width : undefined,
          height: typeof args.height === 'number' ? args.height : undefined,
        });
        if (!updated) return errResult('未找到要更新的作品');
        return okResult('ok', {
          item: updated,
          moodboards: store.getMoodboards(),
          allTags: store.getAllTags(),
          stats: store.getStats(),
          revision: store.getRevision(),
        });
      }

      case 'app_delete_items': {
        const ids = Array.isArray(args.ids) ? args.ids.map(String) : [];
        const res = store.deleteItems(ids);
        return okResult('ok', { ...res, bootstrap: buildBootstrap() });
      }

      case 'app_manage_collection': {
        const action = String(args.action || '');
        if (action === 'create') {
          const col = store.createCollection(String(args.name || ''), typeof args.color === 'string' ? args.color : undefined);
          return okResult('ok', { collection: col, collections: store.getCollections(), stats: store.getStats() });
        }
        if (action === 'rename') {
          const col = store.renameCollection(
            String(args.id || ''),
            String(args.name || ''),
            typeof args.color === 'string' ? args.color : undefined,
          );
          if (!col) return errResult('分组不存在');
          return okResult('ok', { collection: col, collections: store.getCollections() });
        }
        if (action === 'delete') {
          store.deleteCollection(String(args.id || ''));
          return okResult('ok', { collections: store.getCollections(), items: store.getAllItems(), stats: store.getStats() });
        }
        return errResult(`不支持的分组操作：${action}`);
      }

      case 'app_manage_moodboard': {
        const action = String(args.action || '');
        if (action === 'create') {
          const mb = store.createMoodboard({
            name: String(args.name || ''),
            description: typeof args.description === 'string' ? args.description : undefined,
            mjCode: typeof args.mjCode === 'string' ? args.mjCode : undefined,
            sourceUrl: typeof args.sourceUrl === 'string' ? args.sourceUrl : undefined,
            itemIds: Array.isArray(args.itemIds) ? args.itemIds.map(String) : undefined,
            tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
          });
          return okResult('ok', { moodboard: mb, bootstrap: buildBootstrap() });
        }
        if (action === 'update') {
          const mb = store.updateMoodboard(String(args.id || ''), {
            name: typeof args.name === 'string' ? args.name : undefined,
            description: typeof args.description === 'string' ? args.description : undefined,
            mjCode: args.mjCode === null ? null : typeof args.mjCode === 'string' ? args.mjCode : undefined,
            sourceUrl: args.sourceUrl === null ? null : typeof args.sourceUrl === 'string' ? args.sourceUrl : undefined,
            itemIds: Array.isArray(args.itemIds) ? args.itemIds.map(String) : undefined,
            tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
          });
          if (!mb) return errResult('Moodboard 不存在');
          return okResult('ok', { moodboard: mb, bootstrap: buildBootstrap() });
        }
        if (action === 'add_items') {
          const mb = store.addItemsToMoodboard(
            String(args.id || ''),
            Array.isArray(args.itemIds) ? args.itemIds.map(String) : [],
          );
          if (!mb) return errResult('Moodboard 不存在');
          return okResult('ok', { moodboard: mb, bootstrap: buildBootstrap() });
        }
        if (action === 'remove_item') {
          const mb = store.removeItemFromMoodboard(String(args.id || ''), String(args.itemId || ''));
          if (!mb) return errResult('Moodboard 不存在');
          return okResult('ok', { moodboard: mb, bootstrap: buildBootstrap() });
        }
        if (action === 'delete') {
          store.deleteMoodboard(String(args.id || ''));
          return okResult('ok', { bootstrap: buildBootstrap() });
        }
        return errResult(`不支持的情绪板操作：${action}`);
      }

      case 'app_export_moodboard': {
        const mbId = String(args.moodboardId || '');
        const workspaceRoot = String(args.workspaceRoot || '').trim();
        const mb = store.getMoodboardById(mbId);
        if (!mb) return errResult('情绪板不存在');
        if (!workspaceRoot) return errResult('请先指定目标工作区路径');
        store.setSavedWorkspaceRoot(workspaceRoot);
        const members = mb.itemIds
          .map((id) => store.getItemById(id))
          .filter((x): x is MidjourneyItem => Boolean(x));
        const res = exportMoodboardToDirectory(mb, members, {
          workspaceRoot,
          category: typeof args.category === 'string' ? args.category : undefined,
          subDir: typeof args.subDir === 'string' ? args.subDir : undefined,
        });
        return okResult('ok', {
          ...res,
          workspace: detectWorkspaceTarget(workspaceRoot, PLUGIN_ROOT),
        });
      }

      case 'app_submit_generation': {
        const rawDraft = (args.draft || {}) as Partial<ImagineDraftParams>;
        const draft: ImagineDraftParams = {
          ...defaultImagineDraft(),
          ...rawDraft,
          moodboardIds: Array.isArray(rawDraft.moodboardIds) ? rawDraft.moodboardIds.map(String) : [],
          personalizeCodes: Array.isArray(rawDraft.personalizeCodes) ? rawDraft.personalizeCodes.map(String) : [],
          refs: Array.isArray(rawDraft.refs) ? rawDraft.refs : [],
        };
        const job = store.createGenerationJob(draft);
        return okResult('ok', { job, bootstrap: buildBootstrap() });
      }

      case 'app_retry_generation': {
        const job = store.retryGenerationJob(String(args.id || ''));
        if (!job) return errResult('任务不存在');
        return okResult('ok', { job, bootstrap: buildBootstrap() });
      }

      case 'app_delete_generation': {
        store.deleteGenerationJob(String(args.id || ''));
        return okResult('ok', { bootstrap: buildBootstrap() });
      }

      case 'app_export_items': {
        const ids = Array.isArray(args.ids) ? args.ids.map(String) : [];
        const workspaceRoot = String(args.workspaceRoot || '').trim();
        if (!workspaceRoot) return errResult('请先指定目标工作区路径');
        store.setSavedWorkspaceRoot(workspaceRoot);
        const results = [];
        for (const id of ids) {
          const item = store.getItemById(id);
          if (!item) continue;
          results.push(
            exportItemToDirectory(item, {
              workspaceRoot,
              category: typeof args.category === 'string' ? args.category : undefined,
              subDir: typeof args.subDir === 'string' ? args.subDir : undefined,
            }),
          );
        }
        return okResult('ok', {
          exported: results.length,
          results,
          workspace: detectWorkspaceTarget(workspaceRoot, PLUGIN_ROOT),
        });
      }

      case 'app_set_workspace_root': {
        const workspaceRoot = String(args.workspaceRoot || '').trim();
        const target = detectWorkspaceTarget(workspaceRoot, PLUGIN_ROOT);
        if (!target) return errResult(`目录不存在或不可访问：${workspaceRoot}`);
        store.setSavedWorkspaceRoot(target.workspaceRoot);
        return okResult('ok', { workspace: target });
      }

      case 'app_trigger_web_sync': {
        const target = String(args.target || 'workspace');
        const map: Record<string, BridgeCommandType> = {
          workspace: 'SYNC_WEB_WORKSPACE',
          explore: 'SYNC_EXPLORE_FEED',
          creations: 'SYNC_MY_CREATIONS',
          moodboards: 'SYNC_WEB_MOODBOARDS',
        };
        const cmd = store.enqueueCommand(map[target] || 'SYNC_WEB_WORKSPACE', {
          exploreTab: typeof args.exploreTab === 'string' ? args.exploreTab : 'top',
          exploreQuery: typeof args.exploreQuery === 'string' ? args.exploreQuery : '',
        });
        return okResult('ok', { command: cmd, bootstrap: buildBootstrap() });
      }

      case 'app_save_web_feed_item': {
        const saved = store.saveWebFeedItemToLibrary(String(args.jobId || ''), Number(args.imageIndex) || 0, {
          collectionId: typeof args.collectionId === 'string' ? args.collectionId : undefined,
          moodboardId: typeof args.moodboardId === 'string' ? args.moodboardId : undefined,
        });
        if (!saved) return errResult('未在实时流中找到该作品');
        return okResult('ok', { item: saved, bootstrap: buildBootstrap() });
      }

      case 'app_run_job_action': {
        const jobId = String(args.jobId || '').trim();
        const action = String(args.action || '') as JobActionKind;
        if (!jobId || !action) return errResult('缺少 jobId 或 action');
        const resAction = store.enqueueJobAction({
          jobId,
          imageIndex: typeof args.imageIndex === 'number' ? args.imageIndex : 0,
          action,
          sourceItemId: typeof args.sourceItemId === 'string' ? args.sourceItemId : undefined,
        });
        return okResult('ok', { ...resAction, bootstrap: buildBootstrap() });
      }

      case 'app_rotate_bridge_token': {
        store.rotateBridgeToken();
        syncExtensionLocalConfig();
        return okResult('ok', { bridge: bridge.getStatus() });
      }

      default:
        return errResult(`未知工具：${name}`);
    }
  } catch (err) {
    return errResult(err instanceof Error ? err.message : String(err));
  }
});

async function main(): Promise<void> {
  syncExtensionLocalConfig();
  await bridge.start();
  const transport = new StdioServerTransport();
  await server.connect(transport);

  const shutdown = async () => {
    await bridge.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void main();
