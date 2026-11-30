const ORIGIN = ['http', '://127.0.0.1:4320'].join('');
const badge = document.getElementById('statusBadge');
const tabTitle = document.getElementById('tabTitle');
const tabUrl = document.getElementById('tabUrl');
const metricTabs = document.getElementById('metricTabs');
const metricCdp = document.getElementById('metricCdp');
const metricStudio = document.getElementById('metricStudio');
const segTabsLabel = document.getElementById('segTabsLabel');
const tabsList = document.getElementById('tabsList');
const out = document.getElementById('output');
const footerStatus = document.getElementById('footerStatus');
const chkAmbientEnabled = document.getElementById('chkAmbientEnabled');
const chkFullscreenOnly = document.getElementById('chkFullscreenOnly');
const chkVideoEnhancer = document.getElementById('chkVideoEnhancer');
const selEnhancerMode = document.getElementById('selEnhancerMode');
const selEnhancerScope = document.getElementById('selEnhancerScope');
const rngEnhancerStrength = document.getElementById('rngEnhancerStrength');
const lblEnhancerStrength = document.getElementById('lblEnhancerStrength');
const btnDebug = document.getElementById('btnDebug');
const btnDebugLabel = document.getElementById('btnDebugLabel');

let currentActiveTabId = null;
let isCurrentTabAttached = false;

function setStatus(msg) {
  if (footerStatus) footerStatus.textContent = msg;
}

function switchView(viewName) {
  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  document.querySelectorAll('.view-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `view-${viewName}`);
  });
}

document.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.onclick = () => switchView(btn.dataset.view);
});

document.getElementById('statTabsBtn').onclick = () => switchView('tabs');
document.getElementById('statCdpBtn').onclick = () => switchView('devtools');
document.getElementById('statStudioBtn').onclick = () => switchView('control');

function sendCmd(action, args = {}) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: 'AGES_POPUP_CMD', payload: { action, args } }, resolve);
    } catch {
      resolve({ ok: false, error: 'Extension context unavailable' });
    }
  });
}

function updateDebugCta(attached) {
  isCurrentTabAttached = Boolean(attached);
  if (btnDebug) btnDebug.classList.toggle('attached', isCurrentTabAttached);
  if (btnDebugLabel) {
    btnDebugLabel.textContent = isCurrentTabAttached ? 'Detach CDP Debugger' : 'Attach CDP Debugger';
  }
}

