const DEFAULT_PORT = 47821;
const MAX_QUEUE_SIZE = 40;
const FLUSH_ALARM = 'agy-mj-flush-queue';
const HEARTBEAT_ALARM = 'agy-mj-heartbeat';
const dispatchedGenIds = new Set();
const dispatchedCmdIds = new Set();

async function loadBundledLocalConfig() {
  try {
    const resp = await fetch(chrome.runtime.getURL('local-config.json'));
    if (!resp.ok) return null;
    const parsed = await resp.json();
    if (parsed && typeof parsed.token === 'string' && parsed.token.trim().length >= 16) {
      return { port: Number(parsed.port) || DEFAULT_PORT, token: parsed.token.trim() };
    }
  } catch {
    // optional
  }
  return null;
}

async function getConfig() {
  const data = await chrome.storage.local.get(['port', 'token', 'queue', 'lastCount']);
  let port = Number(data.port) || DEFAULT_PORT;
  let token = typeof data.token === 'string' ? data.token.trim() : '';

  if (!token) {
    const bundled = await loadBundledLocalConfig();
    if (bundled) {
      port = bundled.port;
      token = bundled.token;
      await chrome.storage.local.set({ port, token });
    }
  }

  return {
    port,
    token,
    queue: Array.isArray(data.queue) ? data.queue : [],
    lastCount: Number(data.lastCount) || 0,
  };
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function blobToDataUrl(blob) {
  const buf = await blob.arrayBuffer();
  const mime = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/webp';
  return `data:${mime};base64,${arrayBufferToBase64(buf)}`;
}

function rgbToHex(r, g, b) {
  const h = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0').toUpperCase();
  return `#${h(r)}${h(g)}${h(b)}`;
}

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  let s = 0;
  if (d !== 0) s = d / (1 - Math.abs(2 * l - 1));
  return [s, l];
}

function extractPaletteFromRgba(rgba, maxSwatches = 5) {
  const buckets = new Map();
  let total = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const cur = buckets.get(key);
    if (cur) {
      cur.count++;
      cur.r += r;
      cur.g += g;
      cur.b += b;
    } else {
      buckets.set(key, { count: 1, r, g, b });
    }
    total++;
  }
  if (!total) return [];
  const cands = Array.from(buckets.values())
    .map((b) => {
      const r = b.r / b.count;
      const g = b.g / b.count;
      const bl = b.b / b.count;
      const [sat] = rgbToHsl(r, g, bl);
      return { r, g, b: bl, count: b.count, weight: b.count * (1 + sat * 0.45) };
    })
    .sort((a, b) => b.weight - a.weight);

  const picked = [];
  for (const c of cands) {
    if (picked.length >= maxSwatches) break;
    const close = picked.some((p) => (p.r - c.r) ** 2 + (p.g - c.g) ** 2 + (p.b - c.b) ** 2 < 42 * 42);
    if (!close) picked.push(c);
  }
  const sum = picked.reduce((a, p) => a + p.count, 0) || total;
  return picked.map((p) => ({
    hex: rgbToHex(Math.round(p.r), Math.round(p.g), Math.round(p.b)),
    rgb: [Math.round(p.r), Math.round(p.g), Math.round(p.b)],
    ratio: Number((p.count / sum).toFixed(3)),
  }));
}

async function fetchCompactThumb(primaryUrl, fallbackUrl, maxSide = 280) {
  const candidates = [fallbackUrl, primaryUrl].filter((u, i, arr) => u && arr.indexOf(u) === i);
  let blob = null;
  for (const url of candidates) {
    try {
      const resp = await fetch(url);
      if (resp.ok) {
        const b = await resp.blob();
        if (b.size > 400) {
          blob = b;
          break;
        }
      }
    } catch {
      // try next
    }
  }
  if (!blob) return undefined;
  try {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height, 1));
    const tw = Math.max(1, Math.round(bmp.width * scale));
    const th = Math.max(1, Math.round(bmp.height * scale));
    const canvas = new OffscreenCanvas(tw, th);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(bmp, 0, 0, tw, th);
      const tBlob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.74 });
      bmp.close();
      return await blobToDataUrl(tBlob);
    }
    bmp.close();
  } catch {
    // ignore
  }
  return undefined;
}

