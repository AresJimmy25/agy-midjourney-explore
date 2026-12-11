import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

// Helper: create a valid tiny solid-color PNG data URL (no external deps)
function makePngDataUrl(r, g, b, width = 8, height = 6) {
  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let j = 0; j < 8; j++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
  }
  function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      raw[row + 1 + x * 4] = r;
      raw[row + 1 + x * 4 + 1] = g;
      raw[row + 1 + x * 4 + 2] = b;
      raw[row + 1 + x * 4 + 3] = 255;
    }
  }
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

test('Chrome extension manifest, icons, and assets exist and are valid', () => {
  const manifestPath = join(ROOT, 'chrome-extension', 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.host_permissions.includes('https://alpha.midjourney.com/*'));
  assert.ok(manifest.host_permissions.includes('http://127.0.0.1/*'));

  for (const sz of [16, 48, 128]) {
    const iconPath = join(ROOT, 'chrome-extension', 'icons', `icon${sz}.png`);
    assert.ok(existsSync(iconPath), `Missing icon${sz}.png`);
    const bytes = readFileSync(iconPath);
    assert.deepEqual(Array.from(bytes.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  }

  const pluginJson = JSON.parse(readFileSync(join(ROOT, 'plugin.json'), 'utf8'));
  assert.equal(pluginJson.name, 'midjourney-explore');
  assert.equal(pluginJson.displayName, 'Midjourney Explore');
  assert.ok(existsSync(join(ROOT, pluginJson.logo)));
});

test('End-to-end MCP stdio handshake, tools, resources, bridge auth, capture, search, and non-overwriting export', async () => {
  const tmpData = mkdtempSync(join(tmpdir(), 'mj-explore-data-'));
  const tmpWorkspace = mkdtempSync(join(tmpdir(), 'mj-explore-ws-'));
  mkdirSync(join(tmpWorkspace, 'videoStyle', '国风写实武侠CG'), { recursive: true });
  mkdirSync(join(tmpWorkspace, 'videoStyle', '暗黑写实CG'), { recursive: true });

  const port = 48100 + Math.floor(Math.random() * 700);
  const child = spawn('node', [join(ROOT, 'dist', 'server.mjs'), `--data-dir=${tmpData}`], {
    env: {
      ...process.env,
      MJ_EXPLORE_BRIDGE_PORT: String(port),
      MJ_EXPLORE_WORKSPACE: tmpWorkspace,
      MJ_EXPLORE_NO_EXT_SYNC: '1',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const pending = new Map();
  let stdoutBuf = '';
  let stderrLog = '';

  child.stderr.on('data', (chunk) => {
    stderrLog += chunk.toString('utf8');
  });

  child.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString('utf8');
    let nl;
    while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) {
          const { resolve: res } = pending.get(msg.id);
          pending.delete(msg.id);
          res(msg);
        }
      } catch {
        // ignore non-json noise
      }
    }
  });

  let nextId = 1;
  function rpc(method, params = {}) {
    const id = nextId++;
    return new Promise((resolveRpc, rejectRpc) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        rejectRpc(new Error(`RPC timeout for ${method}; stderr=${stderrLog}`));
      }, 6000);
      pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolveRpc(msg);
        },
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  try {
    // 1. Initialize handshake
    const initRes = await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test-client', version: '1.0.0' },
    });
    assert.equal(initRes.result.serverInfo.name, 'midjourney-explore');

    // 2. Verify tools & entrypoints
    const listTools = await rpc('tools/list');
    const tools = listTools.result.tools;
    const openTool = tools.find((t) => t.name === 'open_midjourney_explore');
    assert.ok(openTool, 'open_midjourney_explore tool must exist');
    assert.equal(openTool._meta.ui.resourceUri, 'ui://midjourney-explore/app.html');
    const epTypes = openTool._meta['com.google.antigravity/ui'].entrypoints.map((e) => e.type);
    assert.deepEqual(epTypes, ['global', 'aux_pane']);

    const appBootTool = tools.find((t) => t.name === 'app_get_bootstrap');
    assert.deepEqual(appBootTool._meta.ui.visibility, ['app']);

    // 3. Verify UI resource MIME and single-file HTML
    const resRead = await rpc('resources/read', { uri: 'ui://midjourney-explore/app.html' });
    const content = resRead.result.contents[0];
    assert.equal(content.mimeType, 'text/html;profile=mcp-app');
    assert.ok(content.text.includes('Midjourney Explore'));
    assert.ok(content.text.length > 5000 && content.text.length < 10 * 1024 * 1024);

    // 4. Call open_midjourney_explore with empty args {} and confirm no token leakage
    const openRes = await rpc('tools/call', { name: 'open_midjourney_explore', arguments: {} });
    assert.ok(!openRes.result.isError);
    const openText = openRes.result.content[0].text;
    assert.ok(openText.includes('Midjourney Explore'));
    assert.equal(openRes.result.structuredContent.token, undefined);
    assert.equal(openRes.result.structuredContent.bridge, undefined);

    // 5. Fetch app-only bootstrap to get bridge token & detected workspace categories
    const bootRes = await rpc('tools/call', { name: 'app_get_bootstrap', arguments: {} });
    const boot = bootRes.result.structuredContent;
    assert.equal(boot.bridge.running, true);
    assert.equal(boot.bridge.role, 'leader');
    assert.equal(boot.bridge.port, port);
    assert.ok(boot.bridge.token.length >= 32);
    assert.ok(boot.workspace.categories.includes('国风写实武侠CG'));

    // 6. Test HTTP bridge security & capture flow
    const healthResp = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(healthResp.status, 200);
    const healthJson = await healthResp.json();
    assert.equal(healthJson.service, 'midjourney-explore');
    assert.equal(healthJson.token, undefined);

    // Reject missing/bad token
    const unauthResp = await fetch(`http://127.0.0.1:${port}/capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MJ-Bridge-Token': 'wrong-token' },
      body: JSON.stringify({ prompt: 'test' }),
    });
    assert.equal(unauthResp.status, 401);

    // Reject arbitrary website Origin
    const badOriginResp = await fetch(`http://127.0.0.1:${port}/capture`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example.com',
        'X-MJ-Bridge-Token': boot.bridge.token,
      },
      body: JSON.stringify({ prompt: 'test' }),
    });
    assert.equal(badOriginResp.status, 403);

    // Valid capture from Chrome extension with curly em-dash flag + sref + PNG image + palette
    const sampleImg = makePngDataUrl(22, 130, 235);
    const capResp = await fetch(`http://127.0.0.1:${port}/capture`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'chrome-extension://abcdefghijklmnop',
        'X-MJ-Bridge-Token': boot.bridge.token,
      },
      body: JSON.stringify({
        jobId: '11111111-2222-3333-4444-555555555555',
        imageIndex: 2,
        prompt: 'cyberpunk rainy alleyway, cinematic volumetric neon —ar 16:9 --sref 987654321 --v 6.1 --raw --no blur, text',
        author: 'neon_artist',
        sourceTab: 'top',
        imageDataUrl: sampleImg,
        thumbDataUrl: sampleImg,
        width: 1456,
        height: 816,
        palette: [
          { hex: '#1682EB', rgb: [22, 130, 235], ratio: 0.65 },
          { hex: '#F59E0B', rgb: [245, 158, 11], ratio: 0.35 },
        ],
      }),
    });
    assert.equal(capResp.status, 201);
    const capJson = await capResp.json();
    assert.equal(capJson.ok, true);
    assert.equal(capJson.created, true);
    assert.deepEqual(capJson.item.params.sref, ['987654321']);
    assert.equal(capJson.item.params.ar, '16:9');
    assert.equal(capJson.item.params.version, '6.1');
    assert.equal(capJson.item.params.raw, true);
    assert.equal(capJson.item.params.no, 'blur, text');

    // PATCH collection & tag (simulating 3-second Chrome floating toast)
    const patchResp = await fetch(`http://127.0.0.1:${port}/items/${capJson.item.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'chrome-extension://abcdefghijklmnop',
        'X-MJ-Bridge-Token': boot.bridge.token,
      },
      body: JSON.stringify({ collectionId: 'col-lighting', tags: ['雨夜', '赛博'] }),
    });
    assert.equal(patchResp.status, 200);

    // Deduplication test: re-capturing same jobId + imageIndex updates rather than duplicates
    const dupResp = await fetch(`http://127.0.0.1:${port}/capture`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-MJ-Bridge-Token': boot.bridge.token,
      },
      body: JSON.stringify({
        jobId: '11111111-2222-3333-4444-555555555555',
        imageIndex: 2,
        tags: ['电影感'],
      }),
    });
    assert.equal(dupResp.status, 200);
    const dupJson = await dupResp.json();
    assert.equal(dupJson.created, false);

    // 7. Model-visible search & item inspection
    const searchRes = await rpc('tools/call', {
      name: 'search_midjourney_library',
      arguments: { colorFamily: 'blue', sref: '987654', aspectCategory: 'landscape' },
    });
    assert.equal(searchRes.result.structuredContent.totalMatched, 1);
    const found = searchRes.result.structuredContent.items[0];
    assert.equal(found.id, capJson.item.id);
    assert.ok(existsSync(found.imagePath));
    assert.ok(found.tags.includes('雨夜'));
    assert.ok(found.tags.includes('电影感'));

    // 8. Thumbnail & full image loading via app-only tools
    const thumbsRes = await rpc('tools/call', { name: 'app_get_thumbs', arguments: { ids: [found.id] } });
    assert.ok(thumbsRes.result.structuredContent.thumbs[found.id].startsWith('data:image/png;base64,'));

    // 9. Workspace export to videoStyle category — verify non-overwriting behavior on 2nd export
    const exp1 = await rpc('tools/call', {
      name: 'export_midjourney_item',
      arguments: { ids: [found.id], workspaceRoot: tmpWorkspace, category: '暗黑写实CG' },
    });
    const r1 = exp1.result.structuredContent.results[0];
    assert.ok(existsSync(r1.imageOutPath));
    assert.ok(existsSync(r1.metaOutPath));
    assert.ok(r1.imageOutPath.includes('videoStyle/暗黑写实CG/'));

    const exp2 = await rpc('tools/call', {
      name: 'export_midjourney_item',
      arguments: { ids: [found.id], workspaceRoot: tmpWorkspace, category: '暗黑写实CG' },
    });
    const r2 = exp2.result.structuredContent.results[0];
    assert.notEqual(r1.imageOutPath, r2.imageOutPath, 'Second export must never overwrite first file');
    assert.ok(existsSync(r2.imageOutPath));

    // 10. Moodboards: web sync via bridge + aggregated palette + model list + workspace export
    const mbSyncResp = await fetch(`http://127.0.0.1:${port}/moodboards/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'chrome-extension://abcdefghijklmnop',
        'X-MJ-Bridge-Token': boot.bridge.token,
      },
      body: JSON.stringify({
        name: '王家卫霓虹雨夜',
        mjCode: 'm908172635',
        description: '冷青暗调配暖琥珀霓虹高光',
        sourceUrl: 'https://alpha.midjourney.com/personalize',
        items: [
          {
            imageDataUrl: makePngDataUrl(18, 175, 190),
            thumbDataUrl: makePngDataUrl(18, 175, 190),
            palette: [{ hex: '#12AFBE', rgb: [18, 175, 190], ratio: 1 }],
          },
          {
            imageDataUrl: makePngDataUrl(240, 145, 25),
            thumbDataUrl: makePngDataUrl(240, 145, 25),
            palette: [{ hex: '#F09119', rgb: [240, 145, 25], ratio: 1 }],
          },
        ],
      }),
    });
    assert.equal(mbSyncResp.status, 201);
    const mbSyncJson = await mbSyncResp.json();
    assert.equal(mbSyncJson.ok, true);
    assert.equal(mbSyncJson.moodboard.mjCode, 'm908172635');
    assert.equal(mbSyncJson.moodboard.itemIds.length, 2);
    assert.ok(mbSyncJson.moodboard.palette.length >= 2);

    const mbListRes = await rpc('tools/call', { name: 'list_midjourney_moodboards', arguments: {} });
    assert.equal(mbListRes.result.structuredContent.moodboards.length, 1);
    assert.equal(mbListRes.result.structuredContent.moodboards[0].mjFlag, '--p m908172635');

    const mbExpRes = await rpc('tools/call', {
      name: 'app_export_moodboard',
      arguments: {
        moodboardId: mbSyncJson.moodboard.id,
        workspaceRoot: tmpWorkspace,
        category: '国风写实武侠CG',
      },
    });
    assert.equal(mbExpRes.result.structuredContent.exportedImages, 2);
    assert.ok(existsSync(mbExpRes.result.structuredContent.manifestPath));

    // 11. Full Imagine Generation flow: V9 + Thinking + Moodboard -> Chrome heartbeat -> results upload
    const submitRes = await rpc('tools/call', {
      name: 'submit_midjourney_imagine',
      arguments: {
        prompt: 'lone swordswoman walking across misty lantern bridge',
        ar: '16:9',
        version: '9',
        raw: true,
        thinking: true,
        stylize: 220,
        chaos: 10,
        weird: 50,
        no: 'text, watermark',
        moodboardIds: [mbSyncJson.moodboard.id],
      },
    });
    const genJob = submitRes.result.structuredContent.job;
    assert.ok(genJob.composedCommand.includes('--ar 16:9'));
    assert.ok(genJob.composedCommand.includes('--v 9'));
    assert.ok(genJob.composedCommand.includes('--raw'));
    assert.ok(genJob.composedCommand.includes('--thinking'));
    assert.ok(genJob.composedCommand.includes('--s 220'));
    assert.ok(genJob.composedCommand.includes('--p m908172635'));
    assert.ok(genJob.composedCommand.includes('--no text, watermark'));

    // Also test V8.2 and Niji 7 model composition
    const v82Res = await rpc('tools/call', {
      name: 'submit_midjourney_imagine',
      arguments: { prompt: 'architectural glass pavilion', version: '8.2' },
    });
    assert.ok(v82Res.result.structuredContent.job.composedCommand.includes('--v 8.2'));

    const niji7Res = await rpc('tools/call', {
      name: 'submit_midjourney_imagine',
      arguments: { prompt: 'cel shaded anime rooftops at dusk', version: 'niji7' },
    });
    assert.ok(niji7Res.result.structuredContent.job.composedCommand.includes('--niji 7'));

    // Chrome heartbeat sees the queued job
    const hbResp = await fetch(`http://127.0.0.1:${port}/bridge/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'chrome-extension://abcdefghijklmnop',
        'X-MJ-Bridge-Token': boot.bridge.token,
      },
      body: JSON.stringify({ hasMidjourneyTab: true, activeUrl: 'https://alpha.midjourney.com/imagine' }),
    });
    assert.equal(hbResp.status, 200);
    const hbJson = await hbResp.json();
    assert.equal(hbJson.pendingJobs.length, 3);
    assert.ok(hbJson.pendingJobs.some((j) => j.id === genJob.id));

    // Chrome marks running, then uploads generated output images
    const runPatch = await fetch(`http://127.0.0.1:${port}/generations/${genJob.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-MJ-Bridge-Token': boot.bridge.token },
      body: JSON.stringify({ status: 'running', progress: 50 }),
    });
    assert.equal(runPatch.status, 200);

    const genOutImg = makePngDataUrl(110, 60, 210);
    const resUpload = await fetch(`http://127.0.0.1:${port}/generations/${genJob.id}/results`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MJ-Bridge-Token': boot.bridge.token },
      body: JSON.stringify({
        mjJobId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        items: [
          {
            jobId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
            imageIndex: 0,
            imageDataUrl: genOutImg,
            thumbDataUrl: genOutImg,
          },
          {
            jobId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
            imageIndex: 1,
            imageDataUrl: genOutImg,
            thumbDataUrl: genOutImg,
          },
        ],
      }),
    });
    assert.equal(resUpload.status, 200);
    const resUploadJson = await resUpload.json();
    assert.equal(resUploadJson.savedCount, 2);
    assert.equal(resUploadJson.job.status, 'completed');

    const genListRes = await rpc('tools/call', { name: 'list_midjourney_generations', arguments: {} });
    const completedGen = genListRes.result.structuredContent.generations.find((g) => g.status === 'completed');
    assert.ok(completedGen, 'Expected a completed generation record');
    assert.equal(completedGen.resultImagePaths.length, 2);

    // 12. v3.0 Live Web-Session RPC: sync_midjourney_web -> heartbeat pendingCommands -> web-feed/sync -> save item -> RUN_JOB_ACTION
    const syncCmdRes = await rpc('tools/call', {
      name: 'sync_midjourney_web',
      arguments: { target: 'explore', exploreTab: 'hot' },
    });
    const syncCmd = syncCmdRes.result.structuredContent.command;
    assert.equal(syncCmd.type, 'SYNC_EXPLORE_FEED');

    const hb2 = await fetch(`http://127.0.0.1:${port}/bridge/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'chrome-extension://abcdefghijklmnop',
        'X-MJ-Bridge-Token': boot.bridge.token,
      },
      body: JSON.stringify({
        hasMidjourneyTab: true,
        activeUrl: 'https://alpha.midjourney.com/explore?tab=hot',
        account: { username: 'creator_demo', plan: 'Pro', availableModels: ['7', '6.1', 'niji6'] },
      }),
    });
    const hb2Json = await hb2.json();
    assert.ok(hb2Json.pendingCommands.some((c) => c.id === syncCmd.id));

    const feedSync = await fetch(`http://127.0.0.1:${port}/web-feed/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MJ-Bridge-Token': boot.bridge.token },
      body: JSON.stringify({
        tab: 'hot',
        items: [
          {
            jobId: '22222222-3333-4444-5555-666666666666',
            imageIndex: 0,
            prompt: 'monolithic glass cathedral in desert mist --ar 2:3 --sref 555666 --v 7',
            author: 'arch_vision',
            thumbDataUrl: makePngDataUrl(210, 180, 140),
          },
        ],
      }),
    });
    assert.equal(feedSync.status, 200);
    const saveFeedRes = await rpc('tools/call', {
      name: 'app_save_web_feed_item',
      arguments: { jobId: '22222222-3333-4444-5555-666666666666', imageIndex: 0 },
    });
    assert.equal(saveFeedRes.result.structuredContent.item.params.sref[0], '555666');

    const actRes = await rpc('tools/call', {
      name: 'app_run_job_action',
      arguments: {
        jobId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        imageIndex: 0,
        action: 'upscale_4k',
      },
    });
    assert.equal(actRes.result.structuredContent.command.type, 'RUN_JOB_ACTION');
    assert.equal(actRes.result.structuredContent.command.payload.action, 'upscale_4k');
  } finally {
    child.kill('SIGTERM');
    rmSync(tmpData, { recursive: true, force: true });
    rmSync(tmpWorkspace, { recursive: true, force: true });
  }
});
