// Strictly passive, read-only observer of JSON payloads already loaded by Midjourney Web
// in the user's open browser tab (Explore, Imagine/Organize, Personalize/Moodboards, Account).
(() => {
  if (window.__AGY_MJ_HOOK_V3__) return;
  window.__AGY_MJ_HOOK_V3__ = true;

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function collectPayloads(node, jobsOut, boardsOut, accountAcc, reqUrl, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 7) return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length && jobsOut.length < 320; i++) {
        collectPayloads(node[i], jobsOut, boardsOut, accountAcc, reqUrl, depth + 1);
      }
      return;
    }

    // 1. Account / Subscription / Fast-hours metadata
    if (typeof node.fast_time_remaining === 'string' || typeof node.fast_time_remaining === 'number') {
      accountAcc.fastTimeRemaining = String(node.fast_time_remaining);
    }
    if (typeof node.plan === 'string' && node.plan.length < 40) {
      accountAcc.plan = node.plan;
    } else if (typeof node.subscription_plan === 'string' && node.subscription_plan.length < 40) {
      accountAcc.plan = node.subscription_plan;
    }
    if (typeof node.username === 'string' && (node.email || node.fast_time_remaining || node.plan || /account|user|session|profile/i.test(reqUrl))) {
      accountAcc.username = node.username;
    }

    // 2. Moodboard / Personalize objects
    const maybeBoardName =
      (typeof node.name === 'string' && node.name) ||
      (typeof node.title === 'string' && node.title) ||
      '';
    const maybeBoardImages =
      (Array.isArray(node.image_urls) && node.image_urls) ||
      (Array.isArray(node.images) && node.images) ||
      (Array.isArray(node.moodboard_images) && node.moodboard_images) ||
      null;
    const maybeBoardCode =
      (typeof node.profile_code === 'string' && node.profile_code) ||
      (typeof node.moodboard_code === 'string' && node.moodboard_code) ||
      (typeof node.short_code === 'string' && node.short_code) ||
      (typeof node.code === 'string' && node.code.length >= 6 && node.code.length <= 24 ? node.code : '') ||
      (typeof node.id === 'string' && maybeBoardImages ? node.id : '');

    if (maybeBoardName && (maybeBoardImages || (typeof node.type === 'string' && /moodboard/i.test(node.type)))) {
      const urls = [];
      for (const entry of maybeBoardImages || []) {
        if (typeof entry === 'string' && entry.startsWith('http')) urls.push(entry);
        else if (entry && typeof entry === 'object') {
          const u = entry.url || entry.image_url || entry.src;
          if (typeof u === 'string' && u.startsWith('http')) urls.push(u);
        }
      }
      boardsOut.push({
        name: maybeBoardName.trim(),
        mjCode: maybeBoardCode || undefined,
        description: typeof node.description === 'string' ? node.description : '',
        imageUrls: urls.slice(0, 32),
      });
    }

    // 3. Job objects (Explore & My Creations)
    const id = typeof node.id === 'string' ? node.id : typeof node.job_id === 'string' ? node.job_id : '';
    const promptCandidate =
      (typeof node.full_command === 'string' && node.full_command) ||
      (typeof node.prompt === 'string' && node.prompt) ||
      (typeof node.event?.textPrompt === 'string' && node.event.textPrompt) ||
      (Array.isArray(node.event?.textPrompt) ? node.event.textPrompt.join(' ') : '');

    if (UUID_RE.test(id) && promptCandidate) {
      const imagePaths = Array.isArray(node.image_paths)
        ? node.image_paths.filter((u) => typeof u === 'string')
        : undefined;
      const pct =
        typeof node.percentage_complete === 'number'
          ? node.percentage_complete
          : typeof node.progress === 'number'
            ? node.progress
            : undefined;
      const status =
        typeof node.current_status === 'string'
          ? node.current_status
          : typeof node.status === 'string'
            ? node.status
            : undefined;

      jobsOut.push({
        jobId: id.toLowerCase(),
        prompt: promptCandidate.trim(),
        author:
          (typeof node.username === 'string' && node.username) ||
          (typeof node.user_name === 'string' && node.user_name) ||
          (typeof node.author_name === 'string' && node.author_name) ||
          undefined,
        width:
          typeof node.width === 'number'
            ? node.width
            : typeof node.event?.width === 'number'
              ? node.event.width
              : undefined,
        height:
          typeof node.height === 'number'
            ? node.height
            : typeof node.event?.height === 'number'
              ? node.event.height
              : undefined,
        percentage: pct,
        status,
        imagePaths,
        isPersonalFeed: /recent-jobs|my-jobs|imagine|organize|users\/me/i.test(reqUrl),
      });
      return;
    }

    const keys = Object.keys(node);
    for (let i = 0; i < keys.length && jobsOut.length < 320; i++) {
      const v = node[keys[i]];
      if (v && typeof v === 'object') {
        collectPayloads(v, jobsOut, boardsOut, accountAcc, reqUrl, depth + 1);
      }
    }
  }

  function inspectPayload(json, reqUrl) {
    const jobs = [];
    const boards = [];
    const account = {};
    collectPayloads(json, jobs, boards, account, reqUrl || '', 0);
    if (jobs.length > 0) {
      window.postMessage({ __agyMjPassiveMeta: true, jobs }, window.location.origin);
    }
    if (boards.length > 0) {
      window.postMessage({ __agyMjMoodboardMeta: true, boards }, window.location.origin);
    }
    if (Object.keys(account).length > 0) {
      window.postMessage({ __agyMjAccountMeta: true, account }, window.location.origin);
    }
  }

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = async function (...args) {
      const reqUrl = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      const response = await origFetch.apply(this, args);
      try {
        const ct = response.headers?.get('content-type') || '';
        if (ct.includes('application/json')) {
          response
            .clone()
            .json()
            .then((data) => inspectPayload(data, reqUrl))
            .catch(() => {});
        }
      } catch {
        // never interfere with page fetch
      }
      return response;
    };
  }
})();
