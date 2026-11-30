const AGES_ORIGIN = ['http', '://127.0.0.1:4320'].join('');
const attachedTabs = new Set();
const consoleLogs = [];
const networkErrors = [];
let ambientConfig = {
  enabled: true,
  fullscreenOnly: true,
  videoEnhancerEnabled: false,
  videoEnhancerMode: 'svg',
  videoEnhancerStrength: 0.55,
  videoEnhancerScope: 'all',
};

/* Connection health + exponential reconnect backoff to the Aegis local server. */
let connectionState = {
  online: false,
  failures: 0,
  lastOkAt: 0,
  lastError: '',
  nextRetryAt: 0,
  checkedAt: 0,
};
let syncing = false;
let retryTimer = null;

function publishConnection() {
  connectionState.checkedAt = Date.now();
  try {
    chrome.storage.local.set({ agesConnection: connectionState });
    chrome.runtime.sendMessage({ type: 'AGES_CONNECTION', state: connectionState }).catch(() => {});
  } catch {}
}

function scheduleReconnect(delay) {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void syncWithAgesServer();
  }, delay);
}

chrome.storage.local.get(['agesAmbientConfig', 'agesConnection'], (res) => {
  if (res && res.agesAmbientConfig) {
    ambientConfig = { ...ambientConfig, ...res.agesAmbientConfig };
  }
  if (res && res.agesConnection && res.agesConnection.failures > 0) {
    connectionState = { ...connectionState, ...res.agesConnection, online: false };
    if (connectionState.nextRetryAt > Date.now()) scheduleReconnect(connectionState.nextRetryAt - Date.now());
  }
});

function pushLog(entry) {
  consoleLogs.unshift({ ...entry, ts: new Date().toISOString() });
  if (consoleLogs.length > 60) consoleLogs.length = 60;
}

function pushNetError(entry) {
  networkErrors.unshift({ ...entry, ts: new Date().toISOString() });
  if (networkErrors.length > 40) networkErrors.length = 40;
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (method === 'Runtime.consoleAPICalled') {
    const text = (params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ');
    pushLog({ tabId: source.tabId, level: params.type || 'log', text });
  } else if (method === 'Runtime.exceptionThrown') {
    const desc = params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'Uncaught exception';
    pushLog({ tabId: source.tabId, level: 'error', text: desc });
  } else if (method === 'Network.loadingFailed') {
    pushNetError({ tabId: source.tabId, errorText: params.errorText || 'Failed', type: params.type || '' });
  }
});

chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId) attachedTabs.delete(source.tabId);
});

async function attachDebugger(tabId) {
  const probe = async () => {
    // A stale attachment (e.g. after an extension reload) makes sendCommand hang forever.
    // Probe with a short hard timeout so we can force a clean detach + re-attach instead.
    await Promise.race([
      chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', { expression: '1', returnByValue: true }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('debugger probe timed out')), 3000)),
    ]);
  };
  if (attachedTabs.has(tabId)) {
    try {
      await probe();
      return { ok: true, attached: true, tabId };
    } catch {
      // Fall through to a clean re-attach below.
    }
  }
  try {
    await chrome.debugger.detach({ tabId });
  } catch {}
  attachedTabs.delete(tabId);
  await chrome.debugger.attach({ tabId }, '1.3');
  attachedTabs.add(tabId);
  await chrome.debugger.sendCommand({ tabId }, 'Runtime.enable');
  await chrome.debugger.sendCommand({ tabId }, 'Network.enable');
  await chrome.debugger.sendCommand({ tabId }, 'Page.enable');
  // Thaw a tab frozen by Chrome's Memory Saver without stealing OS focus.
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Page.setWebLifecycleState', { state: 'active' });
  } catch {}
  return { ok: true, attached: true, tabId };
}

async function detachDebugger(tabId) {
  if (!attachedTabs.has(tabId)) return { ok: true, attached: false };
  await chrome.debugger.detach({ tabId });
  attachedTabs.delete(tabId);
  return { ok: true, attached: false };
}

