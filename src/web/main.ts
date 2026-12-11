import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import {
  COLOR_FAMILY_META,
  COLOR_FAMILY_ORDER,
} from '../shared/colorUtils.js';
import { DEFAULT_AVAILABLE_MODELS, defaultImagineDraft } from '../shared/mjParser.js';
import type {
  AspectCategory,
  BootstrapPayload,
  BridgeCommand,
  BridgeStatus,
  ChromeLiveState,
  Collection,
  ColorFamily,
  GenerationJob,
  ImagineDraftParams,
  ImagineRefSlot,
  JobActionKind,
  LibraryFilters,
  LibraryStats,
  MidjourneyItem,
  MjParams,
  Moodboard,
  StudioTab,
  WebAccountSnapshot,
  WebExploreFeedItem,
  WorkspaceExportTarget,
} from '../shared/types.js';
import { analyzeImageDataUrl, extractPaletteOnly } from './colorExtract.js';
import { renderCreateView } from './createView.js';
import { renderMoodboardsView } from './moodboardsView.js';

const app = new App({ name: 'Midjourney Explore', version: '3.1.0' }, {});

let canMessage = false;
let canUpdateContext = false;
let canOpenLinks = false;

let activeTab: StudioTab = 'explore';
let exploreSubTab: 'live' | 'saved' = 'live';
let activeMoodboardId: string | null = null;
let items: MidjourneyItem[] = [];
let collections: Collection[] = [];
let moodboards: Moodboard[] = [];
let generations: GenerationJob[] = [];
let webFeed: WebExploreFeedItem[] = [];
let webFeedTab = 'top';
let webFeedSyncedAt: string | undefined;
let webAccount: WebAccountSnapshot = { availableModels: [...DEFAULT_AVAILABLE_MODELS], defaultVersion: '9' };
let recentCommands: BridgeCommand[] = [];
let dismissedCmdId = '';
let allTags: string[] = [];
let stats: LibraryStats = {
  total: 0,
  starred: 0,
  withSref: 0,
  collections: 0,
  moodboards: 0,
  generations: 0,
  byColorFamily: {
    red: 0,
    orange: 0,
    yellow: 0,
    green: 0,
    cyan: 0,
    blue: 0,
    purple: 0,
    pink: 0,
    neutral: 0,
  },
};
let bridge: BridgeStatus = {
  running: false,
  role: 'stopped',
  host: '127.0.0.1',
  port: 47821,
  token: '',
  extensionDir: '',
  revision: 0,
  chrome: { connected: false, hasMidjourneyTab: false },
};
let workspace: WorkspaceExportTarget | null = null;
let knownRevision = 0;

const imagineDraft: ImagineDraftParams = defaultImagineDraft();

const filters: LibraryFilters = {
  query: '',
  collectionId: '',
  tag: '',
  colorFamily: '',
  aspectCategory: '',
  hasSref: false,
  sref: '',
  starredOnly: false,
  sortBy: 'newest',
};

const selectedIds = new Set<string>();
let activeDetailId: string | null = null;
const thumbCache = new Map<string, string>();
const fullImageCache = new Map<string, string>();
const pendingThumbIds = new Set<string>();
const paletteAttempted = new Set<string>();
let thumbLoaderBusy = false;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const elStatSummary = $<HTMLSpanElement>('stat-summary');
const elBridgeDot = $<HTMLSpanElement>('bridge-dot');
const elBridgeLabel = $<HTMLSpanElement>('bridge-label');
const elTabBadgeCreate = $<HTMLSpanElement>('tab-badge-create');
const elTabBadgeExplore = $<HTMLSpanElement>('tab-badge-explore');
const elTabBadgeMoodboards = $<HTMLSpanElement>('tab-badge-moodboards');
const elViewCreate = $<HTMLElement>('view-create');
const elViewExplore = $<HTMLElement>('view-explore');
const elViewMoodboards = $<HTMLElement>('view-moodboards');
const elCreateRoot = $<HTMLDivElement>('create-root');
const elMoodboardsRoot = $<HTMLDivElement>('moodboards-root');
const elCmdBanner = $<HTMLDivElement>('cmd-banner');
const elCmdBannerText = $<HTMLSpanElement>('cmd-banner-text');
const elCmdBannerOpen = $<HTMLButtonElement>('cmd-banner-open');
const elBadgeWebFeed = $<HTMLSpanElement>('badge-web-feed');
const elBadgeSavedLib = $<HTMLSpanElement>('badge-saved-lib');
const elLiveControls = $<HTMLDivElement>('live-explore-controls');
const elLiveFeedStage = $<HTMLElement>('live-feed-stage');
const elLiveFeedGrid = $<HTMLDivElement>('live-feed-grid');
const elLiveFeedEmpty = $<HTMLDivElement>('live-feed-empty');
const elWebExploreSearch = $<HTMLInputElement>('web-explore-search');
const elSavedLibWrap = $<HTMLDivElement>('saved-lib-wrap');
const elSearchInput = $<HTMLInputElement>('search-input');
const elAspectSelect = $<HTMLSelectElement>('aspect-select');
const elTagSelect = $<HTMLSelectElement>('tag-select');
const elSortSelect = $<HTMLSelectElement>('sort-select');
const elBtnReset = $<HTMLButtonElement>('btn-reset-filters');
const elCollectionChips = $<HTMLDivElement>('collection-chips');
const elColorChips = $<HTMLDivElement>('color-chips');
const elMasonry = $<HTMLDivElement>('masonry-grid');
const elEmpty = $<HTMLDivElement>('empty-state');
const elDropCurtain = $<HTMLDivElement>('drop-curtain');
const elDropTitle = $<HTMLDivElement>('drop-title');
const elBatchBar = $<HTMLDivElement>('batch-bar');
const elBatchCount = $<HTMLSpanElement>('batch-count');
const elBtnBatchCompare = $<HTMLButtonElement>('btn-batch-compare');
const elBtnBatchContext = $<HTMLButtonElement>('btn-batch-context');
const elBtnBatchChatCompare = $<HTMLButtonElement>('btn-batch-chat-compare');
const elDetailDrawer = $<HTMLElement>('detail-drawer');
const elDetailBody = $<HTMLDivElement>('detail-body');
const elDetailStar = $<HTMLButtonElement>('btn-detail-star');
const elDetailMetaBadge = $<HTMLSpanElement>('detail-meta-badge');
const elDetailOpenMj = $<HTMLButtonElement>('btn-detail-open-mj');
const elModalOverlay = $<HTMLDivElement>('modal-overlay');
const elModalDialog = $<HTMLDivElement>('modal-dialog');
const elModalTitle = $<HTMLHeadingElement>('modal-title');
const elModalBody = $<HTMLDivElement>('modal-body');
const elToastContainer = $<HTMLDivElement>('toast-container');

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toast(msg: string, kind: 'info' | 'success' | 'error' = 'info'): void {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  elToastContainer.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

async function copyText(text: string, label = '已复制'): Promise<void> {
  if (!text) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      toast(label, 'success');
      return;
    }
  } catch {
    // fallback below
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    toast(label, 'success');
  } catch {
    toast('复制失败，请手动选中复制', 'error');
  } finally {
    ta.remove();
  }
}

async function openExternalUrl(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return;
  try {
    if (canOpenLinks) {
      await app.openLink({ url });
      return;
    }
  } catch {
    // fallback
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

async function callServer<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = await app.callServerTool({ name, arguments: args });
  if (res.isError) {
    const first = res.content?.[0];
    const msg = first && 'text' in first ? first.text : '操作失败';
    throw new Error(msg);
  }
  return (res.structuredContent ?? {}) as T;
}

function setActiveTab(tab: StudioTab): void {
  activeTab = tab;
  document.querySelectorAll<HTMLButtonElement>('[data-studio-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.studioTab === tab);
  });
  elViewCreate.classList.toggle('hidden', tab !== 'create');
  elViewExplore.classList.toggle('hidden', tab !== 'explore');
  elViewMoodboards.classList.toggle('hidden', tab !== 'moodboards');

  if (tab !== 'explore') {
    elBatchBar.classList.add('hidden');
  } else {
    renderBatchBar();
  }
  renderActiveView();
}

function formatParamBadges(params: MjParams): Array<{ label: string; copy: string; highlight?: boolean }> {
  const list: Array<{ label: string; copy: string; highlight?: boolean }> = [];
  for (const s of params.sref) list.push({ label: `--sref ${s}`, copy: `--sref ${s}`, highlight: true });
  for (const p of params.profile) list.push({ label: `--p ${p}`, copy: `--p ${p}`, highlight: true });
  if (params.ar) list.push({ label: `--ar ${params.ar}`, copy: `--ar ${params.ar}` });
  if (params.version) list.push({ label: `--v ${params.version}`, copy: `--v ${params.version}` });
  if (params.niji) list.push({ label: `--niji ${params.niji}`, copy: `--niji ${params.niji}` });
  if (params.raw) list.push({ label: '--raw', copy: '--raw' });
  if (params.style && params.style !== 'raw') list.push({ label: `--style ${params.style}`, copy: `--style ${params.style}` });
  if (params.stylize) list.push({ label: `--s ${params.stylize}`, copy: `--s ${params.stylize}` });
  if (params.chaos) list.push({ label: `--c ${params.chaos}`, copy: `--c ${params.chaos}` });
  if (params.weird) list.push({ label: `--w ${params.weird}`, copy: `--w ${params.weird}` });
  if (params.quality) list.push({ label: `--q ${params.quality}`, copy: `--q ${params.quality}` });
  if (params.seed) list.push({ label: `--seed ${params.seed}`, copy: `--seed ${params.seed}` });
  if (params.tile) list.push({ label: '--tile', copy: '--tile' });
  if (params.draft) list.push({ label: '--draft', copy: '--draft' });
  if (params.thinking) list.push({ label: '--thinking', copy: '--thinking', highlight: true });
  if (params.speed) list.push({ label: `--${params.speed}`, copy: `--${params.speed}` });
  for (const o of params.oref) list.push({ label: `--oref ${o}`, copy: `--oref ${o}` });
  for (const c of params.cref) list.push({ label: `--cref ${c}`, copy: `--cref ${c}` });
  if (params.no) list.push({ label: `--no ${params.no}`, copy: `--no ${params.no}` });
  for (const extra of params.other) {
    const val = extra.value && extra.value !== 'true' ? ` ${extra.value}` : '';
    list.push({ label: `--${extra.flag}${val}`, copy: `--${extra.flag}${val}` });
  }
  return list;
}