async function fetchAndProcessImage(primaryUrl, fallbackUrl) {
  const candidates = [primaryUrl, fallbackUrl].filter((u, i, arr) => u && arr.indexOf(u) === i);
  let blob = null;
  for (const url of candidates) {
    try {
      const resp = await fetch(url);
      if (resp.ok) {
        const b = await resp.blob();
        if (b.size > 512) {
          blob = b;
          break;
        }
      }
    } catch {
      // fallback
    }
  }
  if (!blob) return {};

  const imageDataUrl = await blobToDataUrl(blob);
  let thumbDataUrl = imageDataUrl;
  let width;
  let height;
  let palette = [];

  try {
    const bmp = await createImageBitmap(blob);
    width = bmp.width;
    height = bmp.height;

    const sw = 64;
    const sh = Math.max(16, Math.min(96, Math.round((height / Math.max(1, width)) * sw)));
    const sCanvas = new OffscreenCanvas(sw, sh);
    const sCtx = sCanvas.getContext('2d', { willReadFrequently: true });
    if (sCtx) {
      sCtx.drawImage(bmp, 0, 0, sw, sh);
      palette = extractPaletteFromRgba(sCtx.getImageData(0, 0, sw, sh).data, 5);
    }

    const scale = Math.min(1, 440 / Math.max(width, height, 1));
    const tw = Math.max(1, Math.round(width * scale));
    const th = Math.max(1, Math.round(height * scale));
    const tCanvas = new OffscreenCanvas(tw, th);
    const tCtx = tCanvas.getContext('2d');
    if (tCtx) {
      tCtx.drawImage(bmp, 0, 0, tw, th);
      const tBlob = await tCanvas.convertToBlob({ type: 'image/webp', quality: 0.82 });
      thumbDataUrl = await blobToDataUrl(tBlob);
    }
    bmp.close();
  } catch {
    // non-fatal
  }

  return { imageDataUrl, thumbDataUrl, width, height, palette };
}

async function bridgeFetch(path, options = {}) {
  let cfg = await getConfig();
  if (!cfg.token) throw new Error('MISSING_TOKEN');

  const doCall = (c) =>
    fetch(`http://127.0.0.1:${c.port}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'X-MJ-Bridge-Token': c.token,
        ...(options.headers || {}),
      },
    });

  let resp = await doCall(cfg);
  if (resp.status === 401) {
    const bundled = await loadBundledLocalConfig();
    if (bundled && bundled.token !== cfg.token) {
      await chrome.storage.local.set({ port: bundled.port, token: bundled.token });
      cfg = { ...cfg, ...bundled };
      resp = await doCall(cfg);
    }
  }
  const json = await resp.json().catch(() => ({}));
  return { status: resp.status, ok: resp.ok, json };
}

async function waitForTabComplete(tabId, timeoutMs = 12000) {
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, timeoutMs);
    const listener = (id, changeInfo) => {
      if (id === tabId && changeInfo.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        setTimeout(resolve, 1400);
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function openOrNavigateMidjourneyTab(targetUrl, activate = false) {
  const tabs = await chrome.tabs.query({
    url: ['https://alpha.midjourney.com/*', 'https://www.midjourney.com/*'],
  });
  const exact = tabs.find((t) => (t.url || '').startsWith(targetUrl.split('?')[0]));
  if (exact?.id) {
    if (exact.url !== targetUrl) {
      await chrome.tabs.update(exact.id, { url: targetUrl, ...(activate ? { active: true } : {}) });
      await waitForTabComplete(exact.id);
    }
    return exact;
  }
  if (tabs[0]?.id) {
    await chrome.tabs.update(tabs[0].id, { url: targetUrl, ...(activate ? { active: true } : {}) });
    await waitForTabComplete(tabs[0].id);
    return tabs[0];
  }
  const created = await chrome.tabs.create({ url: targetUrl, active: activate });
  if (created.id) await waitForTabComplete(created.id);
  return created;
}

/* ==================== Live Bidirectional RPC Command Execution ==================== */

async function reportCmdStatus(cmdId, status, message) {
  try {
    await bridgeFetch(`/commands/${encodeURIComponent(cmdId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, message }),
    });
  } catch {
    // ignore
  }
}

