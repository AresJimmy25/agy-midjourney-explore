import { BUILTIN_MJ_MODELS, composeMidjourneyCommand } from '../shared/mjParser.js';
import type {
  BridgeStatus,
  GenerationJob,
  ImagineDraftParams,
  ImagineRefSlot,
  JobActionKind,
  MidjourneyItem,
  Moodboard,
  WebAccountSnapshot,
} from '../shared/types.js';

export interface CreateViewDeps {
  root: HTMLElement;
  draft: ImagineDraftParams;
  items: () => MidjourneyItem[];
  moodboards: () => Moodboard[];
  generations: () => GenerationJob[];
  bridge: () => BridgeStatus;
  webAccount: () => WebAccountSnapshot;
  thumbCache: Map<string, string>;
  canMessage: () => boolean;
  esc: (v: unknown) => string;
  onDraftChange: () => void;
  onSubmitGeneration: () => Promise<void>;
  onRetryGeneration: (id: string) => Promise<void>;
  onDeleteGeneration: (id: string) => Promise<void>;
  onSyncMyCreations: () => Promise<void>;
  onRunJobAction: (jobId: string, imageIndex: number, action: JobActionKind, sourceItemId?: string) => Promise<void>;
  onOpenRefPicker: (kind: ImagineRefSlot['kind']) => void;
  onUploadLocalRefFile: (file: File, kind: ImagineRefSlot['kind']) => Promise<void>;
  onOpenAddRefUrl: (kind: ImagineRefSlot['kind']) => void;
  onCopy: (text: string, label?: string) => Promise<void>;
  onOpenExternal: (url: string) => Promise<void>;
  onOpenItemDetail: (itemId: string) => void;
  onRefinePromptInChat: (composed: string) => Promise<void>;
  onLoadDraftFromJob: (job: GenerationJob) => void;
  onRequestThumbs: (ids: string[]) => void;
}

const AR_PRESETS = ['9:16', '2:3', '3:4', '4:5', '1:1', '4:3', '3:2', '16:9', '21:9'];

const QUICK_RECIPES: Array<{ label: string; patch: Partial<ImagineDraftParams> }> = [
  { label: '电影宽银幕 v9', patch: { ar: '16:9', version: '9', raw: true, thinking: false, stylize: 150, chaos: 0, weird: 0 } },
  { label: '深度思考 v9 Thinking', patch: { ar: '16:9', version: '9', raw: false, thinking: true, stylize: 200, chaos: 0, weird: 0 } },
  { label: '经典风格 v8.2', patch: { ar: '9:16', version: '8.2', raw: false, thinking: false, stylize: 250, chaos: 5, weird: 0 } },
  { label: '二次元 Niji 7', patch: { ar: '2:3', version: 'niji7', raw: false, thinking: false, stylize: 200, chaos: 0, weird: 0 } },
  { label: '无缝材质 Tile', patch: { ar: '1:1', version: '9', raw: true, tile: true, stylize: 100 } },
];

function buildModelOptions(syncedModels: string[] | undefined, currentVersion: string): Array<{ id: string; label: string }> {
  const knownMap = new Map(BUILTIN_MJ_MODELS.map((m) => [m.id.toLowerCase(), m]));
  const result: Array<{ id: string; label: string }> = [];
  const added = new Set<string>();

  const addId = (rawId: string) => {
    const id = rawId.trim();
    if (!id) return;
    const key = id.toLowerCase();
    if (added.has(key)) return;
    added.add(key);
    const known = knownMap.get(key);
    if (known) {
      result.push(known);
    } else {
      const nijiM = id.match(/^niji\s*([0-9.]+)$/i);
      result.push({
        id,
        label: nijiM ? `Niji ${nijiM[1]}（网页同步）` : `Model v ${id}（网页同步）`,
      });
    }
  };

  // Surface any brand-new models dynamically detected from Midjourney Web first
  for (const m of syncedModels || []) {
    if (!knownMap.has(m.toLowerCase())) addId(m);
  }
  for (const m of BUILTIN_MJ_MODELS) addId(m.id);
  if (currentVersion) addId(currentVersion);
  return result;
}