function getFilteredItems(): MidjourneyItem[] {
  let list = [...items];
  if (filters.starredOnly) list = list.filter((it) => it.starred);
  if (filters.hasSref) list = list.filter((it) => it.params.sref.length > 0);
  if (filters.collectionId) {
    if (filters.collectionId === '__uncategorized__') list = list.filter((it) => !it.collectionId);
    else list = list.filter((it) => it.collectionId === filters.collectionId);
  }
  if (filters.tag) {
    const t = filters.tag.toLowerCase();
    list = list.filter((it) => it.tags.some((x) => x.toLowerCase() === t));
  }
  if (filters.colorFamily) {
    list = list.filter((it) => it.colorFamilies.includes(filters.colorFamily as ColorFamily));
  }
  if (filters.aspectCategory) list = list.filter((it) => it.aspectCategory === filters.aspectCategory);
  if (filters.sref) {
    const needle = filters.sref.toLowerCase();
    list = list.filter((it) => it.params.sref.some((s) => s.toLowerCase().includes(needle)));
  }
  if (filters.query && filters.query.trim()) {
    const tokens = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    list = list.filter((it) => {
      const hay = [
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
      ]
        .join(' ')
        .toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }

  if (filters.sortBy === 'oldest') list.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
  else if (filters.sortBy === 'title') list.sort((a, b) => a.title.localeCompare(b.title));
  else list.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  return list;
}

function hasActiveFilters(): boolean {
  return Boolean(
    filters.query ||
      filters.collectionId ||
      filters.tag ||
      filters.colorFamily ||
      filters.aspectCategory ||
      filters.hasSref ||
      filters.sref ||
      filters.starredOnly,
  );
}

function applyBootstrap(payload: BootstrapPayload): void {
  knownRevision = payload.revision;
  items = payload.items || [];
  collections = payload.collections || [];
  moodboards = payload.moodboards || [];
  generations = payload.generations || [];
  webFeed = payload.webFeed || [];
  webFeedTab = payload.webFeedTab || webFeedTab;
  webFeedSyncedAt = payload.webFeedSyncedAt;
  if (payload.webAccount) webAccount = payload.webAccount;
  recentCommands = payload.recentCommands || [];
  allTags = payload.allTags || [];
  stats = payload.stats || stats;
  bridge = payload.bridge || bridge;
  workspace = payload.workspace ?? workspace;

  if (payload.initialFilter && Object.keys(payload.initialFilter).length > 0) {
    exploreSubTab = 'saved';
    Object.assign(filters, payload.initialFilter);
    syncFilterInputsFromState();
  }
  if (payload.prefillPrompt) {
    imagineDraft.prompt = payload.prefillPrompt;
  }
  if (payload.initialMoodboardId) {
    activeMoodboardId = payload.initialMoodboardId;
  }

  const existingSet = new Set(items.map((it) => it.id));
  for (const id of Array.from(selectedIds)) {
    if (!existingSet.has(id)) selectedIds.delete(id);
  }
  if (activeDetailId && !existingSet.has(activeDetailId)) closeDetail();

  if (payload.initialTab) {
    setActiveTab(payload.initialTab);
  } else {
    renderAll();
  }

  if (payload.initialSelectedId && existingSet.has(payload.initialSelectedId)) {
    void openDetail(payload.initialSelectedId);
  }
}

function syncFilterInputsFromState(): void {
  elSearchInput.value = filters.query || '';
  elAspectSelect.value = filters.aspectCategory || '';
  elSortSelect.value = filters.sortBy || 'newest';
}

function renderCommandBanner(): void {
  const latest = recentCommands[0];
  if (!latest || latest.id === dismissedCmdId) {
    elCmdBanner.classList.add('hidden');
    return;
  }
  const ageMs = Date.now() - new Date(latest.updatedAt).getTime();
  if (latest.status === 'completed' && ageMs > 12_000) {
    elCmdBanner.classList.add('hidden');
    return;
  }
  elCmdBanner.classList.remove('hidden');
  const isWarn = latest.status === 'needs_login' || latest.status === 'failed';
  elCmdBanner.classList.toggle('warn', isWarn);
  const prefix =
    latest.status === 'pending'
      ? '⏳ 指令已排队：'
      : latest.status === 'running'
        ? '🔄 Chrome 执行中：'
        : latest.status === 'completed'
          ? '✓ '
          : '⚠ ';
  elCmdBannerText.textContent = `${prefix}${latest.message || latest.type}`;
  elCmdBannerOpen.classList.toggle('hidden', !isWarn);
}

function renderTopbar(): void {
  const acct = webAccount.username ? `@${webAccount.username} · ` : '';
  elStatSummary.textContent = `${acct}${stats.total} 收藏 · ${stats.moodboards} 情绪板 · ${stats.generations} 生图`;
  elTabBadgeExplore.textContent = String(webFeed.length > 0 ? webFeed.length : stats.total);
  elTabBadgeMoodboards.textContent = String(stats.moodboards);
  elBadgeWebFeed.textContent = String(webFeed.length);
  elBadgeSavedLib.textContent = String(stats.total);

  const activeJobs = generations.filter(
    (g) => g.status === 'queued' || g.status === 'dispatched' || g.status === 'running',
  ).length;
  elTabBadgeCreate.textContent = String(activeJobs || generations.length);
  elTabBadgeCreate.classList.toggle('hidden', generations.length === 0);

  const chromeLive = Boolean(bridge.chrome?.connected);
  elBridgeDot.className = `status-dot ${chromeLive ? 'online' : bridge.running ? 'chrome-live' : ''}`;
  elBridgeLabel.textContent = chromeLive
    ? bridge.chrome.hasMidjourneyTab
      ? 'Chrome 已连线'
      : '扩展在线'
    : bridge.running
      ? `同步桥 :${bridge.port}`
      : '配置扩展';
  renderCommandBanner();
}

function setExploreSubTab(sub: 'live' | 'saved'): void {
  exploreSubTab = sub;
  document.querySelectorAll<HTMLButtonElement>('[data-explore-sub]').forEach((b) => {
    b.classList.toggle('active', b.dataset.exploreSub === sub);
  });
  elLiveControls.classList.toggle('hidden', sub !== 'live');
  elLiveFeedStage.classList.toggle('hidden', sub !== 'live');
  elSavedLibWrap.classList.toggle('hidden', sub !== 'saved');
  renderActiveView();
}

async function triggerWebSync(
  target: 'workspace' | 'explore' | 'creations' | 'moodboards',
  exploreTab = webFeedTab,
  exploreQuery = '',
): Promise<void> {
  try {
    dismissedCmdId = '';
    const res = await callServer<{ bootstrap?: BootstrapPayload }>('app_trigger_web_sync', {
      target,
      exploreTab,
      exploreQuery,
    });
    if (res.bootstrap) applyBootstrap(res.bootstrap);
    toast(
      bridge.chrome?.connected
        ? '已向 Chrome 扩展发送实时读取指令，数据马上回传…'
        : '指令已排队！请在 Chrome 刷新扩展并保持 alpha.midjourney.com 登录',
      'success',
    );
  } catch (err) {
    toast(err instanceof Error ? err.message : '同步请求失败', 'error');
  }
}

async function triggerJobAction(
  jobId: string,
  imageIndex: number,
  action: JobActionKind,
  sourceItemId?: string,
): Promise<void> {
  try {
    dismissedCmdId = '';
    const res = await callServer<{ bootstrap?: BootstrapPayload }>('app_run_job_action', {
      jobId,
      imageIndex,
      action,
      sourceItemId,
    });
    if (res.bootstrap) applyBootstrap(res.bootstrap);
    toast('已向 Midjourney 网页端下发后处理指令，结果将自动回传到「生图」页！', 'success');
  } catch (err) {
    toast(err instanceof Error ? err.message : '执行失败', 'error');
  }
}

function renderLiveWebFeed(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-feed-tab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.feedTab === webFeedTab);
  });

  if (webFeed.length === 0) {
    elLiveFeedGrid.innerHTML = '';
    elLiveFeedEmpty.classList.remove('hidden');
    elLiveFeedEmpty.innerHTML = `
      <h3>直接从 Midjourney 网页端读取实时 Explore 作品流</h3>
      <p>点击下方按钮，插件将通过你本机已登录的 Chrome 扩展直接读取 <code>alpha.midjourney.com/explore?tab=${esc(webFeedTab)}</code> 的最新作品流、Prompt 与 <code>--sref</code> 参数并渲染在这里，支持一键复刻生图或收入永久收藏库。</p>
      <div class="empty-actions">
        <button class="action-btn primary" id="live-empty-pull">🔄 立即读取网页端 Explore (${esc(webFeedTab)})</button>
        <button class="action-btn" id="live-empty-all">⚡ 一键全量读取网页端（Explore + 我的出图 + Moodboards）</button>
        <button class="action-btn" id="live-empty-bridge">检查 Chrome 扩展连接</button>
      </div>
    `;
    document.getElementById('live-empty-pull')?.addEventListener('click', () =>
      void triggerWebSync('explore', webFeedTab, elWebExploreSearch.value.trim()),
    );
    document.getElementById('live-empty-all')?.addEventListener('click', () =>
      void triggerWebSync('workspace', webFeedTab, elWebExploreSearch.value.trim()),
    );
    document.getElementById('live-empty-bridge')?.addEventListener('click', () => openBridgeModal());
    return;
  }

  elLiveFeedEmpty.classList.add('hidden');
  elLiveFeedGrid.innerHTML = webFeed
    .map((f, idx) => {
      const badges: string[] = [];
      if (f.params.sref.length > 0) {
        badges.push(`<span class="mini-tag sref" data-copy="--sref ${esc(f.params.sref[0])}">--sref ${esc(f.params.sref[0])}</span>`);
      }
      if (f.params.ar) badges.push(`<span class="mini-tag">${esc(f.params.ar)}</span>`);
      if (f.author) badges.push(`<span class="mini-tag">@${esc(f.author)}</span>`);

      return `
        <article class="card" data-feed-idx="${idx}">
          <div class="card-media">
            ${
              f.thumbDataUrl
                ? `<img src="${f.thumbDataUrl}" alt="${esc(f.title)}" loading="lazy" />`
                : `<div class="card-placeholder">无预览图</div>`
            }
            <div class="card-overlay-top" style="opacity:1;">
              <button class="pill-btn ${f.savedItemId ? 'accent' : ''}" style="padding:3px 7px;font-size:11px;background:rgba(15,18,28,0.82);color:#fff;" data-feed-save="${idx}">
                ${f.savedItemId ? '✓ 已收藏' : '★ 收藏'}
              </button>
              <div class="card-mini-actions">
                <button class="card-mini-btn" data-feed-reuse="${idx}" title="复刻 Prompt 与参数去生图">✨</button>
                <button class="card-mini-btn" data-feed-sref="${idx}" title="挂载为风格参考 --sref">🎨</button>
                <button class="card-mini-btn" data-open-url="${esc(f.sourceUrl)}" title="在 Midjourney 网页查看">↗</button>
              </div>
            </div>
          </div>
          <div class="card-body">
            <div class="card-title">${esc(f.title)}</div>
            ${badges.length > 0 ? `<div class="card-badges">${badges.join('')}</div>` : ''}
          </div>
        </article>
      `;
    })
    .join('');
}

function renderActiveView(): void {
  renderTopbar();
  if (activeTab === 'create') {
    renderCreateWorkspace();
  } else if (activeTab === 'moodboards') {
    renderMoodboardsWorkspace();
  } else {
    if (exploreSubTab === 'live') {
      elBatchBar.classList.add('hidden');
      renderLiveWebFeed();
    } else {
      renderFilters();
      renderGallery();
      renderBatchBar();
    }
  }
}

function renderAll(): void {
  renderActiveView();
}

function renderCreateWorkspace(): void {
  renderCreateView({
    root: elCreateRoot,
    draft: imagineDraft,
    items: () => items,
    moodboards: () => moodboards,
    generations: () => generations,
    bridge: () => bridge,
    webAccount: () => webAccount,
    thumbCache,
    canMessage: () => canMessage,
    esc,
    onDraftChange: () => renderCreateWorkspace(),
    onSyncMyCreations: () => triggerWebSync('creations'),
    onRunJobAction: triggerJobAction,
    onUploadLocalRefFile: async (file, kind) => {
      try {
        const imageDataUrl = await readFileAsDataUrl(file);
        const analyzed = await analyzeImageDataUrl(imageDataUrl);
        const res = await callServer<{ item?: MidjourneyItem; bootstrap?: BootstrapPayload }>('app_capture_manual', {
          title: file.name.replace(/\.[^.]+$/, ''),
          imageDataUrl,
          thumbDataUrl: analyzed.thumbDataUrl,
          width: analyzed.width,
          height: analyzed.height,
          palette: analyzed.palette,
          tags: ['生图垫图'],
        });
        if (res.bootstrap) applyBootstrap(res.bootstrap);
        if (res.item) {
          imagineDraft.refs.push({
            id: `local-${Date.now()}`,
            kind,
            value: '',
            itemId: res.item.id,
            label: `本地上传: ${res.item.title}`,
            isLocalUpload: true,
          });
          renderCreateWorkspace();
          toast('已挂载本地图片（提交时由 Chrome 自动上传到 Midjourney 输入框）', 'success');
        }
      } catch (err) {
        toast(err instanceof Error ? err.message : '读取本地图片失败', 'error');
      }
    },
    onSubmitGeneration: async () => {
      try {
        const res = await callServer<{ job?: GenerationJob; bootstrap?: BootstrapPayload }>(
          'app_submit_generation',
          { draft: imagineDraft },
        );
        if (res.bootstrap) applyBootstrap(res.bootstrap);
        toast(
          bridge.chrome?.connected
            ? '已提交到 Chrome 扩展，正在填进 Midjourney 网页端生图…'
            : '已加入生图队列！请确保已加载扩展并打开 Chrome，扩展将自动提交',
          'success',
        );
      } catch (err) {
        toast(err instanceof Error ? err.message : '提交失败', 'error');
      }
    },
    onRetryGeneration: async (id) => {
      try {
        const res = await callServer<{ bootstrap?: BootstrapPayload }>('app_retry_generation', { id });
        if (res.bootstrap) applyBootstrap(res.bootstrap);
        toast('已重新入队等待 Chrome 提交', 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : '重试失败', 'error');
      }
    },
    onDeleteGeneration: async (id) => {
      try {
        const res = await callServer<{ bootstrap?: BootstrapPayload }>('app_delete_generation', { id });
        if (res.bootstrap) applyBootstrap(res.bootstrap);
      } catch (err) {
        toast(err instanceof Error ? err.message : '删除失败', 'error');
      }
    },
    onOpenRefPicker: (kind) => openLibraryPickerForRef(kind),
    onOpenAddRefUrl: (kind) => openManualRefModal(kind),
    onCopy: copyText,
    onOpenExternal: openExternalUrl,
    onOpenItemDetail: (id) => void openDetail(id),
    onRefinePromptInChat: async (composed) => {
      if (!canMessage) return;
      await app.sendMessage({
        role: 'user',
        content: [
          {
            type: 'text',
            text: `请帮我润色并扩展以下 Midjourney 生图提示词（保留其核心构图与风格意图，给出 2 个更电影感/高细节的英文优化版本，并保留关键参数）：\n\n${composed || imagineDraft.prompt}`,
          },
        ],
      });
      toast('已发送至对话润色', 'success');
    },
    onLoadDraftFromJob: (job) => {
      Object.assign(imagineDraft, JSON.parse(JSON.stringify(job.draft)));
      renderCreateWorkspace();
      toast('已载入该任务的参数配置', 'success');
    },
    onRequestThumbs: (ids) => void loadThumbsInBatches(ids),
  });
}