async function syncAmbientPrefs() {
  const enabled = Boolean(chkAmbientEnabled.checked);
  const fullscreenOnly = Boolean(chkFullscreenOnly.checked);
  const videoEnhancerEnabled = Boolean(chkVideoEnhancer?.checked);
  const videoEnhancerMode = selEnhancerMode?.value === 'webgl2' ? 'webgl2' : 'svg';
  const videoEnhancerScope = selEnhancerScope?.value === 'video' ? 'video' : 'all';
  const strengthPct = rngEnhancerStrength ? Number(rngEnhancerStrength.value || 55) : 55;
  const videoEnhancerStrength = Math.max(0.15, Math.min(1, strengthPct / 100));
  if (lblEnhancerStrength) lblEnhancerStrength.textContent = `${strengthPct}%`;

  await sendCmd('set_ambient_config', {
    enabled,
    fullscreenOnly,
    videoEnhancerEnabled,
    videoEnhancerMode,
    videoEnhancerScope,
    videoEnhancerStrength,
  });
  await fetch(`${ORIGIN}/api/ambient/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      enabled,
      fullscreenOnly,
      videoEnhancerEnabled,
      videoEnhancerMode,
      videoEnhancerStrength,
    }),
  }).catch(() => {});
  if (metricStudio) metricStudio.textContent = enabled ? (fullscreenOnly ? 'FullScr' : 'Active') : 'Off';
  setStatus(
    videoEnhancerEnabled
      ? `Sharpener (${videoEnhancerMode.toUpperCase()} · ${strengthPct}%)`
      : enabled
        ? fullscreenOnly
          ? 'Studio Edge: Full-Screen Only'
          : 'Studio Edge: Active'
        : 'Studio Edge: Off',
  );
}

function renderTabs(tabs) {
  tabsList.innerHTML = '';
  if (!tabs.length) {
    const empty = document.createElement('div');
    empty.style.cssText = 'padding:20px;text-align:center;color:#8e909c;font-size:11px;';
    empty.textContent = 'No open tabs detected.';
    tabsList.appendChild(empty);
    return;
  }
  tabs.forEach((t) => {
    const row = document.createElement('div');
    row.className = `tab-row${t.active ? ' current' : ''}`;

    const dot = document.createElement('span');
    dot.className = 'tab-dot';

    const txt = document.createElement('span');
    txt.className = 'tab-text';
    txt.textContent = t.title || t.url || 'Untitled Tab';
    txt.title = t.url || '';

    row.appendChild(dot);
    row.appendChild(txt);

    if (t.debugging) {
      const b = document.createElement('span');
      b.className = 'tab-badge';
      b.textContent = 'CDP';
      row.appendChild(b);
    }

    const closeBtn = document.createElement('button');
    closeBtn.className = 'tab-close';
    closeBtn.type = 'button';
    closeBtn.title = 'Close tab';
    closeBtn.textContent = '×';
    closeBtn.onclick = async (e) => {
      e.stopPropagation();
      await sendCmd('close_tab', { tabId: t.id });
      void refreshSnapshot();
    };
    row.appendChild(closeBtn);

    row.onclick = async () => {
      await sendCmd('switch_tab', { tabId: t.id });
      window.close();
    };
    tabsList.appendChild(row);
  });
}

async function renderConnectionBadge() {
  let conn = null;
  try {
    const stored = await chrome.storage.local.get('agesConnection');
    conn = stored?.agesConnection || null;
  } catch {}
  const now = Date.now();
  if (conn?.online) {
    badge.innerHTML = '<span class="status-dot"></span><span>Live :4320</span>';
    badge.classList.remove('off');
    badge.title = `Connected · last sync ${new Date(conn.lastOkAt || now).toLocaleTimeString()}`;
    return;
  }
  if (conn?.failures) {
    const secs = Math.max(1, Math.ceil(((conn.nextRetryAt || now) - now) / 1000));
    badge.innerHTML = `<span class="status-dot"></span><span>Reconnecting ${secs}s</span>`;
    badge.classList.add('off');
    badge.title = `${conn.lastError || 'Aegis server offline'} - retry ${conn.failures}/8, next attempt in ${secs}s`;
    footerStatus.textContent = `Offline: ${conn.lastError || 'server unreachable'} - retry ${secs}s`;
    return;
  }
  badge.innerHTML = '<span class="status-dot"></span><span>Connecting...</span>';
  badge.classList.add('off');
  badge.title = 'Connecting to Aegis :4320';
}

async function refreshSnapshot() {
  await renderConnectionBadge();

  const snap = await sendCmd('sync');
  if (snap) {
    currentActiveTabId = snap.activeTabId || null;
    tabTitle.textContent = snap.activeTitle || 'Active Browser Session';
    tabUrl.textContent = snap.activeUrl || 'Synced with Ages Desktop :4320';
    const tabs = Array.isArray(snap.tabs) ? snap.tabs : [];
    const attachedIds = Array.isArray(snap.attachedDebugTabs) ? snap.attachedDebugTabs : [];

    if (metricTabs) metricTabs.textContent = String(tabs.length);
    if (segTabsLabel) segTabsLabel.textContent = `Tabs (${tabs.length})`;
    if (metricCdp) metricCdp.textContent = attachedIds.length ? `${attachedIds.length} Live` : 'Ready';
    updateDebugCta(currentActiveTabId && attachedIds.includes(currentActiveTabId));
    renderTabs(tabs);

    if (snap.ambientConfig) {
      chkAmbientEnabled.checked = Boolean(snap.ambientConfig.enabled);
      chkFullscreenOnly.checked = Boolean(snap.ambientConfig.fullscreenOnly);
      if (chkVideoEnhancer) chkVideoEnhancer.checked = Boolean(snap.ambientConfig.videoEnhancerEnabled);
      if (selEnhancerMode) selEnhancerMode.value = snap.ambientConfig.videoEnhancerMode === 'webgl2' ? 'webgl2' : 'svg';
      if (selEnhancerScope) selEnhancerScope.value = snap.ambientConfig.videoEnhancerScope === 'video' ? 'video' : 'all';
      if (rngEnhancerStrength && typeof snap.ambientConfig.videoEnhancerStrength === 'number') {
        const pct = Math.round(snap.ambientConfig.videoEnhancerStrength * 100);
        rngEnhancerStrength.value = String(pct);
        if (lblEnhancerStrength) lblEnhancerStrength.textContent = `${pct}%`;
      }
      if (metricStudio) {
        metricStudio.textContent = snap.ambientConfig.enabled
          ? snap.ambientConfig.fullscreenOnly
            ? 'FullScr'
            : 'Active'
          : 'Off';
      }
    }
  }
}

chkAmbientEnabled.onchange = () => void syncAmbientPrefs();
chkFullscreenOnly.onchange = () => void syncAmbientPrefs();
if (chkVideoEnhancer) chkVideoEnhancer.onchange = () => void syncAmbientPrefs();
if (selEnhancerMode) selEnhancerMode.onchange = () => void syncAmbientPrefs();
if (selEnhancerScope) selEnhancerScope.onchange = () => void syncAmbientPrefs();
if (rngEnhancerStrength) {
  rngEnhancerStrength.oninput = () => {
    if (lblEnhancerStrength) lblEnhancerStrength.textContent = `${rngEnhancerStrength.value}%`;
  };
  rngEnhancerStrength.onchange = () => void syncAmbientPrefs();
}

document.getElementById('btnPlayVid').onclick = async () => {
  const res = await sendCmd('toggle_video');
  setStatus(res?.ok ? `Video: ${res.state}` : res?.error || 'No video found');
};

btnDebug.onclick = async () => {
  const res = await sendCmd(isCurrentTabAttached ? 'debug_detach' : 'debug_attach');
  if (res?.ok) {
    updateDebugCta(Boolean(res.attached));
    setStatus(res.attached ? 'CDP Debugger attached' : 'CDP Debugger detached');
  } else {
    setStatus(res?.error || 'CDP attach failed');
  }
  void refreshSnapshot();
};

document.getElementById('btnDom').onclick = async () => {
  switchView('devtools');
  out.textContent = 'Extracting active page DOM…';
  const res = await sendCmd('extract_dom');
  out.textContent = res?.dom
    ? `${res.dom.title}\n${res.dom.url}\n\n${res.dom.text.slice(0, 900)}`
    : JSON.stringify(res, null, 2);
  setStatus(res?.ok ? 'Extracted DOM' : 'DOM extract failed');
};

document.getElementById('btnLogs').onclick = async () => {
  const res = await sendCmd('debug_logs');
  const logs = res?.consoleLogs || [];
  const errs = res?.networkErrors || [];
  out.textContent =
    logs.length || errs.length
      ? JSON.stringify({ consoleLogs: logs.slice(0, 12), networkErrors: errs.slice(0, 8) }, null, 2)
      : 'No console or network errors captured yet. Attach CDP Debugger first.';
  setStatus(`Logs: ${logs.length} · Net errors: ${errs.length}`);
};

document.getElementById('btnDownloads').onclick = async () => {
  const res = await sendCmd('downloads_list');
  const list = (res?.downloads || []).slice(0, 8).map((d) => ({
    file: d.filename ? d.filename.split(/[/\\]/).pop() : d.url,
    state: d.state,
  }));
  out.textContent = list.length ? JSON.stringify(list, null, 2) : 'No recent browser downloads.';
  setStatus(`Loaded ${list.length} downloads`);
};

document.getElementById('btnMuteTab').onclick = async () => {
  const res = await sendCmd('mute_tab');
  setStatus(res?.ok ? (res.muted ? 'Tab muted' : 'Tab unmuted') : 'Mute failed');
};

document.getElementById('btnPinTab').onclick = async () => {
  const res = await sendCmd('pin_tab');
  setStatus(res?.ok ? (res.pinned ? 'Tab pinned' : 'Tab unpinned') : 'Pin failed');
};

void refreshSnapshot();
setInterval(renderConnectionBadge, 1000);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.agesConnection) void renderConnectionBadge();
});
badge.style.cursor = 'pointer';
badge.title = 'Click to reconnect to Aegis :4320';
badge.onclick = () => {
  chrome.runtime.sendMessage({ type: 'AGES_FORCE_SYNC' }, () => {
    void renderConnectionBadge();
    void refreshSnapshot();
  });
};
