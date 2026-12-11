(() => {
  const jobMetaMap = new Map();
  const moodboardCache = new Map();
  const savedKeys = new Set();
  const activeGenWatches = new Map();
  const accountSnapshot = {
    availableModels: ['9', '8.2', '8.1', '8', '7', 'niji7', 'niji6', '6.1', '6', '5.2'],
    defaultVersion: '9',
  };

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data) return;

    if (data.__agyMjPassiveMeta && Array.isArray(data.jobs)) {
      for (const j of data.jobs) {
        if (!j || typeof j.jobId !== 'string') continue;
        const prev = jobMetaMap.get(j.jobId) || {};
        const merged = {
          jobId: j.jobId,
          prompt: j.prompt || prev.prompt,
          author: j.author || prev.author,
          width: j.width || prev.width,
          height: j.height || prev.height,
          percentage: j.percentage ?? prev.percentage,
          status: j.status || prev.status,
          isPersonalFeed: Boolean(j.isPersonalFeed || prev.isPersonalFeed),
          imagePaths: Array.isArray(j.imagePaths) && j.imagePaths.length > 0 ? j.imagePaths : prev.imagePaths,
          seenAt: Date.now(),
        };
        jobMetaMap.set(j.jobId, merged);
        checkGenerationWatchMatch(merged);
      }
    }

    if (data.__agyMjMoodboardMeta && Array.isArray(data.boards)) {
      for (const b of data.boards) {
        if (!b || !b.name) continue;
        const key = (b.mjCode || b.name).toLowerCase();
        const prev = moodboardCache.get(key) || { imageUrls: [] };
        moodboardCache.set(key, {
          name: b.name,
          mjCode: b.mjCode || prev.mjCode,
          description: b.description || prev.description || '',
          imageUrls: Array.from(new Set([...(prev.imageUrls || []), ...(b.imageUrls || [])])),
        });
      }
    }

    if (data.__agyMjAccountMeta && data.account) {
      Object.assign(accountSnapshot, data.account);
    }
  });

  function extractJobFromUrl(url) {
    if (!url) return {};
    const cdn = url.match(
      /cdn\.midjourney\.com\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/\d+_(\d+))?/i,
    );
    if (cdn) {
      return { jobId: cdn[1].toLowerCase(), imageIndex: cdn[2] !== undefined ? Number(cdn[2]) : undefined };
    }
    const page = url.match(
      /midjourney\.com\/jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
    );
    if (page) {
      const idx = url.match(/[?&]index=(\d+)/i);
      return { jobId: page[1].toLowerCase(), imageIndex: idx ? Number(idx[1]) : undefined };
    }
    return {};
  }

  function currentExploreTab() {
    try {
      const tab = new URLSearchParams(window.location.search).get('tab');
      if (tab) return tab;
      if (window.location.pathname.includes('/imagine') || window.location.pathname.includes('/organize')) return 'create';
      if (window.location.pathname.includes('/personalize')) return 'moodboard';
      if (window.location.pathname.includes('/jobs/')) return 'job';
    } catch {
      // ignore
    }
    return 'top';
  }

  function buildHighResUrl(imgSrc, jobId, imageIndex) {
    if (jobId && imageIndex !== undefined) {
      return `https://cdn.midjourney.com/${jobId}/0_${imageIndex}.webp`;
    }
    if (imgSrc) {
      return imgSrc.replace(/_\d+_N(\.(?:webp|png|jpe?g))$/i, '$1');
    }
    return imgSrc;
  }

  function normalizeCoreText(str) {
    return String(str || '')
      .replace(/--[a-zA-Z]+\s+[^\s]+/g, '')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/[^a-zA-Z0-9\u4e00-\u9fff]+/g, ' ')
      .trim()
      .toLowerCase()
      .slice(0, 64);
  }

  function checkGenerationWatchMatch(jobMeta) {
    if (activeGenWatches.size === 0 || !jobMeta.prompt) return;
    const jobCore = normalizeCoreText(jobMeta.prompt);
    if (!jobCore) return;

    for (const [genId, watch] of activeGenWatches.entries()) {
      if (Date.now() - watch.startedAt > 12 * 60 * 1000) {
        activeGenWatches.delete(genId);
        continue;
      }
      const isNewAfterAction = watch.isAction && jobMeta.jobId !== watch.sourceJobId && jobMeta.seenAt >= watch.startedAt;
      const matches =
        watch.reportedJobId === jobMeta.jobId ||
        isNewAfterAction ||
        (watch.promptCore &&
          (jobCore.includes(watch.promptCore.slice(0, 26)) || watch.promptCore.includes(jobCore.slice(0, 26))));
      if (!matches) continue;

      watch.reportedJobId = jobMeta.jobId;
      const isDone =
        jobMeta.percentage === 100 ||
        (typeof jobMeta.status === 'string' && /complete|done|success/i.test(jobMeta.status));

      if (!isDone) {
        chrome.runtime.sendMessage({
          type: 'REPORT_GEN_STATUS',
          genId,
          status: 'running',
          progress: jobMeta.percentage || 25,
          mjJobId: jobMeta.jobId,
          statusMessage: `Midjourney 网页端正在生成中${jobMeta.percentage ? ` (${jobMeta.percentage}%)` : ''}…`,
        });
        return;
      }

      const urls =
        Array.isArray(jobMeta.imagePaths) && jobMeta.imagePaths.length > 0
          ? jobMeta.imagePaths.slice(0, 4)
          : [0, 1, 2, 3].map((i) => `https://cdn.midjourney.com/${jobMeta.jobId}/0_${i}.webp`);

      activeGenWatches.delete(genId);
      chrome.runtime.sendMessage({
        type: 'UPLOAD_GEN_RESULTS',
        genId,
        mjJobId: jobMeta.jobId,
        items: urls.map((u, idx) => ({
          jobId: jobMeta.jobId,
          imageIndex: idx,
          prompt: jobMeta.prompt,
          author: jobMeta.author,
          sourceUrl: `https://alpha.midjourney.com/jobs/${jobMeta.jobId}?index=${idx}`,
          sourceTab: 'create',
          imageUrl: u,
          fallbackImageUrl: `https://cdn.midjourney.com/${jobMeta.jobId}/0_${idx}_640_N.webp`,
          width: jobMeta.width,
          height: jobMeta.height,
        })),
      });
    }
  }

  /* ---------- Honest Cloudflare / Login Gate Check ---------- */

  function isChallengeOrLoginPage() {
    const title = (document.title || '').toLowerCase();
    if (title.includes('just a moment') || title.includes('attention required')) {
      return '检测到 Cloudflare 人机验证，请先在 Chrome 标签页手动完成验证后再重试。';
    }
    if (document.querySelector('iframe[src*="challenges.cloudflare.com"], #challenge-running')) {
      return '检测到 Cloudflare 人机验证，请先在 Chrome 标签页手动完成验证后再重试。';
    }
    const signInBtn = Array.from(document.querySelectorAll('button, a')).find((el) =>
      /^(sign in|log in|join the beta|登录)$/i.test((el.textContent || '').trim()),
    );
    const hasImagineInput = Boolean(findImagineInput());
    if (!hasImagineInput && signInBtn) {
      return '检测到 Midjourney 网页端尚未登录，请先在 Chrome 登录你的账号后再重试。';
    }
    return null;
  }

  function detectAccountDomHints() {
    const acc = { ...accountSnapshot, availableModels: [...(accountSnapshot.availableModels || [])] };
    const profileLink = document.querySelector('a[href*="/account"], button[aria-label*="account" i]');
    if (!acc.username && profileLink?.textContent) {
      const txt = profileLink.textContent.trim();
      if (txt && txt.length < 32 && !/account|sign in/i.test(txt)) acc.username = txt;
    }
    // Dynamically pick up any visible model version labels from Midjourney Web settings menus
    const modelTexts = Array.from(document.querySelectorAll('option, [role="option"], button'))
      .slice(0, 120)
      .map((el) => (el.textContent || '').trim());
    for (const txt of modelTexts) {
      const vm = txt.match(/^(?:model\s+)?v\s*([0-9]+(?:\.[0-9]+)?)$/i);
      if (vm && !acc.availableModels.includes(vm[1])) acc.availableModels.unshift(vm[1]);
      const nm = txt.match(/^niji\s*([0-9]+(?:\.[0-9]+)?)$/i);
      if (nm) {
        const nid = `niji${nm[1]}`;
        if (!acc.availableModels.includes(nid)) acc.availableModels.unshift(nid);
      }
    }
    return acc;
  }

  /* ---------- Live Web Scrapers (Read Explore / My Creations / Moodboards) ---------- */

  async function waitForArtworkDom(timeoutMs = 5000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (isChallengeOrLoginPage()) return;
      const imgs = document.querySelectorAll('img[src*="cdn.midjourney.com/"]');
      if (imgs.length >= 2 || jobMetaMap.size >= 2) {
        await new Promise((r) => setTimeout(r, 450));
        return;
      }
      await new Promise((r) => setTimeout(r, 350));
    }
  }

  async function scrapeExploreFeedFromPage(requestedTab) {
    await waitForArtworkDom(5500);
    const blocked = isChallengeOrLoginPage();
    if (blocked) return { ok: false, needsLogin: true, message: blocked };

    const collected = [];
    const seen = new Set();

    // 1. Collect rendered artwork cards on screen first (preserving visual order!)
    const imgs = Array.from(document.querySelectorAll('img[src*="cdn.midjourney.com/"]'));
    for (const img of imgs) {
      if (collected.length >= 36) break;
      const rect = img.getBoundingClientRect();
      if (rect.width > 0 && rect.width < 80) continue;
      const payload = gatherPayloadFromImage(img);
      if (!payload.jobId) continue;
      const key = `${payload.jobId}:${payload.imageIndex ?? 0}`;
      if (seen.has(key)) continue;
      seen.add(key);
      collected.push(payload);
    }

    // 2. Supplement with passive JSON feed jobs if DOM was virtualized
    for (const meta of jobMetaMap.values()) {
      if (collected.length >= 36) break;
      const key = `${meta.jobId}:0`;
      if (seen.has(key)) continue;
      seen.add(key);
      collected.push({
        jobId: meta.jobId,
        imageIndex: 0,
        prompt: meta.prompt || '',
        author: meta.author,
        sourceUrl: `https://alpha.midjourney.com/jobs/${meta.jobId}?index=0`,
        sourceTab: requestedTab || currentExploreTab(),
        imageUrl: meta.imagePaths?.[0] || `https://cdn.midjourney.com/${meta.jobId}/0_0.webp`,
        fallbackImageUrl: `https://cdn.midjourney.com/${meta.jobId}/0_0_640_N.webp`,
        width: meta.width,
        height: meta.height,
      });
    }

    return {
      ok: true,
      tab: requestedTab || currentExploreTab(),
      items: collected,
      account: detectAccountDomHints(),
    };
  }

  async function scrapeMyCreationsFromPage() {
    await waitForArtworkDom(5500);
    const blocked = isChallengeOrLoginPage();
    if (blocked) return { ok: false, needsLogin: true, message: blocked };

    // Group images by jobId (up to 4 slots per Midjourney creation job)
    const byJob = new Map();
    const imgs = Array.from(document.querySelectorAll('img[src*="cdn.midjourney.com/"]'));
    for (const img of imgs) {
      const rect = img.getBoundingClientRect();
      if (rect.width > 0 && rect.width < 70) continue;
      const payload = gatherPayloadFromImage(img);
      if (!payload.jobId) continue;
      if (!byJob.has(payload.jobId)) {
        if (byJob.size >= 12) continue;
        byJob.set(payload.jobId, {
          jobId: payload.jobId,
          prompt: payload.prompt || '',
          author: payload.author,
          items: [],
          seenIdx: new Set(),
        });
      }
      const group = byJob.get(payload.jobId);
      const idx = payload.imageIndex ?? group.items.length;
      if (!group.seenIdx.has(idx) && group.items.length < 4) {
        group.seenIdx.add(idx);
        if (!group.prompt && payload.prompt) group.prompt = payload.prompt;
        group.items.push(payload);
      }
    }

    // Also include passive personal jobs captured from API JSON
    for (const meta of jobMetaMap.values()) {
      if (!meta.isPersonalFeed || byJob.has(meta.jobId) || byJob.size >= 12) continue;
      const urls =
        Array.isArray(meta.imagePaths) && meta.imagePaths.length > 0
          ? meta.imagePaths.slice(0, 4)
          : [0, 1, 2, 3].map((i) => `https://cdn.midjourney.com/${meta.jobId}/0_${i}.webp`);
      byJob.set(meta.jobId, {
        jobId: meta.jobId,
        prompt: meta.prompt || '',
        author: meta.author,
        items: urls.map((u, i) => ({
          jobId: meta.jobId,
          imageIndex: i,
          prompt: meta.prompt || '',
          author: meta.author,
          sourceUrl: `https://alpha.midjourney.com/jobs/${meta.jobId}?index=${i}`,
          imageUrl: u,
          fallbackImageUrl: `https://cdn.midjourney.com/${meta.jobId}/0_${i}_640_N.webp`,
          width: meta.width,
          height: meta.height,
        })),
      });
    }

    return {
      ok: true,
      jobs: Array.from(byJob.values()).map(({ jobId, prompt, author, items }) => ({
        jobId,
        prompt,
        author,
        items,
      })),
      account: detectAccountDomHints(),
    };
  }

  async function scrapeMoodboardsFromPage() {
    await waitForArtworkDom(4500);
    const blocked = isChallengeOrLoginPage();
    if (blocked) return { ok: false, needsLogin: true, message: blocked };

    if (moodboardCache.size > 0) {
      return {
        ok: true,
        boards: Array.from(moodboardCache.values()).map((b) => ({
          ...b,
          sourceUrl: window.location.href,
        })),
        account: detectAccountDomHints(),
      };
    }

    return {
      ok: true,
      boards: [extractVisibleMoodboardFromDom()],
      account: detectAccountDomHints(),
    };
  }

  /* ---------- Imagine Bar Executor (with Local Image Paste/Drop Upload!) ---------- */

  function findImagineInput() {
    const selectors = [
      'textarea#desktop_input_bar',
      'textarea[placeholder*="imagine" i]',
      'textarea[placeholder*="what will you" i]',
      'textarea[placeholder*="create" i]',
      'input[placeholder*="imagine" i]',
      'input[placeholder*="what will you" i]',
      '[contenteditable="true"][role="textbox"]',
      'header textarea',
      'nav textarea',
      'textarea',
    ];
    for (const sel of selectors) {
      const nodes = Array.from(document.querySelectorAll(sel));
      for (const el of nodes) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 120 && rect.height > 18 && rect.top >= 0 && rect.top < window.innerHeight * 0.65) {
          return el;
        }
      }
    }
    return null;
  }

  function setReactInputValue(el, value) {
    el.focus();
    if (el.isContentEditable) {
      el.textContent = value;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
      return;
    }
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function dataUrlToFile(dataUrl, fileName) {
    const resp = await fetch(dataUrl);
    const blob = await resp.blob();
    return new File([blob], fileName || 'reference.png', { type: blob.type || 'image/png' });
  }

  async function attachLocalUploadsToImagineBar(input, localUploads) {
    if (!Array.isArray(localUploads) || localUploads.length === 0) return;
    const files = [];
    for (const u of localUploads.slice(0, 4)) {
      try {
        files.push(await dataUrlToFile(u.dataUrl, u.fileName));
      } catch {
        // skip invalid dataUrl
      }
    }
    if (files.length === 0) return;

    const dt = new DataTransfer();
    for (const f of files) dt.items.add(f);

    // Strategy 1: Try file input near the Imagine bar
    const fileInput = document.querySelector('input[type="file"][accept*="image" i], input[type="file"]');
    if (fileInput) {
      try {
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 1200));
        return;
      } catch {
        // fall through to paste/drop
      }
    }

    // Strategy 2: Native ClipboardEvent paste on the Imagine bar
    try {
      input.focus();
      const pasteEv = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
      input.dispatchEvent(pasteEv);
      await new Promise((r) => setTimeout(r, 1200));
    } catch {
      // fall through
    }
  }

  async function executeImagineInPage(genId, composedCommand, localUploads) {
    const blockedReason = isChallengeOrLoginPage();
    if (blockedReason) return { ok: false, needsLogin: true, message: blockedReason };

    let input = findImagineInput();
    for (let i = 0; i < 10 && !input; i++) {
      await new Promise((r) => setTimeout(r, 450));
      const block = isChallengeOrLoginPage();
      if (block) return { ok: false, needsLogin: true, message: block };
      input = findImagineInput();
    }

    if (!input) {
      return {
        ok: false,
        message: '未找到 Midjourney 网页端 Imagine 输入框，请确认已在 alpha.midjourney.com/imagine 登录。',
      };
    }

    if (Array.isArray(localUploads) && localUploads.length > 0) {
      await attachLocalUploadsToImagineBar(input, localUploads);
    }

    setReactInputValue(input, composedCommand);
    await new Promise((r) => setTimeout(r, 180));

    const formOrBar = input.closest('form') || input.parentElement?.parentElement;
    const submitBtn = formOrBar?.querySelector(
      'button[type="submit"]:not([disabled]), button[aria-label*="submit" i]:not([disabled]), button[aria-label*="send" i]:not([disabled])',
    );
    if (submitBtn) {
      submitBtn.click();
    } else {
      for (const type of ['keydown', 'keypress', 'keyup']) {
        input.dispatchEvent(
          new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }),
        );
      }
    }

    activeGenWatches.set(genId, {
      genId,
      promptCore: normalizeCoreText(composedCommand),
      startedAt: Date.now(),
      reportedJobId: null,
      isAction: false,
    });

    showSimpleNotice('已提交到 Midjourney 网页端生图，生成完成后自动回传 Antigravity！');
    return { ok: true, message: '已提交到 Midjourney 网页端，等待模型生成并自动回传…' };
  }

  /* ---------- Job Post-Action Executor (Upscale / Vary / Rerun / Zoom / Pan / Animate) ---------- */

  const ACTION_PATTERNS = {
    upscale_4k: [/upscale.*4k/i, /^4k$/i, /4k.*upscale/i, /upscale.*2x/i, /^upscale$/i],
    upscale_subtle: [/upscale.*subtle/i, /^subtle$/i],
    upscale_creative: [/upscale.*creative/i, /^creative$/i],
    vary_subtle: [/vary.*subtle/i, /^subtle$/i],
    vary_strong: [/vary.*strong/i, /^strong$/i],
    rerun: [/^rerun$/i, /re-?run/i],
    zoom_1_5: [/zoom.*1\.5/i, /1\.5x/i],
    zoom_2: [/zoom.*2x/i, /^2x$/i],
    pan_left: [/pan.*left/i, /^left$/i],
    pan_right: [/pan.*right/i, /^right$/i],
    pan_up: [/pan.*up/i, /^up$/i],
    pan_down: [/pan.*down/i, /^down$/i],
    animate_low: [/animate.*low/i, /low motion/i, /^animate$/i],
    animate_high: [/animate.*high/i, /high motion/i, /^animate$/i],
  };

  function findActionButtonInJobPage(action) {
    const patterns = ACTION_PATTERNS[action] || [];
    const buttons = Array.from(document.querySelectorAll('button')).filter((b) => {
      const r = b.getBoundingClientRect();
      return !b.disabled && r.width > 12 && r.height > 12;
    });

    // If action is Upscale or Vary, look for section grouping first ("Upscale" vs "Vary")
    const groupHint = action.startsWith('upscale_')
      ? 'upscale'
      : action.startsWith('vary_')
        ? 'vary'
        : action.startsWith('animate_')
          ? 'animate'
          : '';

    if (groupHint) {
      for (const btn of buttons) {
        const label = `${btn.textContent || ''} ${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''}`.trim();
        const sectionText = (btn.parentElement?.parentElement?.textContent || '').toLowerCase();
        if (sectionText.includes(groupHint) && patterns.some((re) => re.test(label))) {
          return btn;
        }
      }
    }

    for (const pat of patterns) {
      const hit = buttons.find((btn) => {
        const label = `${btn.textContent || ''} ${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''}`.trim();
        return pat.test(label);
      });
      if (hit) return hit;
    }
    return null;
  }

  async function executeJobActionInPage(payload) {
    const blocked = isChallengeOrLoginPage();
    if (blocked) return { ok: false, needsLogin: true, message: blocked };

    let btn = findActionButtonInJobPage(payload.action);
    for (let i = 0; i < 10 && !btn; i++) {
      await new Promise((r) => setTimeout(r, 450));
      const b2 = isChallengeOrLoginPage();
      if (b2) return { ok: false, needsLogin: true, message: b2 };
      btn = findActionButtonInJobPage(payload.action);
    }

    if (!btn) {
      return {
        ok: false,
        message: `未在当前 Job 详情页找到「${payload.actionLabel || payload.action}」按钮，网页可能尚未支持该操作或需手动点一下。`,
      };
    }

    btn.click();
    activeGenWatches.set(payload.genId, {
      genId: payload.genId,
      promptCore: normalizeCoreText(payload.sourcePrompt || ''),
      startedAt: Date.now(),
      reportedJobId: null,
      sourceJobId: payload.jobId,
      isAction: true,
    });

    showSimpleNotice(`已在 Midjourney 网页端触发「${payload.actionLabel || payload.action}」，完成后自动回传！`);
    return { ok: true, message: `已触发网页端「${payload.actionLabel || payload.action}」，等待结果回传…` };
  }

  /* ---------- Moodboards Page DOM Helper & FAB ---------- */

  function extractVisibleMoodboardFromDom() {
    const imgs = Array.from(document.querySelectorAll('img[src*="cdn.midjourney.com/"]'))
      .filter((im) => {
        const r = im.getBoundingClientRect();
        return r.width >= 60 && r.height >= 60;
      })
      .map((im) => im.currentSrc || im.src);
    const uniqueUrls = Array.from(new Set(imgs)).slice(0, 24);
    const heading =
      document.querySelector('h1, h2')?.textContent?.trim() ||
      document.querySelector('input[placeholder*="name" i]')?.value?.trim() ||
      'Midjourney Moodboard';
    const pageText = document.body?.innerText || '';
    const codeMatch =
      pageText.match(/--p\s+([a-zA-Z0-9_-]{6,24})/i) ||
      window.location.pathname.match(/moodboards?\/([a-zA-Z0-9_-]{6,36})/i);

    return {
      name: heading.slice(0, 60),
      mjCode: codeMatch ? codeMatch[1] : undefined,
      description: '',
      sourceUrl: window.location.href,
      imageUrls: uniqueUrls,
    };
  }

  function ensureMoodboardSyncFab() {
    const isMoodboardPage = /\/(personalize|moodboard)/i.test(window.location.pathname);
    const existing = document.getElementById('agy-mb-sync-fab');
    if (!isMoodboardPage) {
      if (existing) existing.remove();
      return;
    }
    if (existing) return;

    const fab = document.createElement('button');
    fab.id = 'agy-mb-sync-fab';
    fab.type = 'button';
    fab.className = 'agy-mb-sync-fab';
    fab.textContent = '🎨 同步当前 Moodboard 到 Antigravity';
    fab.addEventListener('click', () => {
      if (fab.disabled) return;
      fab.disabled = true;
      fab.textContent = '同步中…';
      const boardsToSync =
        moodboardCache.size > 0
          ? Array.from(moodboardCache.values()).map((b) => ({ ...b, sourceUrl: window.location.href }))
          : [extractVisibleMoodboardFromDom()];
      chrome.runtime.sendMessage({ type: 'SYNC_MOODBOARDS', boards: boardsToSync }, (resp) => {
        fab.disabled = false;
        fab.textContent = '🎨 同步当前 Moodboard 到 Antigravity';
        if (resp?.ok) {
          showSimpleNotice(`✓ 已同步 ${resp.syncedBoards} 个 Moodboard（${resp.syncedImages} 张参考图）到 Antigravity！`);
        } else {
          showSimpleNotice(`同步失败：${resp?.error || '请确认 Antigravity 正在运行'}`, true);
        }
      });
    });
    document.documentElement.appendChild(fab);
  }

  /* ---------- Explore Card Capture + Toast ---------- */

  function findDomPromptFallback(imgEl) {
    const alt = (imgEl.getAttribute('alt') || '').trim();
    if (alt.length >= 12 && !/^midjourney/i.test(alt) && !/^image$/i.test(alt)) return alt;
    const container =
      imgEl.closest('[role="dialog"], article, [data-job-id], a[href*="/jobs/"]') || imgEl.parentElement;
    if (container) {
      const promptNode = container.querySelector('[data-testid*="prompt"], [class*="prompt"], p[class*="break-words"]');
      if (promptNode?.textContent && promptNode.textContent.trim().length >= 8) {
        return promptNode.textContent.trim();
      }
    }
    const dialogPrompt = document.querySelector('[role="dialog"] [class*="prompt"], [role="dialog"] p[class*="select-text"]');
    if (dialogPrompt?.textContent && dialogPrompt.textContent.trim().length >= 8) {
      return dialogPrompt.textContent.trim();
    }
    return '';
  }

  function findDomAuthorFallback(imgEl) {
    const container = imgEl.closest('[role="dialog"], article, a[href*="/jobs/"]') || imgEl.parentElement;
    if (!container) return undefined;
    const authorLink = container.querySelector('a[href*="/users/"], [data-testid*="author"]');
    if (authorLink?.textContent) return authorLink.textContent.trim().replace(/^@/, '');
    return undefined;
  }

  function gatherPayloadFromImage(imgEl) {
    const imgSrc = imgEl.currentSrc || imgEl.src || '';
    const linkEl = imgEl.closest('a[href*="/jobs/"]');
    const linkHref = linkEl ? linkEl.href : '';

    const fromImg = extractJobFromUrl(imgSrc);
    const fromLink = extractJobFromUrl(linkHref);
    const fromLoc = extractJobFromUrl(window.location.href);

    const jobId = fromImg.jobId || fromLink.jobId || fromLoc.jobId;
    const imageIndex = fromImg.imageIndex ?? fromLink.imageIndex ?? fromLoc.imageIndex;
    const passive = jobId ? jobMetaMap.get(jobId) : undefined;

    return {
      jobId,
      imageIndex,
      prompt: passive?.prompt || findDomPromptFallback(imgEl) || '',
      author: passive?.author || findDomAuthorFallback(imgEl),
      sourceUrl:
        linkHref ||
        (jobId
          ? `https://alpha.midjourney.com/jobs/${jobId}${imageIndex !== undefined ? `?index=${imageIndex}` : ''}`
          : window.location.href),
      sourceTab: currentExploreTab(),
      imageUrl: buildHighResUrl(imgSrc, jobId, imageIndex),
      fallbackImageUrl: imgSrc,
      width: passive?.width || imgEl.naturalWidth || undefined,
      height: passive?.height || imgEl.naturalHeight || undefined,
    };
  }

  let toastHost = null;
  let toastShadow = null;
  let toastTimer = null;

  function ensureToastHost() {
    if (toastHost && document.documentElement.contains(toastHost)) return;
    toastHost = document.createElement('div');
    toastHost.id = 'agy-mj-toast-host';
    toastHost.style.cssText = 'position:fixed;bottom:18px;right:18px;z-index:2147483646;';
    toastShadow = toastHost.attachShadow({ mode: 'open' });
    document.documentElement.appendChild(toastHost);
  }

  function showSimpleNotice(text, isErr = false) {
    ensureToastHost();
    if (toastTimer) clearTimeout(toastTimer);
    toastShadow.innerHTML = `
      <style>
        .notice {
          max-width: 340px; padding: 11px 14px; border-radius: 12px;
          background: rgba(18,21,30,0.96); color: #f8fafc;
          border: 1px solid ${isErr ? 'rgba(248,113,113,0.65)' : 'rgba(52,211,153,0.6)'};
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
          font-size: 12.5px; line-height: 1.45; box-shadow: 0 12px 32px rgba(0,0,0,0.45);
        }
      </style>
      <div class="notice">${String(text).replace(/</g, '&lt;')}</div>
    `;
    toastTimer = setTimeout(() => {
      if (toastShadow) toastShadow.innerHTML = '';
    }, 3800);
  }

  function showCaptureToast(result, thumbUrl) {
    ensureToastHost();
    if (toastTimer) clearTimeout(toastTimer);
    const item = result.item || {};
    const collections = Array.isArray(result.collections) ? result.collections : [];
    const moodboards = Array.isArray(result.moodboards) ? result.moodboards : [];
    const queued = Boolean(result.queued);
    const isErr = !result.ok && !queued;
    let selectedColId = item.collectionId || '';
    const chosenTags = new Set(Array.isArray(item.tags) ? item.tags : []);

    toastShadow.innerHTML = `
      <style>
        .box {
          width: 332px; background: rgba(18,21,30,0.96); color: #f8fafc;
          border: 1px solid ${isErr ? 'rgba(248,113,113,0.65)' : queued ? 'rgba(251,191,36,0.6)' : 'rgba(99,102,241,0.55)'};
          border-radius: 13px; padding: 11px 12px;
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
          font-size: 12px; line-height: 1.4; box-shadow: 0 14px 36px rgba(0,0,0,0.45); backdrop-filter: blur(10px);
        }
        .head { display: flex; align-items: center; gap: 9px; }
        .thumb { width: 42px; height: 42px; border-radius: 8px; object-fit: cover; flex-shrink: 0; background: #262b38; }
        .meta { flex: 1; min-width: 0; }
        .status { font-weight: 650; font-size: 12.5px; color: ${isErr ? '#fca5a5' : queued ? '#fcd34d' : '#6ee7b7'}; }
        .title { color: #cbd5e1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 11.5px; margin-top: 2px; }
        .close { background: transparent; border: none; color: #94a3b8; cursor: pointer; font-size: 14px; padding: 2px 5px; }
        .section { margin-top: 8px; padding-top: 7px; border-top: 1px solid rgba(148,163,184,0.16); }
        .label { font-size: 11px; color: #94a3b8; margin-bottom: 5px; }
        .chips { display: flex; flex-wrap: wrap; gap: 4px; }
        .chip { padding: 3px 8px; border-radius: 999px; font-size: 11px; border: 1px solid rgba(148,163,184,0.28); background: rgba(30,41,59,0.8); color: #e2e8f0; cursor: pointer; }
        .chip.active { background: #4f46e5; border-color: #818cf8; color: #fff; }
        .tag-row { display: flex; gap: 5px; margin-top: 7px; }
        .tag-input { flex: 1; background: rgba(15,23,42,0.9); border: 1px solid rgba(148,163,184,0.3); border-radius: 7px; padding: 4px 8px; color: #f8fafc; font-size: 11.5px; outline: none; }
        .tag-btn { padding: 4px 9px; border-radius: 7px; border: 1px solid #6366f1; background: rgba(99,102,241,0.25); color: #fff; cursor: pointer; font-size: 11px; }
      </style>
      <div class="box" id="toast-box">
        <div class="head">
          ${thumbUrl ? `<img class="thumb" src="${thumbUrl}" alt="" />` : ''}
          <div class="meta">
            <div class="status">${isErr ? `同步失败：${result.error || '请检查连接'}` : queued ? 'Antigravity 未运行，已暂存' : '✓ 已收进 Antigravity'}</div>
            <div class="title">${(item.title || result.title || 'Midjourney 视觉参考').replace(/</g, '&lt;')}</div>
          </div>
          <button class="close" id="btn-close">✕</button>
        </div>
        ${
          result.ok && item.id
            ? `${collections.length ? `<div class="section"><div class="label">顺手分组</div><div class="chips">${collections.map((c) => `<button class="chip ${selectedColId === c.id ? 'active' : ''}" data-col="${c.id}">${c.name.replace(/</g, '&lt;')}</button>`).join('')}</div></div>` : ''}
               ${moodboards.length ? `<div class="section"><div class="label">顺手加入情绪板</div><div class="chips">${moodboards.slice(0, 6).map((m) => `<button class="chip" data-mb="${m.id}">🎭 ${m.name.replace(/</g, '&lt;')}</button>`).join('')}</div></div>` : ''}
               <div class="tag-row"><input class="tag-input" id="tag-input" placeholder="+ 添加标签回车" /><button class="tag-btn" id="tag-add">加标签</button></div>`
            : ''
        }
      </div>
    `;

    const box = toastShadow.getElementById('toast-box');
    const dismiss = () => {
      if (toastShadow) toastShadow.innerHTML = '';
    };
    const scheduleDismiss = (ms = 3400) => {
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(dismiss, ms);
    };
    box.addEventListener('mouseenter', () => {
      if (toastTimer) clearTimeout(toastTimer);
    });
    box.addEventListener('mouseleave', () => scheduleDismiss(1800));
    toastShadow.getElementById('btn-close')?.addEventListener('click', dismiss);

    if (result.ok && item.id) {
      toastShadow.querySelectorAll('[data-col]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const colId = btn.getAttribute('data-col');
          selectedColId = selectedColId === colId ? '' : colId;
          toastShadow.querySelectorAll('[data-col]').forEach((b) => {
            b.classList.toggle('active', b.getAttribute('data-col') === selectedColId);
          });
          chrome.runtime.sendMessage({ type: 'PATCH_ITEM', itemId: item.id, patch: { collectionId: selectedColId || null } });
        });
      });
      toastShadow.querySelectorAll('[data-mb]').forEach((btn) => {
        btn.addEventListener('click', () => {
          btn.classList.add('active');
          chrome.runtime.sendMessage({ type: 'PATCH_ITEM', itemId: item.id, patch: { moodboardId: btn.getAttribute('data-mb') } });
        });
      });
      const tagInput = toastShadow.getElementById('tag-input');
      const addTag = () => {
        const val = (tagInput?.value || '').trim();
        if (!val) return;
        chosenTags.add(val);
        tagInput.value = '';
        tagInput.placeholder = `已加 #${val}`;
        chrome.runtime.sendMessage({ type: 'PATCH_ITEM', itemId: item.id, patch: { tags: Array.from(chosenTags) } });
      };
      toastShadow.getElementById('tag-add')?.addEventListener('click', addTag);
      tagInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          addTag();
        }
      });
    }
    scheduleDismiss(isErr ? 5000 : 3400);
  }

  function isMidjourneyArtworkImg(img) {
    const src = img.currentSrc || img.src || '';
    if (!src.includes('cdn.midjourney.com/')) return false;
    const rect = img.getBoundingClientRect();
    if (rect.width > 0 && rect.width < 90) return false;
    if (rect.height > 0 && rect.height < 90) return false;
    return true;
  }

  function decorateImage(img) {
    if (!isMidjourneyArtworkImg(img)) return;
    const host = img.parentElement;
    if (!host || host.querySelector(':scope > .agy-mj-btn')) return;

    const computedPos = window.getComputedStyle(host).position;
    if (computedPos === 'static') host.style.position = 'relative';
    host.classList.add('agy-mj-host');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'agy-mj-btn';
    const info = extractJobFromUrl(img.currentSrc || img.src || '');
    const key = info.jobId ? `${info.jobId}:${info.imageIndex ?? 0}` : img.src;
    if (savedKeys.has(key)) {
      btn.classList.add('agy-mj-saved');
      btn.textContent = '✓ 已收';
    } else {
      btn.textContent = '+ 收进 Antigravity';
    }

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (btn.classList.contains('agy-mj-busy')) return;
      const payload = gatherPayloadFromImage(img);
      btn.classList.add('agy-mj-busy');
      btn.textContent = '采集中…';

      chrome.runtime.sendMessage({ type: 'CAPTURE_ITEM', payload }, (resp) => {
        btn.classList.remove('agy-mj-busy');
        const err = chrome.runtime.lastError;
        if (err || !resp) {
          btn.classList.add('agy-mj-error');
          btn.textContent = '重试';
          showCaptureToast({ ok: false, error: err?.message || '扩展后台无响应' }, img.currentSrc || img.src);
          return;
        }
        if (resp.ok) {
          savedKeys.add(key);
          btn.classList.remove('agy-mj-error', 'agy-mj-queued');
          btn.classList.add('agy-mj-saved');
          btn.textContent = '✓ 已收';
          showCaptureToast(resp, img.currentSrc || img.src);
        } else if (resp.queued) {
          savedKeys.add(key);
          btn.classList.remove('agy-mj-error');
          btn.classList.add('agy-mj-queued');
          btn.textContent = '⏳ 已暂存';
          showCaptureToast(resp, img.currentSrc || img.src);
        } else {
          btn.classList.add('agy-mj-error');
          btn.textContent = '需配对';
          showCaptureToast(resp, img.currentSrc || img.src);
        }
      });
    });

    host.appendChild(btn);
  }

  function scanPage() {
    ensureMoodboardSyncFab();
    document.querySelectorAll('img[src*="cdn.midjourney.com/"]').forEach((img) => {
      if (img.complete) decorateImage(img);
      else img.addEventListener('load', () => decorateImage(img), { once: true });
    });
  }

  // Receive all RPC commands from background.js
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'RUN_IMAGINE_COMMAND') {
      executeImagineInPage(msg.genId, msg.composedCommand, msg.localUploads).then(sendResponse);
      return true;
    }
    if (msg?.type === 'RUN_JOB_ACTION') {
      executeJobActionInPage(msg.payload).then(sendResponse);
      return true;
    }
    if (msg?.type === 'SCRAPE_EXPLORE_FEED') {
      scrapeExploreFeedFromPage(msg.exploreTab).then(sendResponse);
      return true;
    }
    if (msg?.type === 'SCRAPE_MY_CREATIONS') {
      scrapeMyCreationsFromPage().then(sendResponse);
      return true;
    }
    if (msg?.type === 'SCRAPE_MOODBOARDS') {
      scrapeMoodboardsFromPage().then(sendResponse);
      return true;
    }
    if (msg?.type === 'CONTEXT_CAPTURE_REQUEST' && msg.srcUrl) {
      const imgs = Array.from(document.querySelectorAll('img'));
      const matched = imgs.find((im) => im.currentSrc === msg.srcUrl || im.src === msg.srcUrl);
      const payload = matched
        ? gatherPayloadFromImage(matched)
        : {
            ...extractJobFromUrl(msg.srcUrl),
            sourceUrl: window.location.href,
            sourceTab: currentExploreTab(),
            imageUrl: buildHighResUrl(msg.srcUrl),
            fallbackImageUrl: msg.srcUrl,
            prompt: '',
          };
      sendResponse({ payload });
      return true;
    }
    if (msg?.type === 'SHOW_TOAST' && msg.result) {
      showCaptureToast(msg.result, msg.thumbUrl);
    }
    return false;
  });

  function sendHeartbeat() {
    try {
      chrome.runtime.sendMessage({
        type: 'TAB_HEARTBEAT',
        url: window.location.href,
        account: detectAccountDomHints(),
      });
    } catch {
      // extension reloaded
    }
  }
  sendHeartbeat();
  setInterval(sendHeartbeat, 1800);

  scanPage();
  let scanPending = false;
  const observer = new MutationObserver(() => {
    if (scanPending) return;
    scanPending = true;
    requestAnimationFrame(() => {
      scanPending = false;
      scanPage();
    });
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();