function renderMoodboardsWorkspace(): void {
  renderMoodboardsView({
    root: elMoodboardsRoot,
    moodboards: () => moodboards,
    items: () => items,
    activeMoodboardId: () => activeMoodboardId,
    thumbCache,
    canMessage: () => canMessage,
    esc,
    onSelectMoodboard: (id) => {
      activeMoodboardId = id;
      renderMoodboardsWorkspace();
    },
    onOpenCreateMoodboardModal: () => openCreateMoodboardModal(),
    onSyncWebMoodboards: () => triggerWebSync('moodboards'),
    onUpdateMoodboard: async (id, patch) => {
      try {
        const res = await callServer<{ bootstrap?: BootstrapPayload }>('app_manage_moodboard', {
          action: 'update',
          id,
          ...patch,
        });
        if (res.bootstrap) applyBootstrap(res.bootstrap);
        toast('情绪板已保存', 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : '保存失败', 'error');
      }
    },
    onDeleteMoodboard: async (id) => {
      try {
        const res = await callServer<{ bootstrap?: BootstrapPayload }>('app_manage_moodboard', {
          action: 'delete',
          id,
        });
        activeMoodboardId = null;
        if (res.bootstrap) applyBootstrap(res.bootstrap);
        toast('已删除情绪板（原参考图保留在灵感库）', 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : '删除失败', 'error');
      }
    },
    onRemoveItemFromMoodboard: async (moodboardId, itemId) => {
      try {
        const res = await callServer<{ bootstrap?: BootstrapPayload }>('app_manage_moodboard', {
          action: 'remove_item',
          id: moodboardId,
          itemId,
        });
        if (res.bootstrap) applyBootstrap(res.bootstrap);
      } catch (err) {
        toast(err instanceof Error ? err.message : '移除失败', 'error');
      }
    },
    onOpenAddItemsPicker: (mbId) => openLibraryPickerForMoodboard(mbId),
    onOpenUploadToMoodboard: (mbId) => openImportModal(undefined, mbId),
    onUseMoodboardInCreate: (mbId) => {
      if (!imagineDraft.moodboardIds.includes(mbId)) imagineDraft.moodboardIds.push(mbId);
      setActiveTab('create');
      toast('已将该情绪板挂载到生图工作台', 'success');
    },
    onExportMoodboard: (mbId) => openExportModal([], mbId),
    onSendMoodboardToChat: async (mb) => {
      if (!canMessage) return;
      const members = mb.itemIds
        .map((id) => items.find((x) => x.id === id))
        .filter((x): x is MidjourneyItem => Boolean(x));
      const lines = [
        `请基于以下 Midjourney Moodboard 情绪板（视觉风格圣经）帮我总结统一的画风、色彩、光影与镜头规范，或据此生成后续分镜/生图提示词：`,
        `情绪板名称：${mb.name}`,
        mb.mjCode ? `Midjourney Moodboard 参数：--p ${mb.mjCode}` : '',
        mb.description ? `风格说明：${mb.description}` : '',
        mb.palette.length ? `整板聚合主色调色卡：${mb.palette.map((s) => s.hex).join(', ')}` : '',
        `\n包含参考图（${members.length} 张）：`,
        ...members.map(
          (it, idx) =>
            `${idx + 1}. ${it.title}${it.imagePath ? `\n   本地路径: ${it.imagePath}` : ''}${it.prompt ? `\n   Prompt: ${it.prompt}` : ''}`,
        ),
      ];
      await app.sendMessage({ role: 'user', content: [{ type: 'text', text: lines.filter(Boolean).join('\n') }] });
      toast('已将整块情绪板发进对话', 'success');
    },
    onOpenItemDetail: (id) => void openDetail(id),
    onMountItemToCreate: (item, kind) => mountItemIntoCreate(item, kind),
    onCopy: copyText,
    onRequestThumbs: (ids) => void loadThumbsInBatches(ids),
  });
}