function formatVersionBadge(ver: string): string {
  const nijiM = (ver || '').match(/^niji\s*([0-9.]+)$/i);
  return nijiM ? `Niji ${nijiM[1]}` : `v ${ver || '9'}`;
}

const STATUS_LABELS: Record<GenerationJob['status'], string> = {
  queued: '排队等待 Chrome',
  dispatched: '已发往 Chrome',
  running: '网页端生成中',
  completed: '已完成并回传',
  needs_login: '需在 Chrome 登录/验证',
  failed: '执行失败',
};

function refKindLabel(kind: ImagineRefSlot['kind']): string {
  if (kind === 'image') return '垫图';
  if (kind === 'sref') return '--sref';
  if (kind === 'oref') return '--oref';
  return '--cref';
}

export function renderCreateView(deps: CreateViewDeps): void {
  const { root, draft, esc } = deps;
  const allItems = deps.items();
  const allMbs = deps.moodboards();
  const gens = deps.generations();
  const br = deps.bridge();
  const acc = deps.webAccount();

  // Compute fallback URLs for local Moodboards without official --p code
  const fallbackMap = new Map<string, string[]>();
  for (const mbId of draft.moodboardIds) {
    const mb = allMbs.find((m) => m.id === mbId);
    if (!mb || mb.mjCode) continue;
    const urls: string[] = [];
    for (const id of mb.itemIds) {
      const it = allItems.find((x) => x.id === id);
      if (!it) continue;
      if (it.params.sref.length) urls.push(it.params.sref[0]);
      else if (it.imageUrl) urls.push(it.imageUrl);
      if (urls.length >= 4) break;
    }
    fallbackMap.set(mb.id, urls);
  }

  const composed = composeMidjourneyCommand(draft, allMbs, fallbackMap);
  const hasImageRef = draft.refs.some((r) => r.kind === 'image');
  const hasSref = draft.refs.some((r) => r.kind === 'sref') || fallbackMap.size > 0;
  const hasOref = draft.refs.some((r) => r.kind === 'oref');
  const hasCref = draft.refs.some((r) => r.kind === 'cref');

  const chromeReady = br.chrome?.connected && br.chrome?.hasMidjourneyTab;
  const accountTag = acc.username
    ? `@${acc.username}${acc.plan ? ` · ${acc.plan}` : ''}${acc.fastTimeRemaining ? ` · Fast ${acc.fastTimeRemaining}` : ''}`
    : '';
  const chromeBannerText = chromeReady
    ? `${accountTag ? `${accountTag} · ` : ''}已连线 Midjourney 网页真实生图模型`
    : br.chrome?.connected
      ? 'Chrome 扩展在线（提交时将自动打开 alpha.midjourney.com/imagine）'
      : '尚未检测到 Chrome 扩展心跳（请在 Chrome 刷新扩展并打开 Midjourney 网页）';

  const neededThumbs: string[] = [];
  for (const r of draft.refs) {
    if (r.itemId && !deps.thumbCache.has(r.itemId)) neededThumbs.push(r.itemId);
  }
  for (const g of gens) {
    for (const id of g.resultItemIds) {
      if (!deps.thumbCache.has(id)) neededThumbs.push(id);
    }
  }
  if (neededThumbs.length > 0) deps.onRequestThumbs(neededThumbs);

  root.innerHTML = `
    <div class="create-layout">
      <div class="composer-card">
        <div class="composer-top">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <strong style="font-size:14px;">Midjourney 网页端生图工作台</strong>
            <div class="chip-strip">
              ${QUICK_RECIPES.map(
                (r, idx) => `<button class="chip-btn" data-recipe="${idx}" title="套用参数配方">${esc(r.label)}</button>`,
              ).join('')}
            </div>
          </div>
          <div class="chrome-banner ${chromeReady ? 'ready' : ''}">
            <span class="status-dot ${chromeReady ? 'online' : br.chrome?.connected ? 'chrome-live' : ''}"></span>
            <span>${esc(chromeBannerText)}</span>
            ${
              !chromeReady
                ? `<button class="ghost-btn" style="padding:1px 6px;font-size:11px;" data-open-url="https://alpha.midjourney.com/imagine">打开网页 ↗</button>`
                : ''
            }
          </div>
        </div>

        <textarea id="cr-prompt" class="prompt-box" placeholder="输入画面描述提示词（支持中英文；下方参数会自动拼装，也可直接手写 --flags）…">${esc(draft.prompt)}</textarea>

        <!-- Multi-slot Reference & Moodboard Tray -->
        <div class="refs-tray">
          <span class="row-label">参考槽位</span>
          ${draft.moodboardIds
            .map((mbId) => {
              const mb = allMbs.find((m) => m.id === mbId);
              if (!mb) return '';
              return `
                <span class="ref-chip">
                  <span class="ref-chip-kind">Moodboard</span>
                  <span class="ref-chip-label">${esc(mb.name)}${mb.mjCode ? ` (--p ${esc(mb.mjCode)})` : ' (视觉参考)'}</span>
                  <button data-remove-mb="${esc(mb.id)}" title="移除情绪板">×</button>
                </span>`;
            })
            .join('')}
          ${draft.refs
            .map((r) => {
              const thumb = r.itemId ? deps.thumbCache.get(r.itemId) : undefined;
              return `
                <span class="ref-chip">
                  ${thumb ? `<img src="${thumb}" alt="" />` : ''}
                  <span class="ref-chip-kind">${refKindLabel(r.kind)}</span>
                  <span class="ref-chip-label" title="${esc(r.value)}">${esc(r.label || r.value)}</span>
                  <button data-remove-ref="${esc(r.id)}" title="移除参考">×</button>
                </span>`;
            })
            .join('')}

          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-left:auto;">
            <label class="pill-btn accent" title="直接上传本地图片到 Midjourney 网页端作为垫图">
              <span>+ 本地上传垫图</span>
              <input id="cr-upload-local-ref" type="file" accept="image/*" style="display:none;" />
            </label>
            <button class="pill-btn" id="cr-pick-image">+ 灵感库垫图</button>
            <button class="pill-btn" id="cr-pick-sref">+ 风格 --sref</button>
            <button class="pill-btn" id="cr-pick-oref">+ 主体 --oref</button>
            <button class="pill-btn" id="cr-add-manual-ref">+ URL/码</button>
            <select id="cr-mount-mb" class="select-ctrl" style="padding:3px 7px;font-size:11.5px;">
              <option value="">+ 挂载情绪板 (${allMbs.length})</option>
              ${allMbs
                .map(
                  (m) =>
                    `<option value="${esc(m.id)}">${esc(m.name)}${m.mjCode ? ` (--p ${esc(m.mjCode)})` : ` (${m.itemIds.length}图)`}</option>`,
                )
                .join('')}
            </select>
          </div>
        </div>

        <!-- Full Midjourney Web Parameter Dock -->
        <div class="param-dock">
          <!-- Aspect Ratio -->
          <div class="param-group">
            <div class="param-group-title">
              <span>画幅比例 Aspect Ratio</span>
              <span class="slider-val">--ar ${esc(draft.ar || '1:1')}</span>
            </div>
            <div class="ar-grid">
              ${AR_PRESETS.map(
                (ar) => `<button class="ar-btn ${draft.ar === ar ? 'active' : ''}" data-ar="${ar}">${ar}</button>`,
              ).join('')}
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="meta-badge">自定义:</span>
              <input id="cr-ar-custom" class="field-input" style="padding:3px 7px;font-size:11.5px;width:90px;" value="${esc(draft.ar)}" placeholder="如 2.39:1" />
            </div>
          </div>

          <!-- Model & Mode -->
          <div class="param-group">
            <div class="param-group-title">
              <span>模型与模式 Model</span>
              <span class="slider-val">${esc(formatVersionBadge(draft.version))}</span>
            </div>
            <div style="display:grid;grid-template-columns:1.25fr 1fr;gap:6px;">
              <select id="cr-version" class="select-ctrl">
                ${buildModelOptions(acc.availableModels, draft.version)
                  .map(
                    (m) =>
                      `<option value="${esc(m.id)}" ${draft.version.toLowerCase() === m.id.toLowerCase() ? 'selected' : ''}>${esc(m.label)}</option>`,
                  )
                  .join('')}
              </select>
              <select id="cr-speed" class="select-ctrl">
                <option value="" ${!draft.speed ? 'selected' : ''}>速度：默认</option>
                <option value="fast" ${draft.speed === 'fast' ? 'selected' : ''}>Fast (--fast)</option>
                <option value="relax" ${draft.speed === 'relax' ? 'selected' : ''}>Relax (--relax)</option>
                <option value="turbo" ${draft.speed === 'turbo' ? 'selected' : ''}>Turbo (--turbo)</option>
              </select>
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="meta-badge">自定义版本:</span>
              <input id="cr-version-custom" class="field-input" style="padding:3px 7px;font-size:11.5px;flex:1;" value="${esc(draft.version)}" placeholder="支持任意版本号，如 9 / 8.2 / niji7 / 9.1" />
            </div>
            <div class="toggle-strip">
              <button class="toggle-pill ${draft.thinking ? 'active' : ''}" id="cr-toggle-thinking" title="Midjourney V9 深度思考模式 (--thinking)">🧠 Thinking</button>
              <button class="toggle-pill ${draft.raw ? 'active' : ''}" id="cr-toggle-raw">Raw 模式</button>
              <button class="toggle-pill ${draft.personalizeGlobal ? 'active' : ''}" id="cr-toggle-p">Personalize --p</button>
              <button class="toggle-pill ${draft.draft ? 'active' : ''}" id="cr-toggle-draft">Draft 草图</button>
              <button class="toggle-pill ${draft.tile ? 'active' : ''}" id="cr-toggle-tile">Tile 无缝</button>
              <button class="toggle-pill ${draft.stealth ? 'active' : ''}" id="cr-toggle-stealth">Stealth 私密</button>
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="meta-badge">视频动态:</span>
              <select id="cr-video-mode" class="select-ctrl" style="padding:3px 6px;font-size:11.5px;flex:1;">
                <option value="" ${!draft.videoMode ? 'selected' : ''}>静态生图（默认）</option>
                <option value="low" ${draft.videoMode === 'low' ? 'selected' : ''}>🎬 Video Low Motion</option>
                <option value="high" ${draft.videoMode === 'high' ? 'selected' : ''}>🎬 Video High Motion</option>
              </select>
            </div>
          </div>

          <!-- Aesthetics Sliders -->
          <div class="param-group">
            <div class="param-group-title">
              <span>美学滑杆 Aesthetics</span>
            </div>
            <div class="slider-row">
              <div class="slider-head"><span>Stylization 风格化 (--s)</span><span class="slider-val" id="cr-val-s">${draft.stylize}</span></div>
              <input id="cr-s" type="range" min="0" max="1000" step="10" value="${draft.stylize}" />
            </div>
            <div class="slider-row">
              <div class="slider-head"><span>Weirdness 怪诞度 (--w)</span><span class="slider-val" id="cr-val-w">${draft.weird}</span></div>
              <input id="cr-w" type="range" min="0" max="3000" step="25" value="${draft.weird}" />
            </div>
            <div class="slider-row">
              <div class="slider-head"><span>Variety / Chaos (--c)</span><span class="slider-val" id="cr-val-c">${draft.chaos}</span></div>
              <input id="cr-c" type="range" min="0" max="100" step="1" value="${draft.chaos}" />
            </div>
          </div>

          <!-- Negative, Seed, Quality & Reference Weights -->
          <div class="param-group">
            <div class="param-group-title">
              <span>高级参数 & 权重</span>
            </div>
            <input id="cr-no" class="field-input" style="padding:4px 8px;font-size:12px;" value="${esc(draft.no || '')}" placeholder="负面排除 --no（如：text, watermark, blurry）" />
            <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;">
              <input id="cr-seed" class="field-input" style="padding:4px 7px;font-size:11.5px;" value="${esc(draft.seed || '')}" placeholder="Seed" />
              <select id="cr-quality" class="select-ctrl" style="padding:4px 6px;font-size:11.5px;">
                <option value="" ${!draft.quality ? 'selected' : ''}>质量:默认</option>
                <option value="0.5" ${draft.quality === '0.5' ? 'selected' : ''}>--q 0.5</option>
                <option value="1" ${draft.quality === '1' ? 'selected' : ''}>--q 1</option>
                <option value="2" ${draft.quality === '2' ? 'selected' : ''}>--q 2</option>
              </select>
              <select id="cr-repeat" class="select-ctrl" style="padding:4px 6px;font-size:11.5px;">
                ${[1, 2, 3, 4]
                  .map((n) => `<option value="${n}" ${(draft.repeat || 1) === n ? 'selected' : ''}>批量 ×${n}</option>`)
                  .join('')}
              </select>
            </div>
            ${
              hasSref
                ? `<div class="slider-row">
                     <div class="slider-head"><span>Style Weight (--sw)</span><span class="slider-val" id="cr-val-sw">${draft.sw ?? 100}</span></div>
                     <input id="cr-sw" type="range" min="0" max="1000" step="10" value="${draft.sw ?? 100}" />
                   </div>`
                : ''
            }
            ${
              hasImageRef
                ? `<div class="slider-row">
                     <div class="slider-head"><span>Image Weight (--iw)</span><span class="slider-val" id="cr-val-iw">${draft.iw ?? 1}</span></div>
                     <input id="cr-iw" type="range" min="0" max="3" step="0.1" value="${draft.iw ?? 1}" />
                   </div>`
                : ''
            }
            ${
              hasOref || hasCref
                ? `<div class="slider-row">
                     <div class="slider-head"><span>${hasOref ? 'Omni Weight (--ow)' : 'Char Weight (--cw)'}</span><span class="slider-val" id="cr-val-ow">${hasOref ? draft.ow ?? 100 : draft.cw ?? 100}</span></div>
                     <input id="cr-ow" type="range" min="0" max="${hasOref ? 1000 : 100}" step="5" value="${hasOref ? draft.ow ?? 100 : draft.cw ?? 100}" />
                   </div>`
                : ''
            }
          </div>
        </div>

        <!-- Live Command Preview -->
        <div class="command-preview">
          <span class="row-label">最终命令</span>
          <code id="cr-command-code">${esc(composed || '（请输入提示词或添加参考图）')}</code>
          <button class="ghost-btn" id="cr-copy-cmd" title="复制完整命令">复制</button>
        </div>

        <div class="composer-footer">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="ghost-btn" id="cr-reset-draft">清空参数</button>
            ${
              deps.canMessage()
                ? `<button class="action-btn" id="cr-chat-refine">💬 发对话润色提示词</button>`
                : ''
            }
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="action-btn" id="cr-copy-and-open">复制并打开 MJ 网页 ↗</button>
            <button class="action-btn primary" id="cr-submit-btn">🚀 提交到 Midjourney 网页端生图</button>
          </div>
        </div>
      </div>

      <!-- Generation History & Synced Outputs -->
      <div class="section-block">
        <div class="section-head">
          <span class="section-title">网页端生图记录与回传成品 (${gens.length})</span>
          <div style="display:flex;align-items:center;gap:6px;">
            <button class="action-btn" id="cr-sync-creations">🔄 从网页端读取我的历史出图</button>
          </div>
        </div>

        ${
          gens.length === 0
            ? `<div class="hint-box">暂无生图记录。填好上方 Prompt 并点击「🚀 提交到 Midjourney 网页端生图」，Chrome 扩展会自动把它填进你已登录的 <code>alpha.midjourney.com/imagine</code> 输入框提交，并把生成的成图自动同步回这里。</div>`
            : `<div class="gen-list">
                ${gens
                  .map((g) => {
                    const outputs = g.resultItemIds
                      .map((id) => allItems.find((x) => x.id === id))
                      .filter((x): x is MidjourneyItem => Boolean(x));
                    const mjUrl = g.mjJobId
                      ? `https://alpha.midjourney.com/jobs/${g.mjJobId}`
                      : 'https://alpha.midjourney.com/imagine';
                    return `
                      <div class="gen-card" data-gen-id="${esc(g.id)}">
                        <div class="gen-head">
                          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                            <span class="gen-status ${esc(g.status)}">${esc(STATUS_LABELS[g.status] || g.status)}${g.status === 'running' && g.progress ? ` ${g.progress}%` : ''}</span>
                            ${g.moodboardNames.map((n) => `<span class="mini-tag sref">🎭 ${esc(n)}</span>`).join('')}
                            <span class="meta-badge">${new Date(g.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                          </div>
                          <div style="display:flex;gap:4px;flex-wrap:wrap;">
                            <button class="ghost-btn" data-gen-reuse="${esc(g.id)}">载入参数</button>
                            <button class="ghost-btn" data-gen-retry="${esc(g.id)}">重试/再生成</button>
                            <button class="ghost-btn" data-open-url="${esc(mjUrl)}">网页精修 ↗</button>
                            <button class="ghost-btn" data-gen-del="${esc(g.id)}" style="color:var(--danger);">删除</button>
                          </div>
                        </div>
                        <div class="gen-command">${esc(g.composedCommand)}</div>
                        ${g.statusMessage ? `<div class="meta-badge">${esc(g.statusMessage)}</div>` : ''}
                        ${
                          outputs.length > 0
                            ? `<div class="gen-results-grid">
                                ${outputs
                                  .map((it) => {
                                    const src = deps.thumbCache.get(it.id);
                                    return `
                                      <div class="gen-result-tile" data-open-item="${esc(it.id)}">
                                        ${src ? `<img src="${src}" alt="${esc(it.title)}" />` : `<div class="card-placeholder" style="height:120px;">加载中…</div>`}
                                        <div class="gen-result-actions">
                                          <span class="mini-tag">#${(it.imageIndex ?? 0) + 1}</span>
                                          <button class="ghost-btn" style="padding:1px 5px;font-size:11px;" data-open-url="${esc(it.sourceUrl || mjUrl)}">网页 ↗</button>
                                        </div>
                                        ${
                                          it.jobId
                                            ? `<div class="job-action-bar">
                                                <button class="job-act-btn" data-job-act="upscale_4k" data-job-id="${esc(it.jobId)}" data-job-idx="${it.imageIndex ?? 0}" data-item-id="${esc(it.id)}" title="V9 4K 超清放大">4K放大</button>
                                                <button class="job-act-btn" data-job-act="upscale_subtle" data-job-id="${esc(it.jobId)}" data-job-idx="${it.imageIndex ?? 0}" data-item-id="${esc(it.id)}" title="网页端 Upscale Subtle">U·精细</button>
                                                <button class="job-act-btn" data-job-act="upscale_creative" data-job-id="${esc(it.jobId)}" data-job-idx="${it.imageIndex ?? 0}" data-item-id="${esc(it.id)}" title="网页端 Upscale Creative">U·创意</button>
                                                <button class="job-act-btn" data-job-act="vary_subtle" data-job-id="${esc(it.jobId)}" data-job-idx="${it.imageIndex ?? 0}" data-item-id="${esc(it.id)}" title="网页端 Vary Subtle">V·微调</button>
                                                <button class="job-act-btn" data-job-act="vary_strong" data-job-id="${esc(it.jobId)}" data-job-idx="${it.imageIndex ?? 0}" data-item-id="${esc(it.id)}" title="网页端 Vary Strong">V·强变</button>
                                                <button class="job-act-btn" data-job-act="animate_low" data-job-id="${esc(it.jobId)}" data-job-idx="${it.imageIndex ?? 0}" data-item-id="${esc(it.id)}" title="网页端 Animate 转视频">🎬视频</button>
                                              </div>`
                                            : ''
                                        }
                                      </div>`;
                                  })
                                  .join('')}
                              </div>`
                            : ''
                        }
                      </div>`;
                  })
                  .join('')}
              </div>`
        }
      </div>
    </div>
  `;

  // Wire composer events
  const promptEl = root.querySelector<HTMLTextAreaElement>('#cr-prompt');
  const cmdCodeEl = root.querySelector<HTMLElement>('#cr-command-code');
  const refreshPreview = () => {
    if (cmdCodeEl) {
      cmdCodeEl.textContent = composeMidjourneyCommand(draft, allMbs, fallbackMap) || '（请输入提示词或添加参考图）';
    }
  };

  promptEl?.addEventListener('input', () => {
    draft.prompt = promptEl.value;
    refreshPreview();
  });

  root.querySelectorAll<HTMLButtonElement>('[data-recipe]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.recipe);
      const rec = QUICK_RECIPES[idx];
      if (!rec) return;
      Object.assign(draft, rec.patch);
      deps.onDraftChange();
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-ar]').forEach((btn) => {
    btn.addEventListener('click', () => {
      draft.ar = btn.dataset.ar || '16:9';
      deps.onDraftChange();
    });
  });

  const arCustom = root.querySelector<HTMLInputElement>('#cr-ar-custom');
  arCustom?.addEventListener('change', () => {
    if (arCustom.value.trim()) {
      draft.ar = arCustom.value.trim();
      deps.onDraftChange();
    }
  });

  root.querySelector<HTMLSelectElement>('#cr-version')?.addEventListener('change', (e) => {
    draft.version = (e.target as HTMLSelectElement).value;
    deps.onDraftChange();
  });

  const verCustom = root.querySelector<HTMLInputElement>('#cr-version-custom');
  verCustom?.addEventListener('change', () => {
    const val = verCustom.value.trim().replace(/^--?(?:v|version)\s*/i, '');
    if (val) {
      draft.version = val;
      deps.onDraftChange();
    }
  });

  root.querySelector<HTMLSelectElement>('#cr-speed')?.addEventListener('change', (e) => {
    draft.speed = (e.target as HTMLSelectElement).value as ImagineDraftParams['speed'];
    refreshPreview();
  });

  root.querySelector('#cr-toggle-thinking')?.addEventListener('click', () => {
    draft.thinking = !draft.thinking;
    deps.onDraftChange();
  });
  root.querySelector('#cr-toggle-raw')?.addEventListener('click', () => {
    draft.raw = !draft.raw;
    deps.onDraftChange();
  });
  root.querySelector('#cr-toggle-p')?.addEventListener('click', () => {
    draft.personalizeGlobal = !draft.personalizeGlobal;
    deps.onDraftChange();
  });
  root.querySelector('#cr-toggle-draft')?.addEventListener('click', () => {
    draft.draft = !draft.draft;
    deps.onDraftChange();
  });
  root.querySelector('#cr-toggle-tile')?.addEventListener('click', () => {
    draft.tile = !draft.tile;
    deps.onDraftChange();
  });
  root.querySelector('#cr-toggle-stealth')?.addEventListener('click', () => {
    draft.stealth = !draft.stealth;
    deps.onDraftChange();
  });
  root.querySelector<HTMLSelectElement>('#cr-video-mode')?.addEventListener('change', (e) => {
    draft.videoMode = (e.target as HTMLSelectElement).value as ImagineDraftParams['videoMode'];
    refreshPreview();
  });

  const wireSlider = (id: string, valId: string, setter: (v: number) => void) => {
    const el = root.querySelector<HTMLInputElement>(`#${id}`);
    const out = root.querySelector<HTMLElement>(`#${valId}`);
    el?.addEventListener('input', () => {
      const v = Number(el.value);
      setter(v);
      if (out) out.textContent = String(v);
      refreshPreview();
    });
  };
  wireSlider('cr-s', 'cr-val-s', (v) => (draft.stylize = v));
  wireSlider('cr-w', 'cr-val-w', (v) => (draft.weird = v));
  wireSlider('cr-c', 'cr-val-c', (v) => (draft.chaos = v));
  wireSlider('cr-sw', 'cr-val-sw', (v) => (draft.sw = v));
  wireSlider('cr-iw', 'cr-val-iw', (v) => (draft.iw = v));
  wireSlider('cr-ow', 'cr-val-ow', (v) => {
    if (hasOref) draft.ow = v;
    else draft.cw = v;
  });

  root.querySelector<HTMLInputElement>('#cr-no')?.addEventListener('input', (e) => {
    draft.no = (e.target as HTMLInputElement).value;
    refreshPreview();
  });
  root.querySelector<HTMLInputElement>('#cr-seed')?.addEventListener('input', (e) => {
    draft.seed = (e.target as HTMLInputElement).value;
    refreshPreview();
  });
  root.querySelector<HTMLSelectElement>('#cr-quality')?.addEventListener('change', (e) => {
    draft.quality = (e.target as HTMLSelectElement).value;
    refreshPreview();
  });
  root.querySelector<HTMLSelectElement>('#cr-repeat')?.addEventListener('change', (e) => {
    draft.repeat = Number((e.target as HTMLSelectElement).value) || 1;
    refreshPreview();
  });

  // Ref tray buttons
  root.querySelector<HTMLInputElement>('#cr-upload-local-ref')?.addEventListener('change', (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (file) void deps.onUploadLocalRefFile(file, 'image');
  });
  root.querySelector('#cr-pick-image')?.addEventListener('click', () => deps.onOpenRefPicker('image'));
  root.querySelector('#cr-pick-sref')?.addEventListener('click', () => deps.onOpenRefPicker('sref'));
  root.querySelector('#cr-pick-oref')?.addEventListener('click', () => deps.onOpenRefPicker('oref'));
  root.querySelector('#cr-add-manual-ref')?.addEventListener('click', () => deps.onOpenAddRefUrl('sref'));
  root.querySelector('#cr-sync-creations')?.addEventListener('click', () => void deps.onSyncMyCreations());

  root.querySelectorAll<HTMLButtonElement>('[data-job-act]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const jobId = btn.dataset.jobId;
      const act = btn.dataset.jobAct as JobActionKind | undefined;
      if (jobId && act) {
        void deps.onRunJobAction(jobId, Number(btn.dataset.jobIdx) || 0, act, btn.dataset.itemId);
      }
    });
  });

  root.querySelector<HTMLSelectElement>('#cr-mount-mb')?.addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    if (val && !draft.moodboardIds.includes(val)) {
      draft.moodboardIds.push(val);
      deps.onDraftChange();
    }
  });

  root.querySelectorAll<HTMLButtonElement>('[data-remove-mb]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.removeMb;
      draft.moodboardIds = draft.moodboardIds.filter((x) => x !== id);
      deps.onDraftChange();
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-remove-ref]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.removeRef;
      draft.refs = draft.refs.filter((r) => r.id !== id);
      deps.onDraftChange();
    });
  });

  // Footer actions
  root.querySelector('#cr-copy-cmd')?.addEventListener('click', () => {
    const cmd = composeMidjourneyCommand(draft, allMbs, fallbackMap);
    if (cmd) void deps.onCopy(cmd, '已复制完整 Midjourney 生图命令');
  });

  root.querySelector('#cr-copy-and-open')?.addEventListener('click', async () => {
    const cmd = composeMidjourneyCommand(draft, allMbs, fallbackMap);
    if (cmd) await deps.onCopy(cmd, '已复制命令，正在打开 Midjourney 网页端');
    await deps.onOpenExternal('https://alpha.midjourney.com/imagine');
  });

  root.querySelector('#cr-reset-draft')?.addEventListener('click', () => {
    draft.prompt = '';
    draft.no = '';
    draft.seed = '';
    draft.refs = [];
    draft.moodboardIds = [];
    draft.personalizeCodes = [];
    draft.stylize = 100;
    draft.weird = 0;
    draft.chaos = 0;
    draft.raw = false;
    draft.thinking = false;
    draft.draft = false;
    draft.tile = false;
    deps.onDraftChange();
  });

  root.querySelector('#cr-chat-refine')?.addEventListener('click', () => {
    const cmd = composeMidjourneyCommand(draft, allMbs, fallbackMap);
    void deps.onRefinePromptInChat(cmd);
  });

  root.querySelector('#cr-submit-btn')?.addEventListener('click', () => {
    void deps.onSubmitGeneration();
  });

  // Generation history actions
  root.querySelectorAll<HTMLButtonElement>('[data-gen-reuse]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const job = gens.find((g) => g.id === btn.dataset.genReuse);
      if (job) deps.onLoadDraftFromJob(job);
    });
  });
  root.querySelectorAll<HTMLButtonElement>('[data-gen-retry]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.genRetry) void deps.onRetryGeneration(btn.dataset.genRetry);
    });
  });
  root.querySelectorAll<HTMLButtonElement>('[data-gen-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.genDel) void deps.onDeleteGeneration(btn.dataset.genDel);
    });
  });
  root.querySelectorAll<HTMLElement>('[data-open-item]').forEach((tile) => {
    tile.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      if (tile.dataset.openItem) deps.onOpenItemDetail(tile.dataset.openItem);
    });
  });
}
