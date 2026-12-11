import type { MidjourneyItem, Moodboard } from '../shared/types.js';

export interface MoodboardsViewDeps {
  root: HTMLElement;
  moodboards: () => Moodboard[];
  items: () => MidjourneyItem[];
  activeMoodboardId: () => string | null;
  thumbCache: Map<string, string>;
  canMessage: () => boolean;
  esc: (v: unknown) => string;
  onSelectMoodboard: (id: string | null) => void;
  onOpenCreateMoodboardModal: () => void;
  onSyncWebMoodboards: () => Promise<void>;
  onUpdateMoodboard: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onDeleteMoodboard: (id: string) => Promise<void>;
  onRemoveItemFromMoodboard: (moodboardId: string, itemId: string) => Promise<void>;
  onOpenAddItemsPicker: (moodboardId: string) => void;
  onOpenUploadToMoodboard: (moodboardId: string) => void;
  onUseMoodboardInCreate: (moodboardId: string) => void;
  onExportMoodboard: (moodboardId: string) => void;
  onSendMoodboardToChat: (moodboard: Moodboard) => Promise<void>;
  onOpenItemDetail: (itemId: string) => void;
  onMountItemToCreate: (item: MidjourneyItem, kind: 'image' | 'sref') => void;
  onCopy: (text: string, label?: string) => Promise<void>;
  onRequestThumbs: (ids: string[]) => void;
}

export function renderMoodboardsView(deps: MoodboardsViewDeps): void {
  const { root, esc } = deps;
  const allMbs = deps.moodboards();
  const allItems = deps.items();
  const activeId = deps.activeMoodboardId();

  // Request thumbs for visible Moodboard covers or active board members
  const needed: string[] = [];
  if (activeId) {
    const activeMb = allMbs.find((m) => m.id === activeId);
    if (activeMb) {
      for (const id of activeMb.itemIds) {
        if (!deps.thumbCache.has(id)) needed.push(id);
      }
    }
  } else {
    for (const mb of allMbs) {
      for (const id of mb.itemIds.slice(0, 4)) {
        if (!deps.thumbCache.has(id)) needed.push(id);
      }
    }
  }
  if (needed.length > 0) deps.onRequestThumbs(needed);

  if (activeId) {
    const mb = allMbs.find((m) => m.id === activeId);
    if (!mb) {
      deps.onSelectMoodboard(null);
      return;
    }
    renderMoodboardDetail(deps, mb, allItems);
    return;
  }

  root.innerHTML = `
    <div class="mb-layout">
      <div class="mb-header">
        <div>
          <strong style="font-size:15px;">情绪板 Moodboards (${allMbs.length})</strong>
          <div class="meta-badge">支持本地自建视觉画风板，也支持在 Chrome 访问 <code>alpha.midjourney.com/personalize</code> 一键同步网页端 Moodboards 与 <code>--p</code> 代码</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="action-btn primary" id="mb-btn-sync-web">🔄 一键从网页端读取全部 Moodboards</button>
          <button class="action-btn" id="mb-btn-create">+ 新建情绪板</button>
          <button class="ghost-btn" data-open-url="https://alpha.midjourney.com/personalize">打开 MJ 网页 ↗</button>
        </div>
      </div>

      ${
        allMbs.length === 0
          ? `<div class="empty-state">
              <h3>还没有 Moodboard 情绪板</h3>
              <p>情绪板可以把一组同一画风的参考图打包管理，自动生成整板 6 色主色调色卡，并一键挂载到「生图 Create」或整板发进对话做风格指导。</p>
              <div class="empty-actions">
                <button class="action-btn primary" id="mb-empty-sync-web">🔄 一键从网页端读取 Moodboards</button>
                <button class="action-btn" id="mb-empty-create">+ 本地新建情绪板</button>
              </div>
            </div>`
          : `<div class="mb-grid">
              ${allMbs
                .map((mb) => {
                  const coverIds = mb.itemIds.slice(0, 4);
                  const cells = [0, 1, 2, 3].map((idx) => {
                    const id = coverIds[idx];
                    const src = id ? deps.thumbCache.get(id) : undefined;
                    if (src) return `<div class="mb-collage-cell"><img src="${src}" alt="" /></div>`;
                    return `<div class="mb-collage-cell">${idx === 0 && coverIds.length === 0 ? '空画板' : ''}</div>`;
                  });
                  const paletteBar =
                    mb.palette.length > 0
                      ? `<div class="palette-bar">${mb.palette
                          .map((s) => `<span class="palette-seg" style="background:${esc(s.hex)}" title="${esc(s.hex)}"></span>`)
                          .join('')}</div>`
                      : '';
                  return `
                    <article class="mb-card" data-open-mb="${esc(mb.id)}">
                      <div class="mb-collage">${cells.join('')}</div>
                      ${paletteBar}
                      <div class="mb-card-body">
                        <div class="mb-card-top">
                          <span class="mb-name">${esc(mb.name)}</span>
                          <span class="mini-tag">${mb.itemIds.length} 图</span>
                        </div>
                        ${mb.description ? `<div class="meta-badge" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(mb.description)}</div>` : ''}
                        <div class="card-badges">
                          ${
                            mb.mjCode
                              ? `<span class="mini-tag sref" data-copy="--p ${esc(mb.mjCode)}" title="点击复制 --p ${esc(mb.mjCode)}">--p ${esc(mb.mjCode)}</span>`
                              : `<span class="mini-tag">${mb.source === 'web_synced' ? '网页同步' : '本地情绪板'}</span>`
                          }
                          <button class="pill-btn accent" style="margin-left:auto;padding:2px 8px;font-size:11px;" data-use-mb="${esc(mb.id)}">✨ 用它生图</button>
                        </div>
                      </div>
                    </article>`;
                })
                .join('')}
            </div>`
      }
    </div>
  `;

  root.querySelector('#mb-btn-sync-web')?.addEventListener('click', () => void deps.onSyncWebMoodboards());
  root.querySelector('#mb-empty-sync-web')?.addEventListener('click', () => void deps.onSyncWebMoodboards());
  root.querySelector('#mb-btn-create')?.addEventListener('click', deps.onOpenCreateMoodboardModal);
  root.querySelector('#mb-empty-create')?.addEventListener('click', deps.onOpenCreateMoodboardModal);

  root.querySelectorAll<HTMLButtonElement>('[data-use-mb]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.dataset.useMb) deps.onUseMoodboardInCreate(btn.dataset.useMb);
    });
  });

  root.querySelectorAll<HTMLElement>('[data-open-mb]').forEach((card) => {
    card.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-copy], [data-use-mb]')) return;
      if (card.dataset.openMb) deps.onSelectMoodboard(card.dataset.openMb);
    });
  });
}