function mountItemIntoCreate(item: MidjourneyItem, kind: ImagineRefSlot['kind']): void {
  let value = '';
  let label = item.title;
  let isLocalUpload = false;

  if (kind === 'sref') {
    if (item.params.sref.length > 0) {
      value = item.params.sref[0];
      label = `--sref ${value}`;
    } else if (item.imageUrl) {
      value = item.imageUrl;
    } else if (item.imagePath) {
      isLocalUpload = true;
      label = `本地上传: ${item.title}`;
    }
  } else if (item.imageUrl) {
    value = item.imageUrl;
  } else if (item.imagePath) {
    isLocalUpload = true;
    label = `本地上传: ${item.title}`;
  }

  if (!value && !isLocalUpload) {
    toast('该条目既无网络图片 URL 也无本地原图，无法挂载', 'error');
    return;
  }

  if (!imagineDraft.refs.some((r) => r.kind === kind && ((value && r.value === value) || (isLocalUpload && r.itemId === item.id)))) {
    imagineDraft.refs.push({
      id: `ref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind,
      value,
      itemId: item.id,
      label,
      isLocalUpload,
    });
  }
  closeDetail();
  setActiveTab('create');
  toast(
    isLocalUpload
      ? '已挂载本地图片（提交时由 Chrome 自动上传至 Midjourney 网页端）'
      : `已挂载为${kind === 'sref' ? '风格参考 (--sref)' : kind === 'image' ? '垫图' : '主体参考'}`,
    'success',
  );
}

function reuseItemInCreate(item: MidjourneyItem): void {
  imagineDraft.prompt = item.cleanPrompt || item.prompt;
  if (item.params.ar) imagineDraft.ar = item.params.ar;
  if (item.params.niji) imagineDraft.version = `niji${item.params.niji}`;
  else if (item.params.version) imagineDraft.version = item.params.version;
  imagineDraft.raw = Boolean(item.params.raw);
  imagineDraft.thinking = Boolean(item.params.thinking);
  imagineDraft.tile = Boolean(item.params.tile);
  imagineDraft.draft = Boolean(item.params.draft);
  if (item.params.stylize && !Number.isNaN(Number(item.params.stylize))) {
    imagineDraft.stylize = Number(item.params.stylize);
  }
  if (item.params.chaos && !Number.isNaN(Number(item.params.chaos))) {
    imagineDraft.chaos = Number(item.params.chaos);
  }
  if (item.params.weird && !Number.isNaN(Number(item.params.weird))) {
    imagineDraft.weird = Number(item.params.weird);
  }
  if (item.params.no) imagineDraft.no = item.params.no;
  if (item.params.seed) imagineDraft.seed = item.params.seed;
  for (const s of item.params.sref) {
    if (!imagineDraft.refs.some((r) => r.kind === 'sref' && r.value === s)) {
      imagineDraft.refs.push({ id: `sref-${s}`, kind: 'sref', value: s, itemId: item.id, label: `--sref ${s}` });
    }
  }
  for (const p of item.params.profile) {
    const matchedMb = moodboards.find((m) => m.mjCode?.toLowerCase() === p.toLowerCase());
    if (matchedMb && !imagineDraft.moodboardIds.includes(matchedMb.id)) {
      imagineDraft.moodboardIds.push(matchedMb.id);
    } else if (!imagineDraft.personalizeCodes.includes(p)) {
      imagineDraft.personalizeCodes.push(p);
    }
  }
  closeDetail();
  setActiveTab('create');
  toast('已将该作品的 Prompt 与全部参数载入生图工作台', 'success');
}

/* ==================== Explore Filters & Masonry ==================== */

function renderFilters(): void {
  elBtnReset.classList.toggle('hidden', !hasActiveFilters());

  const currentTag = filters.tag || '';
  elTagSelect.innerHTML =
    `<option value="">全部标签 (${allTags.length})</option>` +
    allTags
      .map((t) => `<option value="${esc(t)}" ${t === currentTag ? 'selected' : ''}>#${esc(t)}</option>`)
      .join('');

  const countByCol = new Map<string, number>();
  let uncategorized = 0;
  for (const it of items) {
    if (it.collectionId) countByCol.set(it.collectionId, (countByCol.get(it.collectionId) || 0) + 1);
    else uncategorized++;
  }

  const chipHtml: string[] = [];
  const allActive = !filters.collectionId && !filters.starredOnly && !filters.hasSref;
  chipHtml.push(
    `<button class="chip-btn ${allActive ? 'active' : ''}" data-col-filter="all">全部 <span class="chip-count">${stats.total}</span></button>`,
  );
  chipHtml.push(
    `<button class="chip-btn ${filters.starredOnly ? 'active' : ''}" data-col-filter="__starred__">★ 星标 <span class="chip-count">${stats.starred}</span></button>`,
  );
  chipHtml.push(
    `<button class="chip-btn ${filters.hasSref ? 'active' : ''}" data-col-filter="__sref__">含 --sref <span class="chip-count">${stats.withSref}</span></button>`,
  );
  for (const col of collections) {
    const c = countByCol.get(col.id) || 0;
    const isAct = filters.collectionId === col.id;
    chipHtml.push(
      `<button class="chip-btn ${isAct ? 'active' : ''}" data-col-filter="${esc(col.id)}">` +
        `<span class="chip-dot" style="background:${esc(col.color || '#6366F1')}"></span>` +
        `${esc(col.name)} <span class="chip-count">${c}</span>` +
      `</button>`,
    );
  }
  if (uncategorized > 0) {
    chipHtml.push(
      `<button class="chip-btn ${filters.collectionId === '__uncategorized__' ? 'active' : ''}" data-col-filter="__uncategorized__">未分组 <span class="chip-count">${uncategorized}</span></button>`,
    );
  }
  elCollectionChips.innerHTML = chipHtml.join('');

  const colorHtml: string[] = [
    `<button class="chip-btn ${!filters.colorFamily ? 'active' : ''}" data-color-filter="">全部</button>`,
  ];
  for (const fam of COLOR_FAMILY_ORDER) {
    const meta = COLOR_FAMILY_META[fam];
    const cnt = stats.byColorFamily?.[fam] || 0;
    const act = filters.colorFamily === fam;
    colorHtml.push(
      `<button class="chip-btn ${act ? 'active' : ''}" data-color-filter="${fam}" title="按${meta.label}色系筛选">` +
        `<span class="chip-dot" style="background:${meta.dot}"></span>` +
        `${meta.label}${cnt > 0 ? ` <span class="chip-count">${cnt}</span>` : ''}` +
      `</button>`,
    );
  }
  elColorChips.innerHTML = colorHtml.join('');
}

function renderBatchBar(): void {
  const count = selectedIds.size;
  elBatchBar.classList.toggle('hidden', count === 0 || activeTab !== 'explore');
  if (count === 0) return;
  elBatchCount.textContent = `已选 ${count} 张`;
  elBtnBatchCompare.disabled = count < 2;
  elBtnBatchCompare.textContent = count >= 2 ? `并排对比 (${count})` : '选 ≥2 张对比';
  elBtnBatchContext.classList.toggle('hidden', !canUpdateContext);
  elBtnBatchChatCompare.classList.toggle('hidden', !canMessage);
}

function renderGallery(): void {
  const visible = getFilteredItems();

  if (visible.length === 0) {
    elMasonry.innerHTML = '';
    elEmpty.classList.remove('hidden');
    if (items.length === 0) {
      elEmpty.innerHTML = `
        <h3>你的 Midjourney 视觉参考库还是空的</h3>
        <p>前往 <strong>Explore Top</strong> 点卡片「+ 收进 Antigravity」，或直接切换到顶部「✨ 生图」「🎨 情绪板」开始创作与同步网页 Moodboards。</p>
        <div class="empty-actions">
          <button class="action-btn primary" id="empty-btn-create">✨ 立即去生图</button>
          <button class="action-btn" data-open-url="https://alpha.midjourney.com/explore?tab=top">前往 Explore Top ↗</button>
          <button class="action-btn" id="empty-btn-bridge">Chrome 扩展连接</button>
          <button class="action-btn" id="empty-btn-import">+ 手动导入 / 拖图</button>
        </div>
      `;
      document.getElementById('empty-btn-create')?.addEventListener('click', () => setActiveTab('create'));
      document.getElementById('empty-btn-bridge')?.addEventListener('click', () => openBridgeModal());
      document.getElementById('empty-btn-import')?.addEventListener('click', () => openImportModal());
    } else {
      elEmpty.innerHTML = `
        <h3>当前筛选条件下没有匹配的作品</h3>
        <p>共收藏了 ${items.length} 张作品，尝试放宽关键词、色系或分组筛选。</p>
        <div class="empty-actions">
          <button class="action-btn primary" id="empty-btn-reset">清空所有筛选</button>
        </div>
      `;
      document.getElementById('empty-btn-reset')?.addEventListener('click', () => resetFilters());
    }
    return;
  }

  elEmpty.classList.add('hidden');
  const toFetchThumbs: string[] = [];

  elMasonry.innerHTML = visible
    .map((it) => {
      const isSelected = selectedIds.has(it.id);
      const cachedSrc = thumbCache.get(it.id);
      if (!cachedSrc && (it.thumbPath || it.imagePath) && !pendingThumbIds.has(it.id)) {
        toFetchThumbs.push(it.id);
      }

      const paletteHtml =
        it.palette.length > 0
          ? `<div class="palette-bar">${it.palette
              .map((s) => `<span class="palette-seg" style="background:${esc(s.hex)}" title="${esc(s.hex)}"></span>`)
              .join('')}</div>`
          : '';

      const badges: string[] = [];
      if (it.params.sref.length > 0) {
        const srefVal = it.params.sref[0];
        badges.push(
          `<span class="mini-tag sref" data-copy="--sref ${esc(srefVal)}" title="点击复制 --sref ${esc(srefVal)}">--sref ${esc(srefVal)}</span>`,
        );
      }
      if (it.params.ar) badges.push(`<span class="mini-tag">${esc(it.params.ar)}</span>`);
      if (it.params.version) badges.push(`<span class="mini-tag">v${esc(it.params.version)}</span>`);
      else if (it.params.niji) badges.push(`<span class="mini-tag">niji ${esc(it.params.niji)}</span>`);
      if (it.sourceTab === 'create') badges.push(`<span class="mini-tag">生图</span>`);
      if (it.tags.length > 0) badges.push(`<span class="mini-tag">#${esc(it.tags[0])}</span>`);

      const mediaHtml = cachedSrc
        ? `<img src="${cachedSrc}" alt="${esc(it.title)}" loading="lazy" />`
        : it.thumbPath || it.imagePath
          ? `<div class="card-placeholder" data-thumb-slot="${esc(it.id)}">加载缩略图…</div>`
          : `<div class="card-placeholder">无本地图片（纯 Prompt 卡片）</div>`;

      return `
        <article class="card ${isSelected ? 'selected' : ''} ${it.starred ? 'has-star' : ''}" data-item-id="${esc(it.id)}">
          <div class="card-media">
            ${mediaHtml}
            <div class="card-overlay-top">
              <button class="card-check ${isSelected ? 'checked' : ''}" data-toggle-select="${esc(it.id)}" title="勾选多选 / 对比 / 入情绪板">${isSelected ? '✓' : ''}</button>
              <div class="card-mini-actions">
                <button class="card-mini-btn" data-reuse-create="${esc(it.id)}" title="复用参数去生图">✨</button>
                <button class="card-mini-btn" data-copy-prompt="${esc(it.id)}" title="复制完整 Prompt">⎘</button>
                <button class="card-mini-btn ${it.starred ? 'starred' : ''}" data-toggle-star="${esc(it.id)}" title="星标">${it.starred ? '★' : '☆'}</button>
              </div>
            </div>
          </div>
          ${paletteHtml}
          <div class="card-body">
            <div class="card-title">${esc(it.title)}</div>
            ${badges.length > 0 ? `<div class="card-badges">${badges.join('')}</div>` : ''}
          </div>
        </article>
      `;
    })
    .join('');

  if (toFetchThumbs.length > 0) void loadThumbsInBatches(toFetchThumbs);
}

async function loadThumbsInBatches(ids: string[]): Promise<void> {
  for (const id of ids) {
    if (!thumbCache.has(id)) pendingThumbIds.add(id);
  }
  if (thumbLoaderBusy) return;
  thumbLoaderBusy = true;

  try {
    let anyLoaded = false;
    while (pendingThumbIds.size > 0) {
      const batch = Array.from(pendingThumbIds).slice(0, 10);
      for (const id of batch) pendingThumbIds.delete(id);

      const res = await callServer<{ thumbs?: Record<string, string> }>('app_get_thumbs', { ids: batch });
      const thumbs = res.thumbs || {};
      for (const [id, src] of Object.entries(thumbs)) {
        thumbCache.set(id, src);
        anyLoaded = true;
        const slot = elMasonry.querySelector(`[data-thumb-slot="${CSS.escape(id)}"]`);
        if (slot) {
          const img = document.createElement('img');
          img.src = src;
          img.loading = 'lazy';
          img.alt = items.find((x) => x.id === id)?.title || '';
          slot.replaceWith(img);
        }
        void backfillPaletteIfNeeded(id, src);
      }
    }
    if (anyLoaded && activeTab !== 'explore') {
      renderActiveView();
    }
  } catch {
    // non-fatal
  } finally {
    thumbLoaderBusy = false;
  }
}

async function backfillPaletteIfNeeded(itemId: string, dataUrl: string): Promise<void> {
  if (paletteAttempted.has(itemId)) return;
  const item = items.find((x) => x.id === itemId);
  if (!item || (item.palette.length > 0 && item.width && item.height)) return;
  paletteAttempted.add(itemId);

  try {
    const { palette, width, height } = await extractPaletteOnly(dataUrl);
    if (palette.length === 0) return;
    const res = await callServer<{
      item?: MidjourneyItem;
      moodboards?: Moodboard[];
      stats?: LibraryStats;
      revision?: number;
    }>('app_update_item', {
      id: itemId,
      palette,
      ...(item.width ? {} : { width }),
      ...(item.height ? {} : { height }),
    });
    if (res.item) {
      const idx = items.findIndex((x) => x.id === itemId);
      if (idx >= 0) items[idx] = res.item;
      if (res.moodboards) moodboards = res.moodboards;
      if (res.stats) stats = res.stats;
      if (res.revision) knownRevision = res.revision;
      renderAll();
      if (activeDetailId === itemId) renderDetailContent(res.item);
    }
  } catch {
    // ignore
  }
}

function resetFilters(): void {
  filters.query = '';
  filters.collectionId = '';
  filters.tag = '';
  filters.colorFamily = '';
  filters.aspectCategory = '';
  filters.hasSref = false;
  filters.sref = '';
  filters.starredOnly = false;
  filters.sortBy = 'newest';
  syncFilterInputsFromState();
  renderAll();
}

/* ==================== Detail Drawer ==================== */

async function openDetail(itemId: string): Promise<void> {
  const item = items.find((x) => x.id === itemId);
  if (!item) return;
  activeDetailId = itemId;
  elDetailDrawer.classList.remove('hidden');
  renderDetailContent(item);

  if (!fullImageCache.has(itemId) && item.imagePath) {
    try {
      const res = await callServer<{ dataUrl?: string }>('app_get_image', { id: itemId });
      if (res.dataUrl) {
        fullImageCache.set(itemId, res.dataUrl);
        if (activeDetailId === itemId) {
          const img = document.getElementById('detail-full-img') as HTMLImageElement | null;
          if (img) img.src = res.dataUrl;
        }
      }
    } catch {
      // keep thumb
    }
  }
}

function closeDetail(): void {
  activeDetailId = null;
  elDetailDrawer.classList.add('hidden');
}

function renderDetailContent(item: MidjourneyItem): void {
  elDetailStar.textContent = item.starred ? '★' : '☆';
  elDetailStar.style.color = item.starred ? '#fbbf24' : '';
  const dims = item.width && item.height ? `${item.width}×${item.height}` : '';
  const author = item.author ? `@${item.author}` : '';
  elDetailMetaBadge.textContent = [author, dims, item.sourceTab ? `tab:${item.sourceTab}` : '']
    .filter(Boolean)
    .join(' · ');

  elDetailOpenMj.classList.toggle('hidden', !item.sourceUrl);
  elDetailOpenMj.onclick = () => {
    if (item.sourceUrl) void openExternalUrl(item.sourceUrl);
  };

  const imgSrc = fullImageCache.get(item.id) || thumbCache.get(item.id);
  const paramPills = formatParamBadges(item.params);
  const hexSummary = item.palette.map((s) => s.hex).join(', ');
  const memberBoards = moodboards.filter((m) => m.itemIds.includes(item.id));

  elDetailBody.innerHTML = `
    <div class="detail-img-wrap">
      ${
        imgSrc
          ? `<img id="detail-full-img" src="${imgSrc}" alt="${esc(item.title)}" />`
          : `<div class="card-placeholder">无本地图片文件</div>`
      }
    </div>

    <!-- Direct Studio Creation & Moodboard Actions -->
    <div class="section-block">
      <span class="section-title">生图与情绪板快捷联动</span>
      <div class="workflow-actions">
        <button class="action-btn primary" id="detail-reuse-create">✨ 复用 Prompt 去生图</button>
        <button class="action-btn" id="detail-use-sref">🎨 用作 --sref</button>
        <button class="action-btn" id="detail-use-image">🖼️ 用作垫图</button>
        <button class="action-btn" id="detail-use-oref">🧍 用作 --oref</button>
        <button class="action-btn" id="detail-add-mb">📌 加入情绪板</button>
      </div>
      ${
        memberBoards.length > 0
          ? `<div class="card-badges">${memberBoards
              .map((m) => `<span class="mini-tag sref">🎭 已在情绪板：${esc(m.name)}</span>`)
              .join('')}</div>`
          : ''
      }
    </div>

    ${
      item.jobId
        ? `<div class="section-block">
            <span class="section-title">Midjourney 网页端后处理操作（经 Chrome 执行并回传）</span>
            <div class="workflow-actions">
              <button class="action-btn primary" data-detail-act="upscale_4k">✨ 4K 超清放大</button>
              <button class="action-btn" data-detail-act="upscale_subtle">U·精细放大</button>
              <button class="action-btn" data-detail-act="upscale_creative">U·创意放大</button>
              <button class="action-btn" data-detail-act="vary_subtle">V·微调</button>
              <button class="action-btn" data-detail-act="vary_strong">V·强变</button>
              <button class="action-btn" data-detail-act="rerun">Rerun 重抽</button>
              <button class="action-btn" data-detail-act="zoom_1_5">Zoom 1.5x</button>
              <button class="action-btn" data-detail-act="zoom_2">Zoom 2x</button>
              <button class="action-btn" data-detail-act="pan_left">Pan ←</button>
              <button class="action-btn" data-detail-act="pan_right">Pan →</button>
              <button class="action-btn" data-detail-act="pan_up">Pan ↑</button>
              <button class="action-btn" data-detail-act="pan_down">Pan ↓</button>
              <button class="action-btn primary" data-detail-act="animate_low">🎬 Animate 视频(Low)</button>
              <button class="action-btn primary" data-detail-act="animate_high">🎬 Animate 视频(High)</button>
            </div>
          </div>`
        : ''
    }

    ${
      item.palette.length > 0
        ? `
      <div class="section-block">
        <div class="section-head">
          <span class="section-title">主色调色卡（点击复制 HEX）</span>
          <button class="ghost-btn" id="detail-copy-palette">复制全部色号</button>
        </div>
        <div class="swatch-row">
          ${item.palette
            .map(
              (s) => `
            <button class="swatch-chip" data-copy="${esc(s.hex)}" title="点击复制 ${esc(s.hex)} (${Math.round(s.ratio * 100)}%)">
              <span class="swatch-box" style="background:${esc(s.hex)}"></span>
              <span>${esc(s.hex)}</span>
            </button>`,
            )
            .join('')}
        </div>
      </div>`
        : ''
    }

    <div class="section-block">
      <div class="section-head">
        <span class="section-title">拆解 MJ 参数（逐项点击复制）</span>
        <div style="display:flex;gap:4px;">
          <button class="ghost-btn" id="detail-copy-clean">复制纯 Prompt</button>
          <button class="ghost-btn" id="detail-copy-full">复制完整</button>
        </div>
      </div>
      ${
        paramPills.length > 0
          ? `<div class="param-pills">${paramPills
              .map(
                (p) =>
                  `<button class="param-pill ${p.highlight ? 'highlight' : ''}" data-copy="${esc(p.copy)}">${esc(p.label)}</button>`,
              )
              .join('')}</div>`
          : `<div class="hint-box">未检测到显式参数，可在下方补全 Prompt 后自动解析。</div>`
      }
    </div>

    <div class="section-block">
      <label class="section-title" for="detail-prompt-input">完整 Prompt（可编辑，自动重新解析参数）</label>
      <textarea id="detail-prompt-input" class="field-textarea">${esc(item.prompt)}</textarea>
    </div>

    <div class="section-block">
      <label class="section-title" for="detail-collection-select">所属分组</label>
      <select id="detail-collection-select" class="select-ctrl">
        <option value="">未分组</option>
        ${collections
          .map(
            (c) => `<option value="${esc(c.id)}" ${item.collectionId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`,
          )
          .join('')}
      </select>
    </div>

    <div class="section-block">
      <span class="section-title">标签（回车添加）</span>
      <div class="tag-list">
        ${item.tags
          .map(
            (t) =>
              `<span class="tag-pill">#${esc(t)} <button data-remove-tag="${esc(t)}" title="移除标签">×</button></span>`,
          )
          .join('')}
        <input id="detail-tag-input" class="field-input" style="width:120px;padding:3px 8px;font-size:12px;" placeholder="+ 新标签" />
      </div>
    </div>

    <div class="section-block">
      <label class="section-title" for="detail-notes-input">美术备注（光影 / 镜头 / 构图 / 材质）</label>
      <textarea id="detail-notes-input" class="field-textarea" style="min-height:56px;" placeholder="记下为什么收这张图…">${esc(item.notes)}</textarea>
    </div>

    <div class="section-block">
      <span class="section-title">工作区与对话联动</span>
      <div class="workflow-actions">
        ${canUpdateContext ? `<button class="action-btn primary" id="detail-btn-context">附着到下条消息</button>` : ''}
        ${
          canMessage
            ? `<button class="action-btn" id="detail-btn-reverse">发对话反推提示词</button>
               <button class="action-btn" id="detail-btn-shot">发对话参考写分镜</button>`
            : ''
        }
        <button class="action-btn" id="detail-btn-export">导出到工作区</button>
        ${item.imagePath ? `<button class="action-btn" id="detail-btn-copy-path">复制本地路径</button>` : ''}
        <button class="action-btn danger" id="detail-btn-delete">删除</button>
      </div>
      ${
        !canMessage && !canUpdateContext
          ? `<div class="hint-box">当前为左侧栏全局视图。在聊天右侧辅助窗（<code>+</code> → Midjourney Explore）打开可直接一键发进对话。</div>`
          : ''
      }
    </div>
  `;

  document.getElementById('detail-reuse-create')?.addEventListener('click', () => reuseItemInCreate(item));
  document.getElementById('detail-use-sref')?.addEventListener('click', () => mountItemIntoCreate(item, 'sref'));
  document.getElementById('detail-use-image')?.addEventListener('click', () => mountItemIntoCreate(item, 'image'));
  document.getElementById('detail-use-oref')?.addEventListener('click', () => mountItemIntoCreate(item, 'oref'));
  document.getElementById('detail-add-mb')?.addEventListener('click', () => openAssignMoodboardModal([item.id]));

  elDetailBody.querySelectorAll<HTMLButtonElement>('[data-detail-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.detailAct as JobActionKind | undefined;
      if (item.jobId && act) {
        void triggerJobAction(item.jobId, item.imageIndex ?? 0, act, item.id);
      }
    });
  });

  document.getElementById('detail-copy-palette')?.addEventListener('click', () => void copyText(hexSummary, '已复制全部色号'));
  document.getElementById('detail-copy-clean')?.addEventListener('click', () => void copyText(item.cleanPrompt || item.prompt, '已复制纯 Prompt'));
  document.getElementById('detail-copy-full')?.addEventListener('click', () => void copyText(item.prompt, '已复制完整 Prompt'));
  document.getElementById('detail-btn-copy-path')?.addEventListener('click', () => {
    if (item.imagePath) void copyText(item.imagePath, '已复制本地原图路径');
  });

  const promptEl = document.getElementById('detail-prompt-input') as HTMLTextAreaElement;
  promptEl.addEventListener('change', () => void persistItemPatch(item.id, { prompt: promptEl.value }));

  const colEl = document.getElementById('detail-collection-select') as HTMLSelectElement;
  colEl.addEventListener('change', () => void persistItemPatch(item.id, { collectionId: colEl.value || null }));

  const notesEl = document.getElementById('detail-notes-input') as HTMLTextAreaElement;
  notesEl.addEventListener('change', () => void persistItemPatch(item.id, { notes: notesEl.value }));

  const tagInput = document.getElementById('detail-tag-input') as HTMLInputElement;
  tagInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      const val = tagInput.value.replace(/,/g, '').trim();
      if (!val) return;
      void persistItemPatch(item.id, { tags: Array.from(new Set([...item.tags, val])) });
    }
  });

  elDetailBody.querySelectorAll<HTMLButtonElement>('[data-remove-tag]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rem = btn.dataset.removeTag;
      void persistItemPatch(item.id, { tags: item.tags.filter((t) => t !== rem) });
    });
  });

  document.getElementById('detail-btn-export')?.addEventListener('click', () => openExportModal([item.id]));
  document.getElementById('detail-btn-delete')?.addEventListener('click', () => void deleteItemsConfirmed([item.id]));
  document.getElementById('detail-btn-context')?.addEventListener('click', () => void attachItemsToContext([item]));
  document.getElementById('detail-btn-reverse')?.addEventListener('click', () => void sendItemsToChat([item], 'reverse'));
  document.getElementById('detail-btn-shot')?.addEventListener('click', () => void sendItemsToChat([item], 'storyboard'));
}

async function persistItemPatch(id: string, patch: Record<string, unknown>, silent = false): Promise<void> {
  try {
    const res = await callServer<{
      item?: MidjourneyItem;
      moodboards?: Moodboard[];
      allTags?: string[];
      stats?: LibraryStats;
      revision?: number;
    }>('app_update_item', { id, ...patch });
    if (res.item) {
      const idx = items.findIndex((x) => x.id === id);
      if (idx >= 0) items[idx] = res.item;
      if (res.moodboards) moodboards = res.moodboards;
      if (res.allTags) allTags = res.allTags;
      if (res.stats) stats = res.stats;
      if (res.revision) knownRevision = res.revision;
      renderAll();
      if (activeDetailId === id) renderDetailContent(res.item);
      if (!silent) toast('已保存修改', 'success');
    }
  } catch (err) {
    toast(err instanceof Error ? err.message : '保存失败', 'error');
  }
}

async function deleteItemsConfirmed(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    const res = await callServer<{ deleted?: number; bootstrap?: BootstrapPayload }>('app_delete_items', { ids });
    for (const id of ids) {
      selectedIds.delete(id);
      thumbCache.delete(id);
      fullImageCache.delete(id);
    }
    if (res.bootstrap) applyBootstrap(res.bootstrap);
    toast(`已删除 ${res.deleted || ids.length} 张收藏`, 'success');
  } catch (err) {
    toast(err instanceof Error ? err.message : '删除失败', 'error');
  }
}

/* ==================== Chat & Context Helpers ==================== */

function buildItemContextText(item: MidjourneyItem): string {
  return [
    `[Midjourney 参考图] ${item.title}`,
    item.imagePath ? `本地原图路径: ${item.imagePath}` : '',
    item.prompt ? `完整 Prompt: ${item.prompt}` : '',
    item.params.sref.length ? `--sref: ${item.params.sref.join(' ')}` : '',
    item.params.ar ? `--ar: ${item.params.ar}` : '',
    item.palette.length ? `主色调色卡: ${item.palette.map((s) => s.hex).join(', ')}` : '',
    item.notes ? `个人备注: ${item.notes}` : '',
    item.sourceUrl ? `原站链接: ${item.sourceUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

async function attachItemsToContext(targetItems: MidjourneyItem[]): Promise<void> {
  if (!canUpdateContext || targetItems.length === 0) return;
  try {
    await app.updateModelContext({
      content: targetItems.map((it) => ({
        type: 'text' as const,
        text: buildItemContextText(it),
        _meta: { 'com.google.antigravity/ui': { label: `MJ: ${it.title.slice(0, 24)}` } },
      })),
    });
    toast(`已将 ${targetItems.length} 张参考图附着为下条消息上下文`, 'success');
  } catch (err) {
    toast(`附着上下文失败：${err instanceof Error ? err.message : String(err)}`, 'error');
  }
}

async function sendItemsToChat(targetItems: MidjourneyItem[], mode: 'reverse' | 'storyboard' | 'compare'): Promise<void> {
  if (!canMessage || targetItems.length === 0) return;
  const blocks = targetItems.map((it, idx) => `### 参考图 ${idx + 1}\n${buildItemContextText(it)}`).join('\n\n');
  const instruction =
    mode === 'reverse'
      ? `请读取以下本地参考图并结合其原始 Midjourney 参数，帮我反推高保真生图提示词与关键视觉锚点：\n\n${blocks}`
      : mode === 'storyboard'
        ? `请读取以下 Midjourney 视觉参考图（重点参考构图、光影与主色调色卡），帮我设计一组电影级视频分镜提示词：\n\n${blocks}`
        : `请读取以下 ${targetItems.length} 张 Midjourney 参考图，对比分析它们的共同美术风格、光影配色与参数规律：\n\n${blocks}`;
  try {
    await app.sendMessage({ role: 'user', content: [{ type: 'text', text: instruction }] });
    toast('已发送到当前对话', 'success');
  } catch (err) {
    toast(`发送对话失败：${err instanceof Error ? err.message : String(err)}`, 'error');
  }
}

/* ==================== Modals ==================== */

function openModal(title: string, html: string, wide = false): void {
  elModalTitle.textContent = title;
  elModalBody.innerHTML = html;
  elModalDialog.classList.toggle('wide', wide);
  elModalOverlay.classList.remove('hidden');
}

function closeModal(): void {
  elModalOverlay.classList.add('hidden');
}

function openCreateMoodboardModal(initialItemIds: string[] = []): void {
  openModal(
    initialItemIds.length > 0 ? `用选中的 ${initialItemIds.length} 张图新建 Moodboard` : '新建情绪板 Moodboard',
    `
      <div class="section-block">
        <label class="section-title" for="mb-new-name">情绪板名称</label>
        <input id="mb-new-name" class="field-input" placeholder="如：王家卫霓虹雨夜、宋代青绿水墨、暗黑赛博金属…" />
      </div>
      <div class="section-block">
        <label class="section-title" for="mb-new-code">Midjourney 官方 Moodboard 代码（可选，用于 --p）</label>
        <input id="mb-new-code" class="field-input" placeholder="如：m7284910321（留空也可在生图时自动挂载板内参考图）" />
      </div>
      <div class="section-block">
        <label class="section-title" for="mb-new-desc">风格调性说明（可选）</label>
        <textarea id="mb-new-desc" class="field-textarea" style="min-height:58px;" placeholder="记录色温、光影、材质、镜头与适用项目…"></textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button class="ghost-btn" id="mb-new-cancel">取消</button>
        <button class="action-btn primary" id="mb-new-submit">创建情绪板</button>
      </div>
    `,
  );

  document.getElementById('mb-new-cancel')?.addEventListener('click', closeModal);
  document.getElementById('mb-new-submit')?.addEventListener('click', async () => {
    const name = (document.getElementById('mb-new-name') as HTMLInputElement).value.trim();
    const mjCode = (document.getElementById('mb-new-code') as HTMLInputElement).value.trim();
    const description = (document.getElementById('mb-new-desc') as HTMLTextAreaElement).value.trim();
    if (!name) {
      toast('请填写情绪板名称', 'error');
      return;
    }
    try {
      const res = await callServer<{ moodboard?: Moodboard; bootstrap?: BootstrapPayload }>('app_manage_moodboard', {
        action: 'create',
        name,
        mjCode: mjCode || undefined,
        description: description || undefined,
        itemIds: initialItemIds,
      });
      closeModal();
      if (res.moodboard) activeMoodboardId = res.moodboard.id;
      if (res.bootstrap) applyBootstrap(res.bootstrap);
      setActiveTab('moodboards');
      toast(`已创建情绪板「${name}」`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '创建失败', 'error');
    }
  });
}

function openAssignMoodboardModal(itemIds: string[]): void {
  openModal(
    `将 ${itemIds.length} 张参考图加入情绪板`,
    `
      ${
        moodboards.length > 0
          ? `<div class="section-block">
              <span class="section-title">加入已有情绪板</span>
              <div style="display:flex;flex-direction:column;gap:6px;">
                ${moodboards
                  .map(
                    (m) => `
                  <button class="action-btn" style="justify-content:space-between;" data-pick-target-mb="${esc(m.id)}">
                    <span>🎭 ${esc(m.name)}${m.mjCode ? ` (--p ${esc(m.mjCode)})` : ''}</span>
                    <span class="meta-badge">${m.itemIds.length} 图</span>
                  </button>`,
                  )
                  .join('')}
              </div>
            </div>`
          : `<div class="hint-box">目前还没有情绪板，点击下方直接用所选图片新建一个。</div>`
      }
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px;">
        <button class="ghost-btn" id="assign-mb-cancel">取消</button>
        <button class="action-btn primary" id="assign-mb-create">+ 用这些图新建情绪板</button>
      </div>
    `,
  );

  document.getElementById('assign-mb-cancel')?.addEventListener('click', closeModal);
  document.getElementById('assign-mb-create')?.addEventListener('click', () => openCreateMoodboardModal(itemIds));
  elModalBody.querySelectorAll<HTMLButtonElement>('[data-pick-target-mb]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const mbId = btn.dataset.pickTargetMb;
      if (!mbId) return;
      try {
        const res = await callServer<{ bootstrap?: BootstrapPayload }>('app_manage_moodboard', {
          action: 'add_items',
          id: mbId,
          itemIds,
        });
        if (res.bootstrap) applyBootstrap(res.bootstrap);
        closeModal();
        if (activeDetailId) {
          const it = items.find((x) => x.id === activeDetailId);
          if (it) renderDetailContent(it);
        }
        toast(`已加入情绪板`, 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : '操作失败', 'error');
      }
    });
  });
}

function openLibraryPickerForMoodboard(moodboardId: string): void {
  const mb = moodboards.find((m) => m.id === moodboardId);
  if (!mb) return;
  const picked = new Set<string>();
  const candidates = items.filter((it) => !mb.itemIds.includes(it.id));
  void loadThumbsInBatches(candidates.slice(0, 30).map((x) => x.id));

  openModal(
    `从灵感库挑图加入「${mb.name}」`,
    candidates.length === 0
      ? `<div class="hint-box">灵感库中的图片已全部在这块情绪板里，或者灵感库暂时为空。</div>`
      : `
        <div class="picker-grid" id="mb-picker-grid">
          ${candidates
            .map((it) => {
              const src = thumbCache.get(it.id);
              return `
                <div class="picker-tile" data-pick-item="${esc(it.id)}">
                  ${src ? `<img src="${src}" alt="" />` : `<div class="card-placeholder" style="height:100px;">无图</div>`}
                  <div class="picker-tile-cap">${esc(it.title)}</div>
                </div>`;
            })
            .join('')}
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button class="ghost-btn" id="mb-pick-cancel">取消</button>
          <button class="action-btn primary" id="mb-pick-confirm">加入选中图片</button>
        </div>
      `,
    true,
  );

  document.getElementById('mb-pick-cancel')?.addEventListener('click', closeModal);
  elModalBody.querySelectorAll<HTMLElement>('[data-pick-item]').forEach((tile) => {
    tile.addEventListener('click', () => {
      const id = tile.dataset.pickItem!;
      if (picked.has(id)) picked.delete(id);
      else picked.add(id);
      tile.classList.toggle('picked', picked.has(id));
    });
  });
  document.getElementById('mb-pick-confirm')?.addEventListener('click', async () => {
    if (picked.size === 0) return closeModal();
    const res = await callServer<{ bootstrap?: BootstrapPayload }>('app_manage_moodboard', {
      action: 'add_items',
      id: moodboardId,
      itemIds: Array.from(picked),
    });
    if (res.bootstrap) applyBootstrap(res.bootstrap);
    closeModal();
    toast(`已加入 ${picked.size} 张参考图`, 'success');
  });
}

function openLibraryPickerForRef(kind: ImagineRefSlot['kind']): void {
  const candidates = items.filter((it) => Boolean(it.imageUrl || it.imagePath || (kind === 'sref' && it.params.sref.length > 0)));
  void loadThumbsInBatches(candidates.slice(0, 30).map((x) => x.id));

  const title =
    kind === 'image' ? '从灵感库挑选垫图' : kind === 'sref' ? '从灵感库挑选风格参考 (--sref)' : '从灵感库挑选主体参考 (--oref)';

  openModal(
    title,
    candidates.length === 0
      ? `<div class="hint-box">暂无含 Midjourney 图片链接或 <code>--sref</code> 参数的收藏。在 Chrome 采集 Midjourney 作品后即可在此一键挂载，或点「+ 手填 URL/码」手动输入。</div>`
      : `
        <div class="picker-grid">
          ${candidates
            .map((it) => {
              const src = thumbCache.get(it.id);
              return `
                <div class="picker-tile" data-ref-pick-item="${esc(it.id)}">
                  ${src ? `<img src="${src}" alt="" />` : `<div class="card-placeholder" style="height:100px;">无缩略图</div>`}
                  <div class="picker-tile-cap">${esc(it.params.sref[0] ? `--sref ${it.params.sref[0]}` : it.title)}</div>
                </div>`;
            })
            .join('')}
        </div>
      `,
    true,
  );

  elModalBody.querySelectorAll<HTMLElement>('[data-ref-pick-item]').forEach((tile) => {
    tile.addEventListener('click', () => {
      const it = items.find((x) => x.id === tile.dataset.refPickItem);
      if (it) {
        closeModal();
        mountItemIntoCreate(it, kind);
      }
    });
  });
}

function openManualRefModal(defaultKind: ImagineRefSlot['kind']): void {
  openModal(
    '手动添加参考图 URL / --sref / --p 代码',
    `
      <div class="section-block">
        <label class="section-title" for="mref-kind">参考类型</label>
        <select id="mref-kind" class="select-ctrl">
          <option value="sref" ${defaultKind === 'sref' ? 'selected' : ''}>风格参考 (--sref 数字码或图片 URL)</option>
          <option value="image" ${defaultKind === 'image' ? 'selected' : ''}>垫图 (Image Prompt URL)</option>
          <option value="oref" ${defaultKind === 'oref' ? 'selected' : ''}>主体参考 (--oref URL)</option>
          <option value="cref" ${defaultKind === 'cref' ? 'selected' : ''}>角色参考 (--cref URL)</option>
          <option value="p">个性化 / Moodboard 代码 (--p code)</option>
        </select>
      </div>
      <div class="section-block">
        <label class="section-title" for="mref-val">代码或图片 URL</label>
        <input id="mref-val" class="field-input" placeholder="如：246813579 或 https://cdn.midjourney.com/..." />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button class="ghost-btn" id="mref-cancel">取消</button>
        <button class="action-btn primary" id="mref-add">挂载到生图槽</button>
      </div>
    `,
  );

  document.getElementById('mref-cancel')?.addEventListener('click', closeModal);
  document.getElementById('mref-add')?.addEventListener('click', () => {
    const kind = (document.getElementById('mref-kind') as HTMLSelectElement).value;
    const val = (document.getElementById('mref-val') as HTMLInputElement).value.trim();
    if (!val) return;
    if (kind === 'p') {
      const code = val.replace(/^--p\s+/i, '');
      if (!imagineDraft.personalizeCodes.includes(code)) imagineDraft.personalizeCodes.push(code);
    } else {
      imagineDraft.refs.push({
        id: `mref-${Date.now()}`,
        kind: kind as ImagineRefSlot['kind'],
        value: val,
        label: val.slice(0, 32),
      });
    }
    closeModal();
    renderCreateWorkspace();
    toast('已挂载到生图参考槽', 'success');
  });
}

function openBridgeModal(): void {
  const quickConfig = JSON.stringify({ port: bridge.port, token: bridge.token });
  openModal(
    'Chrome 本地扩展连接与同步状态',
    `
      <div class="hint-box">
        <strong>同步桥：</strong>${bridge.running ? `在线 · <code>http://${esc(bridge.host)}:${bridge.port}</code>（${esc(bridge.role)}）` : '未启动'}<br/>
        <strong>Chrome 扩展心跳：</strong>${
          bridge.chrome?.connected
            ? bridge.chrome.hasMidjourneyTab
              ? `已连线（检测到活动 Midjourney 标签页）`
              : `扩展在线（尚未打开 Midjourney 网页标签）`
            : '尚未收到心跳（在 Chrome 加载扩展后 2 秒内自动上线）'
        }
      </div>

      <div class="section-block">
        <span class="section-title">1. 在 Chrome 加载/刷新本地扩展（升级 v2 后请在扩展页点一下刷新按钮 ↻）</span>
        <ol class="steps-list">
          <li>在 Chrome 打开 <code>chrome://extensions</code> 并开启右上角<strong>开发者模式</strong>。</li>
          <li>拖入或选择以下目录（若已加载旧版，点扩展卡片右下角刷新图标即可升级到支持生图与 Moodboards 的 v2）：</li>
        </ol>
        <div class="code-line">
          <code>${esc(bridge.extensionDir)}</code>
          <button class="action-btn" id="modal-copy-ext-dir">复制路径</button>
        </div>
      </div>

      <div class="section-block">
        <span class="section-title">2. 自动配对状态（本机免手动粘贴）</span>
        <div class="code-line">
          <code id="modal-token-code">${esc(bridge.token)}</code>
          <button class="action-btn primary" id="modal-copy-token">复制 Token</button>
          <button class="action-btn" id="modal-copy-config">复制完整配置</button>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="meta-badge">已自动写入扩展本地配置，Chrome 加载后即可免填 Token 自动连线。</span>
          <button class="ghost-btn" id="modal-rotate-token">重置 Token</button>
        </div>
      </div>
    `,
  );

  document.getElementById('modal-copy-ext-dir')?.addEventListener('click', () => void copyText(bridge.extensionDir, '已复制扩展目录路径'));
  document.getElementById('modal-copy-token')?.addEventListener('click', () => void copyText(bridge.token, '已复制配对 Token'));
  document.getElementById('modal-copy-config')?.addEventListener('click', () => void copyText(quickConfig, '已复制 JSON 配置'));
  document.getElementById('modal-rotate-token')?.addEventListener('click', async () => {
    const res = await callServer<{ bridge?: BridgeStatus }>('app_rotate_bridge_token', {});
    if (res.bridge) {
      bridge = res.bridge;
      renderTopbar();
      openBridgeModal();
      toast('已重置 Token 并同步到本地扩展配置', 'success');
    }
  });
}

function openImportModal(prefilledFile?: File, targetMoodboardId?: string): void {
  openModal(
    targetMoodboardId ? '导入本地图片到当前情绪板' : '手动导入参考图 / Prompt',
    `
      <div class="section-block">
        <label class="section-title" for="imp-file">选择本地图片（可选，支持直接拖拽到主界面）</label>
        <input id="imp-file" type="file" accept="image/*" class="field-input" />
      </div>
      <div class="section-block">
        <label class="section-title" for="imp-prompt">Midjourney Prompt（自动拆解 --sref / --ar / --v 等参数）</label>
        <textarea id="imp-prompt" class="field-textarea" placeholder="例：cinematic rainy neon street in Tokyo --ar 16:9 --sref 246813579 --v 7"></textarea>
      </div>
      <div class="section-block">
        <label class="section-title" for="imp-url">原站链接（可选）</label>
        <input id="imp-url" class="field-input" placeholder="https://alpha.midjourney.com/jobs/..." />
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <div class="section-block">
          <label class="section-title" for="imp-mb">同步加入情绪板</label>
          <select id="imp-mb" class="select-ctrl">
            <option value="">不加入情绪板</option>
            ${moodboards
              .map(
                (m) => `<option value="${esc(m.id)}" ${targetMoodboardId === m.id ? 'selected' : ''}>🎭 ${esc(m.name)}</option>`,
              )
              .join('')}
          </select>
        </div>
        <div class="section-block">
          <label class="section-title" for="imp-tags">标签（逗号分隔）</label>
          <input id="imp-tags" class="field-input" placeholder="赛博, 雨夜, 电影感" />
        </div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px;">
        <button class="ghost-btn" id="imp-cancel">取消</button>
        <button class="action-btn primary" id="imp-submit">导入</button>
      </div>
    `,
  );

  const fileInput = document.getElementById('imp-file') as HTMLInputElement;
  if (prefilledFile) {
    const dt = new DataTransfer();
    dt.items.add(prefilledFile);
    fileInput.files = dt.files;
  }

  document.getElementById('imp-cancel')?.addEventListener('click', closeModal);
  document.getElementById('imp-submit')?.addEventListener('click', async () => {
    const prompt = (document.getElementById('imp-prompt') as HTMLTextAreaElement).value.trim();
    const sourceUrl = (document.getElementById('imp-url') as HTMLInputElement).value.trim();
    const moodboardId = (document.getElementById('imp-mb') as HTMLSelectElement).value;
    const tags = (document.getElementById('imp-tags') as HTMLInputElement).value
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const file = fileInput.files?.[0];
    if (!file && !prompt && !sourceUrl) {
      toast('请至少选择图片或填写 Prompt / 链接', 'error');
      return;
    }

    try {
      let imageDataUrl: string | undefined;
      let thumbDataUrl: string | undefined;
      let width: number | undefined;
      let height: number | undefined;
      let palette: unknown[] | undefined;
      let title: string | undefined;
      if (file) {
        imageDataUrl = await readFileAsDataUrl(file);
        const analyzed = await analyzeImageDataUrl(imageDataUrl);
        thumbDataUrl = analyzed.thumbDataUrl;
        width = analyzed.width;
        height = analyzed.height;
        palette = analyzed.palette;
        if (!prompt) title = file.name.replace(/\.[^.]+$/, '');
      }
      const res = await callServer<{ bootstrap?: BootstrapPayload }>('app_capture_manual', {
        title,
        prompt: prompt || undefined,
        sourceUrl: sourceUrl || undefined,
        imageDataUrl,
        thumbDataUrl,
        width,
        height,
        palette,
        moodboardId: moodboardId || undefined,
        tags,
      });
      if (res.bootstrap) applyBootstrap(res.bootstrap);
      closeModal();
      toast('导入成功', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '导入失败', 'error');
    }
  });
}

function openExportModal(ids: string[], moodboardId?: string): void {
  const wsRoot = workspace?.workspaceRoot || '';
  const categories = workspace?.categories || [];
  const mb = moodboardId ? moodboards.find((m) => m.id === moodboardId) : undefined;

  openModal(
    mb ? `导出整块情绪板「${mb.name}」到工作区` : `导出 ${ids.length} 张参考图到工作区`,
    `
      <div class="section-block">
        <label class="section-title" for="exp-ws-root">目标工作区根目录</label>
        <div style="display:flex;gap:6px;">
          <input id="exp-ws-root" class="field-input" value="${esc(wsRoot)}" placeholder="/Users/.../Desktop/AIGC/Video" />
          <button class="action-btn" id="exp-scan-ws">扫描目录</button>
        </div>
      </div>

      <div class="section-block">
        <label class="section-title" for="exp-category">画风分类目录（自动检测 videoStyle/）</label>
        <select id="exp-category" class="select-ctrl">
          <option value="">不走 videoStyle，改用下方自定义子目录</option>
          ${categories.map((c) => `<option value="${esc(c)}">videoStyle/${esc(c)}/</option>`).join('')}
        </select>
      </div>

      <div class="section-block">
        <label class="section-title" for="exp-subdir">自定义相对子目录（未选画风分类时生效）</label>
        <input id="exp-subdir" class="field-input" value="${mb ? 'outputs/midjourney-moodboards' : 'outputs/midjourney-refs'}" />
      </div>

      <div class="hint-box">
        ${
          mb
            ? `将导出板内全部本地原图并生成 <code>moodboard.json</code> 风格档案（含 <code>--p</code> 代码与整板 6 色色卡），严格不覆盖已有文件。`
            : `将导出本地原图并附带同名 <code>.mj.json</code> 元数据，严格不覆盖已有文件。`
        }
      </div>

      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button class="ghost-btn" id="exp-cancel">取消</button>
        <button class="action-btn primary" id="exp-confirm">开始导出</button>
      </div>
    `,
  );

  document.getElementById('exp-cancel')?.addEventListener('click', closeModal);
  document.getElementById('exp-scan-ws')?.addEventListener('click', async () => {
    const val = (document.getElementById('exp-ws-root') as HTMLInputElement).value.trim();
    if (!val) return;
    const res = await callServer<{ workspace?: WorkspaceExportTarget }>('app_set_workspace_root', { workspaceRoot: val });
    if (res.workspace) {
      workspace = res.workspace;
      openExportModal(ids, moodboardId);
      toast(`已识别工作区（发现 ${res.workspace.categories.length} 个 videoStyle 分类）`, 'success');
    }
  });

  document.getElementById('exp-confirm')?.addEventListener('click', async () => {
    const workspaceRoot = (document.getElementById('exp-ws-root') as HTMLInputElement).value.trim();
    const category = (document.getElementById('exp-category') as HTMLSelectElement).value;
    const subDir = (document.getElementById('exp-subdir') as HTMLInputElement).value.trim();
    if (!workspaceRoot) {
      toast('请填写工作区绝对路径', 'error');
      return;
    }
    try {
      if (mb) {
        const res = await callServer<{ targetDir?: string; exportedImages?: number; workspace?: WorkspaceExportTarget }>(
          'app_export_moodboard',
          { moodboardId: mb.id, workspaceRoot, category: category || undefined, subDir: category ? undefined : subDir },
        );
        if (res.workspace) workspace = res.workspace;
        closeModal();
        toast(`已导出情绪板（${res.exportedImages || 0} 张图 + moodboard.json）到 ${res.targetDir}`, 'success');
      } else {
        const res = await callServer<{ exported?: number; results?: Array<{ targetDir: string }>; workspace?: WorkspaceExportTarget }>(
          'app_export_items',
          { ids, workspaceRoot, category: category || undefined, subDir: category ? undefined : subDir },
        );
        if (res.workspace) workspace = res.workspace;
        closeModal();
        toast(`已导出 ${res.exported || 0} 张到 ${res.results?.[0]?.targetDir || workspaceRoot}`, 'success');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : '导出失败', 'error');
    }
  });
}

function openNewCollectionModal(): void {
  const paletteColors = ['#6366F1', '#06B6D4', '#EC4899', '#F59E0B', '#10B981', '#EF4444', '#8B5CF6'];
  openModal(
    '管理与新建分组',
    `
      <div class="section-block">
        <label class="section-title" for="new-col-name">新建分组</label>
        <div style="display:flex;gap:6px;">
          <input id="new-col-name" class="field-input" placeholder="如：赛博霓虹、国风武侠、镜头构图…" />
          <select id="new-col-color" class="select-ctrl">
            ${paletteColors.map((c) => `<option value="${c}">${c}</option>`).join('')}
          </select>
          <button class="action-btn primary" id="new-col-submit">创建</button>
        </div>
      </div>
      <div class="section-block">
        <span class="section-title">已有分组</span>
        <div style="display:flex;flex-direction:column;gap:6px;">
          ${collections
            .map(
              (c) => `
            <div style="display:flex;align-items:center;justify-content:space-between;padding:6px 8px;border:1px solid var(--border-secondary);border-radius:8px;background:var(--bg-secondary);">
              <span style="display:inline-flex;align-items:center;gap:7px;">
                <span class="chip-dot" style="background:${esc(c.color || '#6366F1')}"></span>
                <strong>${esc(c.name)}</strong>
              </span>
              <button class="ghost-btn" data-del-col="${esc(c.id)}" style="color:var(--danger);">删除</button>
            </div>`,
            )
            .join('')}
        </div>
      </div>
    `,
  );

  document.getElementById('new-col-submit')?.addEventListener('click', async () => {
    const name = (document.getElementById('new-col-name') as HTMLInputElement).value.trim();
    const color = (document.getElementById('new-col-color') as HTMLSelectElement).value;
    if (!name) return;
    const res = await callServer<{ collections?: Collection[]; stats?: LibraryStats }>('app_manage_collection', {
      action: 'create',
      name,
      color,
    });
    if (res.collections) collections = res.collections;
    if (res.stats) stats = res.stats;
    renderAll();
    openNewCollectionModal();
  });

  elModalBody.querySelectorAll<HTMLButtonElement>('[data-del-col]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.delCol;
      if (!id) return;
      const res = await callServer<{ collections?: Collection[]; items?: MidjourneyItem[]; stats?: LibraryStats }>(
        'app_manage_collection',
        { action: 'delete', id },
      );
      if (res.collections) collections = res.collections;
      if (res.items) items = res.items;
      if (res.stats) stats = res.stats;
      if (filters.collectionId === id) filters.collectionId = '';
      renderAll();
      openNewCollectionModal();
    });
  });
}

async function openCompareModal(): Promise<void> {
  const chosen = items.filter((it) => selectedIds.has(it.id)).slice(0, 6);
  if (chosen.length < 2) {
    toast('请至少勾选 2 张作品进行并排对比', 'info');
    return;
  }

  await Promise.all(
    chosen.map(async (it) => {
      if (!fullImageCache.has(it.id) && it.imagePath) {
        try {
          const res = await callServer<{ dataUrl?: string }>('app_get_image', { id: it.id });
          if (res.dataUrl) fullImageCache.set(it.id, res.dataUrl);
        } catch {
          // fallback
        }
      }
    }),
  );

  openModal(
    `参考图并排对比 (${chosen.length} 张)`,
    `
      <div class="compare-grid">
        ${chosen
          .map((it) => {
            const src = fullImageCache.get(it.id) || thumbCache.get(it.id);
            const pills = formatParamBadges(it.params);
            return `
              <div class="compare-col">
                ${src ? `<img src="${src}" alt="${esc(it.title)}" />` : `<div class="card-placeholder">无图</div>`}
                <div class="compare-col-body">
                  <strong>${esc(it.title)}</strong>
                  <div class="swatch-row">
                    ${it.palette
                      .map(
                        (s) =>
                          `<button class="swatch-chip" data-copy="${esc(s.hex)}"><span class="swatch-box" style="background:${esc(s.hex)}"></span>${esc(s.hex)}</button>`,
                      )
                      .join('')}
                  </div>
                  <div class="param-pills">
                    ${pills.map((p) => `<button class="param-pill ${p.highlight ? 'highlight' : ''}" data-copy="${esc(p.copy)}">${esc(p.label)}</button>`).join('')}
                  </div>
                  <div class="compare-prompt">${esc(it.cleanPrompt || it.prompt)}</div>
                  ${it.notes ? `<div class="hint-box">${esc(it.notes)}</div>` : ''}
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
      ${
        canMessage
          ? `<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:8px;">
               <button class="action-btn primary" id="cmp-send-chat">发进对话做风格对比分析</button>
             </div>`
          : ''
      }
    `,
    true,
  );

  document.getElementById('cmp-send-chat')?.addEventListener('click', () => {
    void sendItemsToChat(chosen, 'compare');
    closeModal();
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取本地文件失败'));
    reader.readAsDataURL(file);
  });
}

async function handleDroppedFiles(fileList: FileList): Promise<void> {
  const imageFiles = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
  if (imageFiles.length === 0) return;

  const targetMbId = activeTab === 'moodboards' && activeMoodboardId ? activeMoodboardId : undefined;
  if (imageFiles.length === 1 && !targetMbId) {
    openImportModal(imageFiles[0]);
    return;
  }

  let imported = 0;
  for (const file of imageFiles.slice(0, 12)) {
    try {
      const imageDataUrl = await readFileAsDataUrl(file);
      const analyzed = await analyzeImageDataUrl(imageDataUrl);
      const res = await callServer<{ bootstrap?: BootstrapPayload }>('app_capture_manual', {
        title: file.name.replace(/\.[^.]+$/, ''),
        imageDataUrl,
        thumbDataUrl: analyzed.thumbDataUrl,
        width: analyzed.width,
        height: analyzed.height,
        palette: analyzed.palette,
        moodboardId: targetMbId,
      });
      if (res.bootstrap) applyBootstrap(res.bootstrap);
      imported++;
    } catch {
      // continue
    }
  }
  toast(targetMbId ? `已直接导入 ${imported} 张图到当前情绪板` : `已批量导入 ${imported} 张本地参考图`, 'success');
}

/* ==================== Event Wiring ==================== */

function bindEvents(): void {
  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const openBtn = target.closest<HTMLElement>('[data-open-url]');
    if (openBtn?.dataset.openUrl) {
      e.preventDefault();
      e.stopPropagation();
      void openExternalUrl(openBtn.dataset.openUrl);
      return;
    }

    const copyBtn = target.closest<HTMLElement>('[data-copy]');
    if (copyBtn?.dataset.copy) {
      e.stopPropagation();
      void copyText(copyBtn.dataset.copy, `已复制 ${copyBtn.dataset.copy}`);
    }
  });

  document.querySelectorAll<HTMLButtonElement>('[data-studio-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.studioTab as StudioTab | undefined;
      if (tab) setActiveTab(tab);
    });
  });

  $('btn-sync-web-all').addEventListener('click', () =>
    void triggerWebSync('workspace', webFeedTab, elWebExploreSearch.value.trim()),
  );
  $('cmd-banner-close').addEventListener('click', () => {
    if (recentCommands[0]) dismissedCmdId = recentCommands[0].id;
    elCmdBanner.classList.add('hidden');
  });

  document.querySelectorAll<HTMLButtonElement>('[data-explore-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sub = btn.dataset.exploreSub as 'live' | 'saved' | undefined;
      if (sub) setExploreSubTab(sub);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-feed-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.feedTab || 'top';
      webFeedTab = tab;
      void triggerWebSync('explore', tab, elWebExploreSearch.value.trim());
    });
  });

  $('btn-pull-explore').addEventListener('click', () => {
    void triggerWebSync('explore', webFeedTab, elWebExploreSearch.value.trim());
  });
  elWebExploreSearch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      void triggerWebSync('explore', webFeedTab, elWebExploreSearch.value.trim());
    }
  });

  elLiveFeedGrid.addEventListener('click', async (e) => {
    const target = e.target as HTMLElement;
    const saveBtn = target.closest<HTMLButtonElement>('[data-feed-save]');
    if (saveBtn?.dataset.feedSave !== undefined) {
      e.stopPropagation();
      const f = webFeed[Number(saveBtn.dataset.feedSave)];
      if (!f) return;
      try {
        const res = await callServer<{ bootstrap?: BootstrapPayload }>('app_save_web_feed_item', {
          jobId: f.jobId,
          imageIndex: f.imageIndex,
        });
        if (res.bootstrap) applyBootstrap(res.bootstrap);
        toast('已收入永久收藏库', 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : '收藏失败', 'error');
      }
      return;
    }

    const reuseBtn = target.closest<HTMLButtonElement>('[data-feed-reuse]');
    if (reuseBtn?.dataset.feedReuse !== undefined) {
      e.stopPropagation();
      const f = webFeed[Number(reuseBtn.dataset.feedReuse)];
      if (!f) return;
      imagineDraft.prompt = f.cleanPrompt || f.prompt;
      if (f.params.ar) imagineDraft.ar = f.params.ar;
      if (f.params.niji) imagineDraft.version = `niji${f.params.niji}`;
      else if (f.params.version) imagineDraft.version = f.params.version;
      imagineDraft.thinking = Boolean(f.params.thinking);
      for (const s of f.params.sref) {
        if (!imagineDraft.refs.some((r) => r.kind === 'sref' && r.value === s)) {
          imagineDraft.refs.push({ id: `sref-${s}`, kind: 'sref', value: s, label: `--sref ${s}` });
        }
      }
      setActiveTab('create');
      toast('已复刻该作品 Prompt 与参数到生图工作台', 'success');
      return;
    }

    const srefBtn = target.closest<HTMLButtonElement>('[data-feed-sref]');
    if (srefBtn?.dataset.feedSref !== undefined) {
      e.stopPropagation();
      const f = webFeed[Number(srefBtn.dataset.feedSref)];
      if (!f) return;
      const val = f.params.sref[0] || f.imageUrl;
      if (val && !imagineDraft.refs.some((r) => r.kind === 'sref' && r.value === val)) {
        imagineDraft.refs.push({
          id: `sref-${Date.now()}`,
          kind: 'sref',
          value: val,
          label: f.params.sref[0] ? `--sref ${f.params.sref[0]}` : f.title,
        });
      }
      setActiveTab('create');
      toast('已挂载为风格参考 (--sref)', 'success');
    }
  });

  $('btn-import').addEventListener('click', () => {
    openImportModal(undefined, activeTab === 'moodboards' && activeMoodboardId ? activeMoodboardId : undefined);
  });
  $('btn-bridge').addEventListener('click', () => openBridgeModal());
  $('btn-new-collection').addEventListener('click', () => openNewCollectionModal());
  elBtnReset.addEventListener('click', () => resetFilters());

  elSearchInput.addEventListener('input', () => {
    filters.query = elSearchInput.value;
    renderAll();
  });
  elAspectSelect.addEventListener('change', () => {
    filters.aspectCategory = (elAspectSelect.value || '') as AspectCategory | '';
    renderAll();
  });
  elTagSelect.addEventListener('change', () => {
    filters.tag = elTagSelect.value;
    renderAll();
  });
  elSortSelect.addEventListener('change', () => {
    filters.sortBy = elSortSelect.value as LibraryFilters['sortBy'];
    renderAll();
  });

  elCollectionChips.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-col-filter]');
    if (!btn) return;
    const val = btn.dataset.colFilter;
    if (val === 'all') {
      filters.collectionId = '';
      filters.starredOnly = false;
      filters.hasSref = false;
    } else if (val === '__starred__') filters.starredOnly = !filters.starredOnly;
    else if (val === '__sref__') filters.hasSref = !filters.hasSref;
    else if (val) filters.collectionId = filters.collectionId === val ? '' : val;
    renderAll();
  });

  elColorChips.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-color-filter]');
    if (!btn) return;
    const val = (btn.dataset.colorFilter || '') as ColorFamily | '';
    filters.colorFamily = filters.colorFamily === val ? '' : val;
    renderAll();
  });

  elMasonry.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const checkBtn = target.closest<HTMLButtonElement>('[data-toggle-select]');
    if (checkBtn?.dataset.toggleSelect) {
      e.stopPropagation();
      const id = checkBtn.dataset.toggleSelect;
      if (selectedIds.has(id)) selectedIds.delete(id);
      else selectedIds.add(id);
      renderGallery();
      renderBatchBar();
      return;
    }
    const reuseBtn = target.closest<HTMLButtonElement>('[data-reuse-create]');
    if (reuseBtn?.dataset.reuseCreate) {
      e.stopPropagation();
      const it = items.find((x) => x.id === reuseBtn.dataset.reuseCreate);
      if (it) reuseItemInCreate(it);
      return;
    }
    const starBtn = target.closest<HTMLButtonElement>('[data-toggle-star]');
    if (starBtn?.dataset.toggleStar) {
      e.stopPropagation();
      const it = items.find((x) => x.id === starBtn.dataset.toggleStar);
      if (it) void persistItemPatch(it.id, { starred: !it.starred }, true);
      return;
    }
    const copyPromptBtn = target.closest<HTMLButtonElement>('[data-copy-prompt]');
    if (copyPromptBtn?.dataset.copyPrompt) {
      e.stopPropagation();
      const it = items.find((x) => x.id === copyPromptBtn.dataset.copyPrompt);
      if (it) void copyText(it.prompt || it.cleanPrompt || it.title, '已复制完整 Prompt');
      return;
    }
    const card = target.closest<HTMLElement>('[data-item-id]');
    if (card?.dataset.itemId) void openDetail(card.dataset.itemId);
  });

  elBtnBatchCompare.addEventListener('click', () => void openCompareModal());
  $('btn-batch-moodboard').addEventListener('click', () => openAssignMoodboardModal(Array.from(selectedIds)));
  elBtnBatchContext.addEventListener('click', () => void attachItemsToContext(items.filter((it) => selectedIds.has(it.id))));
  elBtnBatchChatCompare.addEventListener('click', () =>
    void sendItemsToChat(items.filter((it) => selectedIds.has(it.id)), 'compare'),
  );
  $('btn-batch-export').addEventListener('click', () => openExportModal(Array.from(selectedIds)));
  $('btn-batch-delete').addEventListener('click', () => void deleteItemsConfirmed(Array.from(selectedIds)));
  $('btn-batch-clear').addEventListener('click', () => {
    selectedIds.clear();
    renderGallery();
    renderBatchBar();
  });

  $('drawer-backdrop').addEventListener('click', closeDetail);
  $('btn-detail-close').addEventListener('click', closeDetail);
  elDetailStar.addEventListener('click', () => {
    if (!activeDetailId) return;
    const it = items.find((x) => x.id === activeDetailId);
    if (it) void persistItemPatch(it.id, { starred: !it.starred }, true);
  });

  $('modal-close').addEventListener('click', closeModal);
  elModalOverlay.addEventListener('click', (e) => {
    if (e.target === elModalOverlay) closeModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!elModalOverlay.classList.contains('hidden')) closeModal();
      else if (!elDetailDrawer.classList.contains('hidden')) closeDetail();
    }
  });

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      dragDepth++;
      elDropTitle.textContent =
        activeTab === 'moodboards' && activeMoodboardId
          ? '松开即可直接加入当前情绪板'
          : '松开即可导入到 Midjourney Explore 收藏库';
      elDropCurtain.classList.remove('hidden');
    }
  });
  window.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) elDropCurtain.classList.add('hidden');
  });
  window.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    dragDepth = 0;
    elDropCurtain.classList.add('hidden');
    void handleDroppedFiles(e.dataTransfer.files);
  });
}