async function reportGenStatus(genId, patch) {
  try {
    await bridgeFetch(`/generations/${encodeURIComponent(genId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  } catch {
    // ignore
  }
}

async function runSyncExploreFeed(exploreTab = 'top', exploreQuery = '') {
  const qs = new URLSearchParams();
  qs.set('tab', exploreTab || 'top');
  if (exploreQuery) qs.set('search', exploreQuery);
  const url = `https://alpha.midjourney.com/explore?${qs.toString()}`;
  const tab = await openOrNavigateMidjourneyTab(url, false);
  if (!tab?.id) return { ok: false, message: '无法打开 Midjourney Explore 页面' };

  const resp = await chrome.tabs.sendMessage(tab.id, {
    type: 'SCRAPE_EXPLORE_FEED',
    exploreTab,
  });
  if (!resp?.ok) return resp || { ok: false, message: '读取 Explore 失败' };

  // Fetch compact WebP thumbs concurrently (batches of 6) so Antigravity displays live Explore immediately
  const rawItems = (resp.items || []).slice(0, 30);
  const enriched = [];
  for (let i = 0; i < rawItems.length; i += 6) {
    const slice = rawItems.slice(i, i + 6);
    const done = await Promise.all(
      slice.map(async (it) => ({
        ...it,
        thumbDataUrl: await fetchCompactThumb(it.imageUrl, it.fallbackImageUrl, 280),
      })),
    );
    enriched.push(...done);
  }

  if (resp.account) {
    await bridgeFetch('/account/sync', { method: 'POST', body: JSON.stringify(resp.account) }).catch(() => {});
  }
  await bridgeFetch('/web-feed/sync', {
    method: 'POST',
    body: JSON.stringify({ tab: exploreTab || 'top', items: enriched }),
  });
  return { ok: true, message: `已从网页端实时同步 ${enriched.length} 条 Explore (${exploreTab}) 作品！` };
}

async function runSyncMyCreations() {
  const tab = await openOrNavigateMidjourneyTab('https://alpha.midjourney.com/imagine', false);
  if (!tab?.id) return { ok: false, message: '无法打开 Midjourney Imagine 页面' };

  const resp = await chrome.tabs.sendMessage(tab.id, { type: 'SCRAPE_MY_CREATIONS' });
  if (!resp?.ok) return resp || { ok: false, message: '读取我的出图记录失败' };

  const preparedJobs = [];
  for (const job of (resp.jobs || []).slice(0, 10)) {
    const items = [];
    for (const it of (job.items || []).slice(0, 4)) {
      const proc = await fetchAndProcessImage(it.imageUrl, it.fallbackImageUrl);
      items.push({
        ...it,
        imageDataUrl: proc.imageDataUrl,
        thumbDataUrl: proc.thumbDataUrl,
        width: proc.width || it.width,
        height: proc.height || it.height,
        palette: proc.palette,
      });
    }
    preparedJobs.push({ jobId: job.jobId, prompt: job.prompt, author: job.author, items });
  }

  if (resp.account) {
    await bridgeFetch('/account/sync', { method: 'POST', body: JSON.stringify(resp.account) }).catch(() => {});
  }
  const syncRes = await bridgeFetch('/creations/sync', {
    method: 'POST',
    body: JSON.stringify({ jobs: preparedJobs }),
  });
  return {
    ok: true,
    message: `已从网页端同步 ${syncRes.json?.syncedJobs || preparedJobs.length} 组历史出图（${syncRes.json?.syncedImages || 0} 张图）！`,
  };
}

async function runSyncWebMoodboards() {
  const tab = await openOrNavigateMidjourneyTab('https://alpha.midjourney.com/personalize', false);
  if (!tab?.id) return { ok: false, message: '无法打开 Midjourney Moodboards 页面' };

  const resp = await chrome.tabs.sendMessage(tab.id, { type: 'SCRAPE_MOODBOARDS' });
  if (!resp?.ok) return resp || { ok: false, message: '读取网页 Moodboards 失败' };

  const synced = await syncMoodboards(resp.boards || []);
  return {
    ok: true,
    message: `已同步 ${synced.syncedBoards} 个网页 Moodboards（${synced.syncedImages} 张参考图）！`,
  };
}

async function executeBridgeCommand(cmd) {
  if (!cmd?.id || dispatchedCmdIds.has(cmd.id)) return;
  dispatchedCmdIds.add(cmd.id);

  try {
    await reportCmdStatus(cmd.id, 'running', `Chrome 正在执行 ${cmd.type}…`);

    let result = { ok: false, message: '未知指令' };
    if (cmd.type === 'SYNC_EXPLORE_FEED') {
      result = await runSyncExploreFeed(cmd.payload?.exploreTab || 'top', cmd.payload?.exploreQuery || '');
    } else if (cmd.type === 'SYNC_MY_CREATIONS') {
      result = await runSyncMyCreations();
    } else if (cmd.type === 'SYNC_WEB_MOODBOARDS') {
      result = await runSyncWebMoodboards();
    } else if (cmd.type === 'SYNC_WEB_WORKSPACE') {
      const r1 = await runSyncExploreFeed(cmd.payload?.exploreTab || 'top', cmd.payload?.exploreQuery || '');
      if (r1.needsLogin) {
        result = r1;
      } else {
        const r2 = await runSyncWebMoodboards().catch(() => ({ ok: false, message: '' }));
        const r3 = await runSyncMyCreations().catch(() => ({ ok: false, message: '' }));
        result = {
          ok: true,
          message: [r1.message, r2.message, r3.message].filter(Boolean).join(' · '),
        };
      }
    } else if (cmd.type === 'RUN_JOB_ACTION') {
      const p = cmd.payload || {};
      const jobUrl = `https://alpha.midjourney.com/jobs/${p.jobId}?index=${p.imageIndex ?? 0}`;
      const tab = await openOrNavigateMidjourneyTab(jobUrl, true);
      if (!tab?.id) {
        result = { ok: false, message: '无法打开 Midjourney Job 详情页' };
      } else {
        result = await chrome.tabs.sendMessage(tab.id, { type: 'RUN_JOB_ACTION', payload: p });
      }
      if (p.genId) {
        await reportGenStatus(p.genId, {
          status: result.ok ? 'running' : result.needsLogin ? 'needs_login' : 'failed',
          progress: result.ok ? 15 : 0,
          statusMessage: result.message,
        });
      }
    }

    await reportCmdStatus(
      cmd.id,
      result.ok ? 'completed' : result.needsLogin ? 'needs_login' : 'failed',
      result.message || (result.ok ? '执行完成' : '执行失败'),
    );
  } catch (err) {
    await reportCmdStatus(cmd.id, 'failed', err?.message || 'Chrome 执行异常');
  } finally {
    setTimeout(() => dispatchedCmdIds.delete(cmd.id), 15000);
  }
}

async function dispatchGenerationJob(job) {
  if (!job?.id || dispatchedGenIds.has(job.id)) return;
  dispatchedGenIds.add(job.id);

  try {
    await reportGenStatus(job.id, {
      status: 'dispatched',
      statusMessage: 'Chrome 扩展已接单，正在定位 Midjourney 网页端输入框…',
    });

    const tab = await openOrNavigateMidjourneyTab('https://alpha.midjourney.com/imagine', true);
    if (!tab?.id) {
      await reportGenStatus(job.id, { status: 'failed', statusMessage: '无法打开 Midjourney 标签页' });
      return;
    }

    let resp;
    try {
      resp = await chrome.tabs.sendMessage(tab.id, {
        type: 'RUN_IMAGINE_COMMAND',
        genId: job.id,
        composedCommand: job.composedCommand,
        localUploads: job.localUploads || [],
      });
    } catch {
      await reportGenStatus(job.id, {
        status: 'needs_login',
        statusMessage: 'Midjourney 页面尚未加载完成或需刷新该标签页后重试。',
      });
      return;
    }

    if (resp?.ok) {
      await reportGenStatus(job.id, {
        status: 'running',
        progress: 10,
        statusMessage: resp.message || '已提交到 Midjourney 网页端，等待生成结果…',
      });
    } else if (resp?.needsLogin) {
      await reportGenStatus(job.id, {
        status: 'needs_login',
        statusMessage: resp.message || '请先在 Chrome 完成 Midjourney 登录或验证，再点重试。',
      });
    } else {
      await reportGenStatus(job.id, {
        status: 'failed',
        statusMessage: resp?.message || '未能自动提交到网页端输入框，可复制命令手工粘贴。',
      });
    }
  } finally {
    setTimeout(() => dispatchedGenIds.delete(job.id), 15000);
  }
}

async function uploadGenerationResults(genId, mjJobId, rawItems) {
  const prepared = [];
  for (const it of (rawItems || []).slice(0, 4)) {
    const processed = await fetchAndProcessImage(it.imageUrl, it.fallbackImageUrl);
    prepared.push({
      ...it,
      imageDataUrl: processed.imageDataUrl,
      thumbDataUrl: processed.thumbDataUrl,
      width: processed.width || it.width,
      height: processed.height || it.height,
      palette: processed.palette,
    });
  }
  await bridgeFetch(`/generations/${encodeURIComponent(genId)}/results`, {
    method: 'POST',
    body: JSON.stringify({ mjJobId, items: prepared }),
  });
}

async function syncMoodboards(boards) {
  let syncedBoards = 0;
  let syncedImages = 0;

  for (const b of boards || []) {
    const items = [];
    for (const url of (b.imageUrls || []).slice(0, 20)) {
      const processed = await fetchAndProcessImage(url, url);
      items.push({
        imageUrl: url,
        sourceUrl: b.sourceUrl || 'https://alpha.midjourney.com/personalize',
        sourceTab: 'moodboard',
        imageDataUrl: processed.imageDataUrl,
        thumbDataUrl: processed.thumbDataUrl,
        width: processed.width,
        height: processed.height,
        palette: processed.palette,
      });
    }
    const res = await bridgeFetch('/moodboards/sync', {
      method: 'POST',
      body: JSON.stringify({
        name: b.name || 'Midjourney Moodboard',
        mjCode: b.mjCode,
        description: b.description || '',
        sourceUrl: b.sourceUrl,
        items,
      }),
    });
    if (res.ok && res.json?.ok) {
      syncedBoards++;
      syncedImages += items.length;
    }
  }
  return { ok: true, syncedBoards, syncedImages };
}

async function handleCapture(rawPayload) {
  const cfg = await getConfig();
  if (!cfg.token) return { ok: false, error: '尚未配置配对 Token' };

  const processed = await fetchAndProcessImage(rawPayload.imageUrl, rawPayload.fallbackImageUrl);
  const fullBody = {
    jobId: rawPayload.jobId,
    imageIndex: rawPayload.imageIndex,
    prompt: rawPayload.prompt || '',
    author: rawPayload.author,
    sourceUrl: rawPayload.sourceUrl,
    sourceTab: rawPayload.sourceTab || 'top',
    imageUrl: rawPayload.imageUrl || rawPayload.fallbackImageUrl,
    imageDataUrl: processed.imageDataUrl,
    thumbDataUrl: processed.thumbDataUrl,
    width: processed.width || rawPayload.width,
    height: processed.height || rawPayload.height,
    palette: processed.palette,
  };

  try {
    const res = await bridgeFetch('/capture', { method: 'POST', body: JSON.stringify(fullBody) });
    if (res.ok && res.json?.ok) {
      await chrome.storage.local.set({ lastCount: (cfg.lastCount || 0) + 1 });
      void flushQueue();
      return res.json;
    }
    return { ok: false, error: res.json?.error || `HTTP ${res.status}` };
  } catch {
    const queuedItem = { ...fullBody, queuedAt: new Date().toISOString() };
    const nextQueue = [...cfg.queue, queuedItem].slice(-MAX_QUEUE_SIZE);
    await chrome.storage.local.set({ queue: nextQueue });
    chrome.alarms.create(FLUSH_ALARM, { periodInMinutes: 1 });
    return {
      ok: false,
      queued: true,
      queueSize: nextQueue.length,
      title: rawPayload.prompt?.slice(0, 48) || rawPayload.jobId || 'Midjourney 作品',
    };
  }
}

async function flushQueue() {
  const cfg = await getConfig();
  if (!cfg.token || cfg.queue.length === 0) return { flushed: 0, remaining: cfg.queue.length };
  try {
    const h = await fetch(`http://127.0.0.1:${cfg.port}/health`);
    if (!h.ok) return { flushed: 0, remaining: cfg.queue.length };
  } catch {
    return { flushed: 0, remaining: cfg.queue.length };
  }
  const remaining = [];
  let flushed = 0;
  for (const item of cfg.queue) {
    try {
      const res = await bridgeFetch('/capture', { method: 'POST', body: JSON.stringify(item) });
      if (res.ok && res.json?.ok) flushed++;
      else if (res.status === 401) remaining.push(item);
    } catch {
      remaining.push(item);
    }
  }
  await chrome.storage.local.set({ queue: remaining });
  if (remaining.length === 0) chrome.alarms.clear(FLUSH_ALARM);
  return { flushed, remaining: remaining.length };
}

async function sendBridgeHeartbeat(activeUrl, account) {
  try {
    const tabs = await chrome.tabs.query({
      url: ['https://alpha.midjourney.com/*', 'https://www.midjourney.com/*'],
    });
    const res = await bridgeFetch('/bridge/heartbeat', {
      method: 'POST',
      body: JSON.stringify({
        hasMidjourneyTab: tabs.length > 0,
        activeUrl: activeUrl || tabs[0]?.url,
        account,
      }),
    });
    if (res.ok) {
      if (Array.isArray(res.json?.pendingCommands)) {
        for (const cmd of res.json.pendingCommands.slice(0, 2)) {
          void executeBridgeCommand(cmd);
        }
      }
      if (Array.isArray(res.json?.pendingJobs)) {
        for (const job of res.json.pendingJobs.slice(0, 2)) {
          void dispatchGenerationJob(job);
        }
      }
    }
  } catch {
    // Antigravity bridge offline
  }
}

async function patchItem(itemId, patch) {
  try {
    const res = await bridgeFetch(`/items/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return res.json;
  } catch {
    return { ok: false };
  }
}

async function checkStatus() {
  const cfg = await getConfig();
  if (!cfg.token) return { connected: false, reason: 'missing_token', port: cfg.port, queueSize: cfg.queue.length };
  try {
    const res = await bridgeFetch('/status', { method: 'GET' });
    if (res.ok && res.json?.ok) {
      return {
        connected: true,
        port: cfg.port,
        itemCount: res.json.itemCount ?? 0,
        moodboardCount: res.json.moodboardCount ?? 0,
        pendingGenerations: res.json.pendingGenerations ?? 0,
        queueSize: cfg.queue.length,
      };
    }
    return {
      connected: false,
      reason: res.status === 401 ? 'bad_token' : 'error',
      error: res.json?.error || `HTTP ${res.status}`,
      port: cfg.port,
      queueSize: cfg.queue.length,
    };
  } catch {
    return { connected: false, reason: 'offline', port: cfg.port, queueSize: cfg.queue.length };
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'agy-mj-capture-image',
      title: '收进 Antigravity (Midjourney Explore)',
      contexts: ['image'],
      documentUrlPatterns: ['https://alpha.midjourney.com/*', 'https://www.midjourney.com/*'],
    });
  });
  chrome.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: 0.5 });
  void sendBridgeHeartbeat();
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: 0.5 });
  void sendBridgeHeartbeat();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'agy-mj-capture-image' || !info.srcUrl) return;
  let payload = {
    imageUrl: info.srcUrl,
    fallbackImageUrl: info.srcUrl,
    sourceUrl: info.pageUrl || tab?.url || '',
    sourceTab: 'top',
    prompt: '',
  };
  if (tab?.id) {
    try {
      const resp = await chrome.tabs.sendMessage(tab.id, { type: 'CONTEXT_CAPTURE_REQUEST', srcUrl: info.srcUrl });
      if (resp?.payload) payload = resp.payload;
    } catch {
      // fallback
    }
  }
  const result = await handleCapture(payload);
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { type: 'SHOW_TOAST', result, thumbUrl: info.srcUrl }).catch(() => {});
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === FLUSH_ALARM) void flushQueue();
  if (alarm.name === HEARTBEAT_ALARM) void sendBridgeHeartbeat();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'CAPTURE_ITEM') {
    handleCapture(msg.payload).then(sendResponse);
    return true;
  }
  if (msg?.type === 'PATCH_ITEM') {
    patchItem(msg.itemId, msg.patch).then(sendResponse);
    return true;
  }
  if (msg?.type === 'TAB_HEARTBEAT') {
    sendBridgeHeartbeat(msg.url, msg.account).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg?.type === 'REPORT_GEN_STATUS') {
    reportGenStatus(msg.genId, {
      status: msg.status,
      progress: msg.progress,
      mjJobId: msg.mjJobId,
      statusMessage: msg.statusMessage,
    }).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg?.type === 'UPLOAD_GEN_RESULTS') {
    uploadGenerationResults(msg.genId, msg.mjJobId, msg.items)
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: e?.message || 'upload failed' }));
    return true;
  }
  if (msg?.type === 'SYNC_MOODBOARDS') {
    syncMoodboards(msg.boards)
      .then(sendResponse)
      .catch((e) => sendResponse({ ok: false, error: e?.message || 'sync failed' }));
    return true;
  }
  if (msg?.type === 'CHECK_STATUS') {
    void sendBridgeHeartbeat();
    checkStatus().then(sendResponse);
    return true;
  }
  if (msg?.type === 'FLUSH_QUEUE') {
    flushQueue().then(sendResponse);
    return true;
  }
  return false;
});