async function getBrowserSnapshot() {
  const tabs = await chrome.tabs.query({});
  const downloads = await chrome.downloads.search({ limit: 15, orderBy: ['-startTime'] });
  const activeTab = tabs.find((t) => t.active && t.lastFocusedWindow) || tabs.find((t) => t.active) || tabs[0];
  return {
    connected: true,
    browser: navigator.userAgent.includes('Edg/') ? 'Microsoft Edge' : 'Google Chrome',
    activeTabId: activeTab?.id || null,
    activeUrl: activeTab?.url || '',
    activeTitle: activeTab?.title || '',
    attachedDebugTabs: Array.from(attachedTabs),
    ambientConfig,
    tabs: tabs.map((t) => ({
      id: t.id,
      windowId: t.windowId,
      title: t.title || '',
      url: t.url || '',
      active: Boolean(t.active),
      pinned: Boolean(t.pinned),
      audible: Boolean(t.audible),
      muted: Boolean(t.mutedInfo?.muted),
      debugging: attachedTabs.has(t.id),
    })),
    downloads: downloads.map((d) => ({
      id: d.id,
      filename: d.filename ? d.filename.split(/[/\\]/).pop() : 'download',
      fullPath: d.filename || '',
      url: d.url || '',
      state: d.state,
      bytesReceived: d.bytesReceived,
      totalBytes: d.totalBytes,
      mime: d.mime || '',
    })),
    consoleLogs: consoleLogs.slice(0, 25),
    networkErrors: networkErrors.slice(0, 15),
  };
}

async function controlBrowserVideo(op) {
  const tabs = await chrome.tabs.query({});
  const activeTab = tabs.find((t) => t.active && t.lastFocusedWindow) || tabs.find((t) => t.active);
  const ytTab =
    (activeTab && /youtube\.com|youtu\.be|vimeo\.com|twitch\.tv/i.test(activeTab.url || '') ? activeTab : null) ||
    tabs.find((t) => /youtube\.com\/watch|youtu\.be|vimeo\.com|twitch\.tv/i.test(t.url || '')) ||
    tabs.find((t) => /youtube\.com/i.test(t.url || '')) ||
    activeTab;

  if (!ytTab?.id) {
    return { ok: false, error: 'No video or YouTube tab open in browser' };
  }

  await chrome.tabs.update(ytTab.id, { active: true }).catch(() => {});
  await chrome.windows.update(ytTab.windowId, { focused: true }).catch(() => {});

  try {
    const res = await chrome.tabs.sendMessage(ytTab.id, { type: 'AGES_VIDEO_CMD', op });
    if (res && res.ok) return { ...res, tabId: ytTab.id, url: ytTab.url };
  } catch {}

  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: ytTab.id },
    args: [op],
    func: (operation) => {
      const v = document.querySelector('video');
      if (!v) return { ok: false, error: 'No <video> element found' };
      if (operation === 'play') {
        void v.play().catch(() => {});
        return { ok: true, state: 'playing', title: document.title };
      }
      if (operation === 'pause') {
        v.pause();
        return { ok: true, state: 'paused', title: document.title };
      }
      if (v.paused) {
        void v.play().catch(() => {});
        return { ok: true, state: 'playing', title: document.title };
      }
      v.pause();
      return { ok: true, state: 'paused', title: document.title };
    },
  });
  return { ...(result || { ok: false }), tabId: ytTab.id, url: ytTab.url };
}

