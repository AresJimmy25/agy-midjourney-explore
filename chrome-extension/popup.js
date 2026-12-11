const statusEl = document.getElementById('status-line');
const tokenInput = document.getElementById('token-input');
const portInput = document.getElementById('port-input');
const btnSave = document.getElementById('btn-save');
const queueBox = document.getElementById('queue-box');
const queueText = document.getElementById('queue-text');
const btnFlush = document.getElementById('btn-flush');
const feedbackEl = document.getElementById('feedback');

async function refreshStatus() {
  chrome.runtime.sendMessage({ type: 'CHECK_STATUS' }, async (res) => {
    const stored = await chrome.storage.local.get(['port', 'token']);
    if (stored.port) portInput.value = String(stored.port);
    if (stored.token && !tokenInput.value) tokenInput.value = stored.token;

    if (!res) {
      statusEl.textContent = '无法联系扩展后台';
      statusEl.className = 'status err';
      return;
    }
    if (res.connected) {
      statusEl.textContent = `已自动连接 :${res.port} · ${res.itemCount} 灵感 · ${res.moodboardCount || 0} 情绪板`;
      statusEl.className = 'status ok';
    } else if (res.reason === 'missing_token') {
      statusEl.textContent = '未配对：请粘贴侧栏 Token';
      statusEl.className = 'status err';
    } else if (res.reason === 'bad_token') {
      statusEl.textContent = 'Token 不匹配，请重新复制';
      statusEl.className = 'status err';
    } else {
      statusEl.textContent = `Antigravity 未运行（:${res.port}）`;
      statusEl.className = 'status err';
    }

    const q = Number(res.queueSize) || 0;
    queueBox.classList.toggle('hidden', q === 0);
    queueText.textContent = `离线暂存队列：${q} 条待同步`;
  });
}

btnSave.addEventListener('click', async () => {
  let rawToken = tokenInput.value.trim();
  let port = Number(portInput.value) || 47821;

  if (rawToken.startsWith('{') && rawToken.endsWith('}')) {
    try {
      const parsed = JSON.parse(rawToken);
      if (parsed.token) rawToken = String(parsed.token).trim();
      if (parsed.port) port = Number(parsed.port) || port;
      tokenInput.value = rawToken;
      portInput.value = String(port);
    } catch {
      // plain token
    }
  }

  await chrome.storage.local.set({ token: rawToken, port });
  feedbackEl.textContent = '已重连';
  await refreshStatus();
  chrome.runtime.sendMessage({ type: 'FLUSH_QUEUE' }, () => refreshStatus());
});

btnFlush.addEventListener('click', () => {
  feedbackEl.textContent = '同步中…';
  chrome.runtime.sendMessage({ type: 'FLUSH_QUEUE' }, (res) => {
    feedbackEl.textContent = res ? `已补发 ${res.flushed} 条` : '同步完成';
    void refreshStatus();
  });
});

void refreshStatus();