function applyThemeContext(
  theme?: string,
  variables?: Parameters<typeof applyHostStyleVariables>[0],
): void {
  if (theme === 'dark' || theme === 'light') {
    document.documentElement.dataset.theme = theme;
    applyDocumentTheme(theme);
  }
  if (variables) applyHostStyleVariables(variables);
}

function startRevisionPolling(): void {
  setInterval(async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      const res = await callServer<{
        revision?: number;
        bridgeRunning?: boolean;
        chrome?: ChromeLiveState;
      }>('app_get_revision', {});

      let topbarChanged = false;
      if (typeof res.bridgeRunning === 'boolean' && res.bridgeRunning !== bridge.running) {
        bridge.running = res.bridgeRunning;
        topbarChanged = true;
      }
      if (
        res.chrome &&
        (res.chrome.connected !== bridge.chrome?.connected ||
          res.chrome.hasMidjourneyTab !== bridge.chrome?.hasMidjourneyTab)
      ) {
        bridge.chrome = res.chrome;
        topbarChanged = true;
      }
      if (topbarChanged) {
        renderTopbar();
        if (activeTab === 'create') renderCreateWorkspace();
      }

      if (typeof res.revision === 'number' && res.revision > knownRevision) {
        const prevItems = items.length;
        const prevMbs = moodboards.length;
        const boot = await callServer<BootstrapPayload>('app_get_bootstrap', {});
        applyBootstrap(boot);
        if (boot.moodboards.length > prevMbs) {
          toast(`已同步新的 Moodboard 情绪板！`, 'success');
        } else if (boot.items.length > prevItems) {
          toast(`已同步 ${boot.items.length - prevItems} 张新图片！`, 'success');
        }
      }
    } catch {
      // ignore transient poll failures
    }
  }, 2000);
}