async function executeExtensionCommand(cmd) {
  const { action, args = {} } = cmd;
  const tabs = await chrome.tabs.query({});
  const activeTab = tabs.find((t) => t.active && t.lastFocusedWindow) || tabs.find((t) => t.active) || tabs[0];
  const targetTabId = Number(args.tabId || activeTab?.id || 0);

  if (action === 'list_tabs' || action === 'sync') {
    return await getBrowserSnapshot();
  }
  if (action === 'play_video') {
    return await controlBrowserVideo('play');
  }
  if (action === 'pause_video') {
    return await controlBrowserVideo('pause');
  }
  if (action === 'toggle_video') {
    return await controlBrowserVideo('toggle');
  }
  if (action === 'mute_tab') {
    if (!targetTabId) return { ok: false, error: 'No active tab' };
    const t = tabs.find((x) => x.id === targetTabId);
    const nextMuted = args.muted !== undefined ? Boolean(args.muted) : !Boolean(t?.mutedInfo?.muted);
    await chrome.tabs.update(targetTabId, { muted: nextMuted });
    return { ok: true, tabId: targetTabId, muted: nextMuted };
  }
  if (action === 'pin_tab') {
    if (!targetTabId) return { ok: false, error: 'No active tab' };
    const t = tabs.find((x) => x.id === targetTabId);
    const nextPinned = args.pinned !== undefined ? Boolean(args.pinned) : !Boolean(t?.pinned);
    await chrome.tabs.update(targetTabId, { pinned: nextPinned });
    return { ok: true, tabId: targetTabId, pinned: nextPinned };
  }
  if (action === 'draw_2d_tab') {
    if (!activeTab?.windowId) return { ok: false, error: 'No active window' };
    const dataUrl = await chrome.tabs.captureVisibleTab(activeTab.windowId, { format: 'png' }).catch(() => null);
    await fetch(`${AGES_ORIGIN}/api/overlay/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: '2d', prompt: `2D annotate tab: ${activeTab.title || activeTab.url || ''}`, dataUrl }),
    }).catch(() => {});
    return { ok: true, tab: activeTab.title || '' };
  }
  if (action === 'relay_gemini') {
    const dom = targetTabId ? await extractTabDom(targetTabId).catch(() => null) : null;
    const res = await fetch(`${AGES_ORIGIN}/api/gemini-bridge/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: `Summarize key content on "${dom?.title || activeTab?.title || ''}" (${dom?.url || activeTab?.url || ''}): ${(dom?.text || '').slice(0, 800)}`,
      }),
    }).then((r) => r.json()).catch(() => ({ ok: false }));
    return { ok: Boolean(res?.ok), reply: res?.reply || res?.error || 'Gemini relay checked' };
  }
  if (action === 'duplicate_tab') {
    if (!targetTabId) return { ok: false, error: 'No active tab' };
    const dup = await chrome.tabs.duplicate(targetTabId);
    return { ok: true, tabId: dup?.id };
  }
  if (action === 'set_ambient_config') {
    ambientConfig = {
      enabled: args.enabled !== undefined ? Boolean(args.enabled) : ambientConfig.enabled,
      fullscreenOnly: args.fullscreenOnly !== undefined ? Boolean(args.fullscreenOnly) : ambientConfig.fullscreenOnly,
      videoEnhancerEnabled:
        args.videoEnhancerEnabled !== undefined ? Boolean(args.videoEnhancerEnabled) : ambientConfig.videoEnhancerEnabled,
      videoEnhancerMode:
        args.videoEnhancerMode === 'webgl2' || args.videoEnhancerMode === 'svg'
          ? args.videoEnhancerMode
          : ambientConfig.videoEnhancerMode,
      videoEnhancerStrength:
        typeof args.videoEnhancerStrength === 'number' ? args.videoEnhancerStrength : ambientConfig.videoEnhancerStrength,
      videoEnhancerScope:
        args.videoEnhancerScope === 'video' || args.videoEnhancerScope === 'all'
          ? args.videoEnhancerScope
          : ambientConfig.videoEnhancerScope,
    };
    chrome.storage.local.set({ agesAmbientConfig: ambientConfig });
    const allTabs = await chrome.tabs.query({});
    for (const t of allTabs) {
      if (t.id) {
        chrome.tabs.sendMessage(t.id, { type: 'AGES_ENHANCER_CONFIG', config: ambientConfig }).catch(() => {});
      }
    }
    return { ok: true, ambientConfig };
  }
  if (action === 'open_tab') {
    const url = /^https?:\/\//i.test(args.url || '') ? args.url : `https://${args.url || 'google.com'}`;
    const created = await chrome.tabs.create({ url, active: true });
    return { ok: true, tabId: created.id, url };
  }
  if (action === 'switch_tab') {
    const query = String(args.query || '').toLowerCase();
    const match = args.tabId
      ? tabs.find((t) => t.id === Number(args.tabId))
      : tabs.find((t) => (t.title || '').toLowerCase().includes(query) || (t.url || '').toLowerCase().includes(query));
    if (!match?.id) return { ok: false, error: 'Tab not found' };
    await chrome.tabs.update(match.id, { active: true });
    await chrome.windows.update(match.windowId, { focused: true });
    return { ok: true, tabId: match.id, title: match.title };
  }
  if (action === 'close_tab') {
    const id = Number(args.tabId || targetTabId);
    if (id) await chrome.tabs.remove(id);
    return { ok: true, closedTabId: id };
  }
  if (action === 'reload_tab') {
    if (targetTabId) await chrome.tabs.reload(targetTabId, { bypassCache: Boolean(args.hard) });
    return { ok: true, tabId: targetTabId };
  }
  if (action === 'debug_attach') {
    if (!targetTabId) return { ok: false, error: 'No active tab' };
    return await attachDebugger(targetTabId);
  }
  if (action === 'debug_detach') {
    if (!targetTabId) return { ok: false, error: 'No active tab' };
    return await detachDebugger(targetTabId);
  }
  if (action === 'navigate_tab') {
    const id = Number(args.tabId || targetTabId);
    if (!id) return { ok: false, error: 'No tab' };
    const url = String(args.url || '');
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'navigate_tab requires an http(s) URL' };
    await chrome.tabs.update(id, { url });
    return { ok: true, tabId: id, url };
  }
  if (action === 'debug_eval') {
    if (!targetTabId) return { ok: false, error: 'No active tab' };
    await attachDebugger(targetTabId);
    const evalRes = await chrome.debugger.sendCommand({ tabId: targetTabId }, 'Runtime.evaluate', {
      expression: String(args.expression || 'document.title'),
      returnByValue: true,
      awaitPromise: Boolean(args.awaitPromise),
      userGesture: true,
    });
    if (evalRes?.exceptionDetails) {
      const detail =
        evalRes.exceptionDetails.exception?.description ||
        evalRes.exceptionDetails.text ||
        'Runtime.evaluate threw';
      return { ok: false, error: detail };
    }
    return { ok: true, result: evalRes?.result?.value ?? evalRes?.result };
  }
  if (action === 'debug_set_file') {
    if (!targetTabId) return { ok: false, error: 'No active tab' };
    const filePath = String(args.filePath || '');
    if (!filePath) return { ok: false, error: 'debug_set_file requires filePath' };
    await attachDebugger(targetTabId);
    await chrome.debugger.sendCommand({ tabId: targetTabId }, 'DOM.enable');
    const doc = await chrome.debugger.sendCommand({ tabId: targetTabId }, 'DOM.getDocument', { depth: 0 });
    const rootId = doc?.root?.nodeId;
    if (!rootId) return { ok: false, error: 'Could not read the page DOM root' };
    const selectors = Array.isArray(args.selectors) && args.selectors.length
      ? args.selectors.map(String)
      : ['input[type="file"]', 'input[type="file"][accept*="image"]', 'form input[type="file"]'];
    for (const selector of selectors) {
      const q = await chrome.debugger.sendCommand({ tabId: targetTabId }, 'DOM.querySelector', { nodeId: rootId, selector });
      if (q?.nodeId) {
        await chrome.debugger.sendCommand({ tabId: targetTabId }, 'DOM.setFileInputFiles', { files: [filePath], nodeId: q.nodeId });
        return { ok: true, nodeId: q.nodeId, selector };
      }
    }
    return { ok: false, error: 'No file input found on the page for image attach' };
  }
  if (action === 'debug_screenshot') {
    if (!targetTabId) return { ok: false, error: 'No active tab' };
    await attachDebugger(targetTabId);
    const shot = await chrome.debugger.sendCommand({ tabId: targetTabId }, 'Page.captureScreenshot', {
      format: 'jpeg',
      quality: 75,
    });
    return { ok: true, dataUrl: shot?.data ? `data:image/jpeg;base64,${shot.data}` : null };
  }
  if (action === 'debug_logs') {
    return { ok: true, consoleLogs: consoleLogs.slice(0, 30), networkErrors: networkErrors.slice(0, 20) };
  }
  if (action === 'extract_dom') {
    if (!targetTabId) return { ok: false, error: 'No active tab' };
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: targetTabId },
      func: () => ({
        title: document.title,
        url: location.href,
        selection: String(window.getSelection() || '').slice(0, 2000),
        text: (document.body?.innerText || '').slice(0, 8000),
      }),
    });
    return { ok: true, dom: result };
  }
  if (action === 'downloads_list') {
    const list = await chrome.downloads.search({ limit: 20, orderBy: ['-startTime'] });
    return { ok: true, downloads: list };
  }
  if (action === 'download_url') {
    const id = await chrome.downloads.download({ url: String(args.url || ''), saveAs: false });
    return { ok: true, downloadId: id };
  }
  if (action === 'download_open') {
    const id = Number(args.downloadId || 0);
    if (id) await chrome.downloads.open(id);
    return { ok: true, downloadId: id };
  }
  if (action === 'download_show') {
    const id = Number(args.downloadId || 0);
    if (id) chrome.downloads.show(id);
    return { ok: true, downloadId: id };
  }
  return { ok: false, error: `Unknown extension action: ${action}` };
}