function renderMoodboardDetail(deps: MoodboardsViewDeps, mb: Moodboard, allItems: MidjourneyItem[]): void {
  const { root, esc } = deps;
  const members = mb.itemIds
    .map((id) => allItems.find((x) => x.id === id))
    .filter((x): x is MidjourneyItem => Boolean(x));

  const hexList = mb.palette.map((s) => s.hex).join(', ');

  root.innerHTML = `
    <div class="mb-layout">
      <div class="mb-header">
        <div style="display:flex;align-items:center;gap:8px;">
          <button class="action-btn" id="mb-back-btn">← 返回情绪板列表</button>
          <span class="mini-tag">${mb.source === 'web_synced' ? '来自 MJ 网页同步' : '本地情绪板'}</span>
          <span class="meta-badge">${members.length} 张参考图</span>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="action-btn primary" id="mb-use-create">✨ 用此 Moodboard 去生图</button>
          <button class="action-btn" id="mb-add-from-lib">+ 从灵感库挑图</button>
          <button class="action-btn" id="mb-upload-img">+ 上传本地图</button>
          ${deps.canMessage() ? `<button class="action-btn" id="mb-send-chat">💬 整板发进对话</button>` : ''}
          <button class="action-btn" id="mb-export-ws">📦 导出整板到工作区</button>
          <button class="action-btn danger" id="mb-delete-btn">删除</button>
        </div>
      </div>

      <div class="mb-detail-card">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div class="section-block">
            <label class="section-title" for="mb-edit-name">情绪板名称</label>
            <input id="mb-edit-name" class="field-input" value="${esc(mb.name)}" />
          </div>
          <div class="section-block">
            <label class="section-title" for="mb-edit-code">Midjourney 官方 Moodboard 代码（用于 --p）</label>
            <div style="display:flex;gap:6px;">
              <input id="mb-edit-code" class="field-input" value="${esc(mb.mjCode || '')}" placeholder="例：m7284910321（无代码时生图将自动挂载板内参考图）" />
              ${
                mb.mjCode
                  ? `<button class="action-btn" data-copy="--p ${esc(mb.mjCode)}">复制 --p</button>`
                  : ''
              }
            </div>
          </div>
        </div>

        <div class="section-block">
          <label class="section-title" for="mb-edit-desc">风格定位与调性说明</label>
          <textarea id="mb-edit-desc" class="field-textarea" style="min-height:50px;" placeholder="描述这个情绪板的色温、材质、镜头语言与适用场景…">${esc(mb.description)}</textarea>
        </div>

        ${
          mb.palette.length > 0
            ? `<div class="section-block">
                <div class="section-head">
                  <span class="section-title">整板聚合 6 色主色调色卡</span>
                  <button class="ghost-btn" id="mb-copy-palette">复制整板色号</button>
                </div>
                <div class="swatch-row">
                  ${mb.palette
                    .map(
                      (s) =>
                        `<button class="swatch-chip" data-copy="${esc(s.hex)}"><span class="swatch-box" style="background:${esc(s.hex)}"></span><span>${esc(s.hex)}</span></button>`,
                    )
                    .join('')}
                </div>
              </div>`
            : `<div class="hint-box">往情绪板里添加参考图后，这里会自动聚合整板的 6 色主色调色卡。</div>`
        }
      </div>

      ${
        members.length === 0
          ? `<div class="empty-state">
              <h3>这块情绪板还没有参考图</h3>
              <p>点击上方「+ 从灵感库挑图」、「+ 上传本地图」，或者直接把本地图片拖进此窗口即可加入。</p>
            </div>`
          : `<div class="mb-board-grid">
              ${members
                .map((it) => {
                  const src = deps.thumbCache.get(it.id);
                  return `
                    <div class="mb-item-tile" data-mb-open-item="${esc(it.id)}">
                      ${src ? `<img src="${src}" alt="${esc(it.title)}" />` : `<div class="card-placeholder" style="height:130px;">加载中…</div>`}
                      ${
                        it.palette.length
                          ? `<div class="palette-bar">${it.palette
                              .map((s) => `<span class="palette-seg" style="background:${esc(s.hex)}"></span>`)
                              .join('')}</div>`
                          : ''
                      }
                      <div class="mb-item-foot">
                        <span style="font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;">${esc(it.title)}</span>
                        <div style="display:flex;gap:2px;">
                          <button class="ghost-btn" style="padding:2px 5px;font-size:11px;" data-mb-sref="${esc(it.id)}" title="用作风格参考 --sref">风格</button>
                          <button class="ghost-btn" style="padding:2px 5px;font-size:11px;color:var(--danger);" data-mb-remove="${esc(it.id)}" title="移出情绪板">×</button>
                        </div>
                      </div>
                    </div>`;
                })
                .join('')}
            </div>`
      }
    </div>
  `;

  root.querySelector('#mb-back-btn')?.addEventListener('click', () => deps.onSelectMoodboard(null));
  root.querySelector('#mb-use-create')?.addEventListener('click', () => deps.onUseMoodboardInCreate(mb.id));
  root.querySelector('#mb-add-from-lib')?.addEventListener('click', () => deps.onOpenAddItemsPicker(mb.id));
  root.querySelector('#mb-upload-img')?.addEventListener('click', () => deps.onOpenUploadToMoodboard(mb.id));
  root.querySelector('#mb-export-ws')?.addEventListener('click', () => deps.onExportMoodboard(mb.id));
  root.querySelector('#mb-send-chat')?.addEventListener('click', () => void deps.onSendMoodboardToChat(mb));
  root.querySelector('#mb-delete-btn')?.addEventListener('click', () => void deps.onDeleteMoodboard(mb.id));
  root.querySelector('#mb-copy-palette')?.addEventListener('click', () => void deps.onCopy(hexList, '已复制整板色号'));

  const nameInput = root.querySelector<HTMLInputElement>('#mb-edit-name');
  const codeInput = root.querySelector<HTMLInputElement>('#mb-edit-code');
  const descInput = root.querySelector<HTMLTextAreaElement>('#mb-edit-desc');

  nameInput?.addEventListener('change', () => void deps.onUpdateMoodboard(mb.id, { name: nameInput.value }));
  codeInput?.addEventListener('change', () =>
    void deps.onUpdateMoodboard(mb.id, { mjCode: codeInput.value.trim() || null }),
  );
  descInput?.addEventListener('change', () => void deps.onUpdateMoodboard(mb.id, { description: descInput.value }));

  root.querySelectorAll<HTMLButtonElement>('[data-mb-remove]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.dataset.mbRemove) void deps.onRemoveItemFromMoodboard(mb.id, btn.dataset.mbRemove);
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-mb-sref]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const it = allItems.find((x) => x.id === btn.dataset.mbSref);
      if (it) deps.onMountItemToCreate(it, 'sref');
    });
  });

  root.querySelectorAll<HTMLElement>('[data-mb-open-item]').forEach((tile) => {
    tile.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      if (tile.dataset.mbOpenItem) deps.onOpenItemDetail(tile.dataset.mbOpenItem);
    });
  });
}