async function boot(): Promise<void> {
  bindEvents();

  let pendingToolOpts: {
    initialTab?: StudioTab;
    initialFilter?: Partial<LibraryFilters>;
    initialSelectedId?: string;
    initialMoodboardId?: string;
    prefillPrompt?: string;
  } = {};

  app.ontoolinput = () => {};
  app.ontoolresult = (result) => {
    const sc = (result as {
      structuredContent?: {
        initialTab?: StudioTab;
        initialFilter?: Partial<LibraryFilters>;
        initialSelectedId?: string;
        initialMoodboardId?: string;
        prefillPrompt?: string;
      };
    }).structuredContent;
    if (!sc) return;
    pendingToolOpts = sc;
    if (sc.initialFilter) {
      Object.assign(filters, sc.initialFilter);
      syncFilterInputsFromState();
    }
    if (sc.prefillPrompt) imagineDraft.prompt = sc.prefillPrompt;
    if (sc.initialMoodboardId) activeMoodboardId = sc.initialMoodboardId;
    if (sc.initialTab) setActiveTab(sc.initialTab);
    else renderAll();
    if (sc.initialSelectedId && items.some((x) => x.id === sc.initialSelectedId)) {
      void openDetail(sc.initialSelectedId);
    }
  };

  app.onhostcontextchanged = (ctx) => {
    applyThemeContext(ctx.theme, ctx.styles?.variables);
  };

  try {
    await app.connect();
    const ctx = app.getHostContext();
    applyThemeContext(ctx?.theme, ctx?.styles?.variables);

    const caps = app.getHostCapabilities() as Record<string, unknown> | undefined;
    canMessage = Boolean(caps?.message);
    canUpdateContext = Boolean(caps?.updateModelContext);
    canOpenLinks = Boolean(caps?.openLinks);

    const bootstrap = await callServer<BootstrapPayload>('app_get_bootstrap', {});
    Object.assign(bootstrap, pendingToolOpts);
    applyBootstrap(bootstrap);

    startRevisionPolling();
  } catch (err) {
    elStatSummary.textContent = '连接宿主失败';
    toast(err instanceof Error ? err.message : '初始化失败', 'error');
  }
}

void boot();