async function syncWithAgesServer(force = false) {
  if (syncing) return;
  if (!force && connectionState.nextRetryAt > Date.now()) return;
  syncing = true;
  try {
    const snapshot = await getBrowserSnapshot();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4_000);
    let res;
    try {
      res = await fetch(`${AGES_ORIGIN}/api/extension/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snapshot),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new Error(`Aegis server HTTP ${res.status}`);
    const data = await res.json();
    connectionState = {
      ...connectionState,
      online: true,
      failures: 0,
      lastOkAt: Date.now(),
      lastError: '',
      nextRetryAt: 0,
    };
    publishConnection();
    if (data.ambientConfig) {
      ambientConfig = { ...ambientConfig, ...data.ambientConfig };
      chrome.storage.local.set({ agesAmbientConfig: ambientConfig });
    }
    const commands = Array.isArray(data.commands) ? data.commands : [];
    for (const cmd of commands) {
      let result;
      try {
        result = await executeExtensionCommand(cmd);
      } catch (err) {
        result = { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
      await fetch(`${AGES_ORIGIN}/api/extension/result`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commandId: cmd.id, result }),
      }).catch(() => {});
    }
  } catch (err) {
    const failures = Math.min(connectionState.failures + 1, 8);
    const delay = Math.min(60_000, 1_500 * 2 ** (failures - 1));
    connectionState = {
      ...connectionState,
      online: false,
      failures,
      lastError: err instanceof Error ? err.message : String(err),
      nextRetryAt: Date.now() + delay,
    };
    publishConnection();
    scheduleReconnect(delay);
  } finally {
    syncing = false;
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('ages-sync', { periodInMinutes: 0.5 });
  void syncWithAgesServer(true);
});
chrome.alarms.create('ages-sync', { periodInMinutes: 0.5 });

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'ages-sync') void syncWithAgesServer();
});

chrome.tabs.onActivated.addListener(() => void syncWithAgesServer());
chrome.tabs.onUpdated.addListener((_id, info) => {
  if (info.status === 'complete') void syncWithAgesServer();
});
chrome.downloads.onChanged.addListener(() => void syncWithAgesServer());

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'AGES_AMBIENT_FRAME' && msg.payload) {
    (async () => {
      const p = msg.payload;
      if (!ambientConfig.enabled || !p.active) {
        await fetch(`${AGES_ORIGIN}/api/ambient/colors`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ active: false }),
        }).catch(() => {});
        return;
      }
      let winFullscreen = Boolean(p.isFullscreen);
      if (!winFullscreen && sender?.tab?.windowId) {
        try {
          const win = await chrome.windows.get(sender.tab.windowId);
          if (win?.state === 'fullscreen') winFullscreen = true;
        } catch {}
      }
      if (ambientConfig.fullscreenOnly && !winFullscreen) {
        await fetch(`${AGES_ORIGIN}/api/ambient/colors`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ active: false, isFullscreen: false }),
        }).catch(() => {});
        return;
      }
      await fetch(`${AGES_ORIGIN}/api/ambient/colors`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...p, isFullscreen: winFullscreen }),
      }).catch(() => {});
    })();
    return false;
  }

  if (msg?.type === 'AGES_POPUP_CMD') {
    executeExtensionCommand(msg.payload)
      .then((res) => {
        void syncWithAgesServer();
        sendResponse(res);
      })
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg?.type === 'AGES_FORCE_SYNC') {
    connectionState.nextRetryAt = 0;
    syncWithAgesServer(true)
      .then(() => sendResponse({ ok: connectionState.online, connection: connectionState }))
      .catch(() => sendResponse({ ok: false, connection: connectionState }));
    return true;
  }
});

setInterval(() => {
  if (Date.now() >= connectionState.nextRetryAt) void syncWithAgesServer();
}, 4000);
