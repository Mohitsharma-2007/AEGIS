const {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  screen,
  desktopCapturer,
  Tray,
  Menu,
  nativeImage,
  session,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const { spawn } = require('node:child_process');

// Prevent Windows 11 / NVIDIA DWM flickering, occlusion pauses, and video overlay flashes
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('use-angle', 'd3d11');
app.commandLine.appendSwitch('disable-direct-composition-video-overlays');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
logLifecycle('startup autoplay-policy=' + app.commandLine.getSwitchValue('autoplay-policy'));

function loadAegisNativeAddon() {
  const candidates = [
    path.join(__dirname, '..', 'native', 'dist', 'aegis_native.node'),
    process.resourcesPath ? path.join(process.resourcesPath, 'native', 'aegis_native.node') : '',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        return require(p);
      } catch (err) {
        logLifecycle(`native addon load error (${p}): ${err?.message || err}`);
      }
    }
  }
  return null;
}

const aegisNative = loadAegisNativeAddon();
logLifecycle('native addon loaded=' + Boolean(aegisNative));

let mainWindow = null;
let notchWindow = null;
let cursorHudWindow = null;
let cursorHudTimer = null;
let latestCursorCapture = null;
let overlayWindow = null;
// Seamless overlay pointer policy: the renderer reports the rects that are actually interactive
// (toolbar, paper card, 3D inspector, callouts). Everything else stays click-through so the app
// underneath keeps working while Aegis drawings float above it.
let overlayHitRegions = [];
let overlayForceInteractive = false;
let overlayIgnoreMouse = null;
let trayPillWindow = null;
let glowWindow = null;
let glowHideTimer = null;
let tray = null;
let serverProc = null;
let voiceProc = null;
let hotkeyProc = null;
let studioAmbientTimer = null;
let studioAmbientActive = false;
let currentFallbackHotkey = 'Alt+Shift+A';
// Track every chord we own so we can re-bind one without wiping the rest.
const registeredHotkeys = new Set();
function registerHotkey(accelerator, handler, label) {
  if (!accelerator) return false;
  try {
    const ok = globalShortcut.register(accelerator, handler);
    if (ok) {
      registeredHotkeys.add(accelerator);
      logLifecycle(`hotkey registered: ${accelerator}${label ? ` (${label})` : ''}`);
    } else {
      logLifecycle(`hotkey FAILED — already owned by another app? ${accelerator}${label ? ` (${label})` : ''}`);
    }
    return ok;
  } catch (err) {
    logLifecycle(`hotkey error ${accelerator}: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}
function unregisterHotkey(accelerator) {
  if (!accelerator) return;
  try {
    globalShortcut.unregister(accelerator);
  } catch {}
  registeredHotkeys.delete(accelerator);
}
let isQuitting = false;
let currentNotchStyle = 'attached'; // 'attached' | 'floating'
let currentNotchExpanded = false;
// Real rendered Notch pill/panel rect (window-relative), synced from the renderer via
// `ages:sync-notch-region`. Drives the cursor hit-test so hover/click match exactly what
// is on screen instead of hardcoded padding.
let lastNotchRegion = null; // { x, y, width, height } | null
let currentAegisPhase = 'standby'; // 'standby' | 'listening' | 'thinking' | 'working' | 'speaking'
let fullscreenAmbilightActive = false;
let edgeLightingConfig = {
  enabled: true,
  preset: 'phase_adaptive',
  customColor: '#38bdf8',
  phaseColors: {
    listening: '#38bdf8',
    thinking: '#a78bfa',
    working: '#d96b52',
    speaking: '#f5b544',
  },
  intensity: 0.85,
  thickness: 5,
  animationSpeed: 1.0,
  fullscreenAmbilight: true,
};
// Edge lighting ONLY activates during live voice (listening/speaking) or explicit Studio/Fullscreen Ambilight — NEVER during normal text chat thinking/working.
const ACTIVE_GLOW_PHASES = new Set(['listening', 'speaking', 'studio_lighting']);

// --- Lifecycle diagnostics: never die silently again. Every unexpected exit or crash is appended here. ---
const lifecycleLog = path.join(__dirname, '..', 'data', 'electron-lifecycle.log');
function logLifecycle(message) {
  try {
    fs.mkdirSync(path.dirname(lifecycleLog), { recursive: true });
    fs.appendFileSync(lifecycleLog, `[${new Date().toISOString()}] ${message}\n`);
  } catch {}
}
process.on('uncaughtException', (err) => {
  logLifecycle(`uncaughtException: ${err && err.stack ? err.stack : String(err)}`);
});
process.on('unhandledRejection', (reason) => {
  logLifecycle(`unhandledRejection: ${reason instanceof Error ? reason.stack : String(reason)}`);
});
process.on('exit', (code) => {
  logLifecycle(`process exit code=${code}`);
});
app.on('render-process-gone', (_event, _contents, details) => {
  logLifecycle(`render-process-gone reason=${details && details.reason} exitCode=${details && details.exitCode}`);
});
app.on('web-contents-created', (_event, contents) => {
  try {
    contents.setAudioMuted(false);
    contents.setBackgroundThrottling(false);
  } catch {}
  contents.on('console-message', (_e, level, message, line, sourceId) => {
    logLifecycle(`renderer-console [${level}] ${sourceId}:${line} ${message}`);
  });
});
app.on('child-process-gone', (_event, details) => {
  logLifecycle(`child-process-gone type=${details && details.type} reason=${details && details.reason}`);
});
// Ages is a tray-resident workstation: closing every window must not terminate the app.
app.on('window-all-closed', () => {
  logLifecycle('window-all-closed — staying resident in tray');
});

/**
 * Win32 Transparent Window Polish:
 * On Windows 11 + Electron 35, mutating GWL_STYLE via SetWindowLongPtr or setting thickFrame:false
 * on a transparent frameless BrowserWindow triggers Chromium's OnNCCalcSize to paint a 31px white
 * top caption strip. Keep Electron's native layered transparent window intact and enforce DWM
 * non-client disabling synchronously via a warm persistent PowerShell helper (<2ms per window):
 *   - DWMWA_NCRENDERING_POLICY (2) = 1 (DWMNCRP_DISABLED)
 *   - DWMWA_TRANSITIONS_FORCEDISABLED (3) = 1
 *   - DWMWA_WINDOW_CORNER_PREFERENCE (33) = 1 (DWMWCP_DONOTROUND)
 *   - DWMWA_BORDER_COLOR (34) = 0xFFFFFFFE (DWMWA_COLOR_NONE)
 */
let dwmHelperProc = null;
function ensureWin32DwmHelper() {
  if (process.platform !== 'win32') return null;
  if (dwmHelperProc && !dwmHelperProc.killed && dwmHelperProc.exitCode === null) return dwmHelperProc;
  try {
    const initScript = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class AgesWin32Dwm {
  [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);
}
"@
while (($line = [Console]::In.ReadLine()) -ne $null) {
  $trimmed = $line.Trim()
  if (-not $trimmed) { continue }
  try {
    $h = [IntPtr]::new([Int64]$trimmed)
    $ncPolicy = 1
    [void][AgesWin32Dwm]::DwmSetWindowAttribute($h, 2, [ref]$ncPolicy, 4)
    $noTrans = 1
    [void][AgesWin32Dwm]::DwmSetWindowAttribute($h, 3, [ref]$noTrans, 4)
    $cornerPref = 1
    [void][AgesWin32Dwm]::DwmSetWindowAttribute($h, 33, [ref]$cornerPref, 4)
    $noBorder = [BitConverter]::ToInt32([BitConverter]::GetBytes([UInt32]0xFFFFFFFE), 0)
    [void][AgesWin32Dwm]::DwmSetWindowAttribute($h, 34, [ref]$noBorder, 4)
  } catch {}
}
`;
    dwmHelperProc = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', initScript], {
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    dwmHelperProc.on('exit', () => {
      dwmHelperProc = null;
    });
    dwmHelperProc.on('error', () => {
      dwmHelperProc = null;
    });
    return dwmHelperProc;
  } catch {
    return null;
  }
}

function stripWin32NonClientFrame(win, roundCorners = false) {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return;
  try {
    const buf = win.getNativeWindowHandle();
    const hwnd = buf.length >= 8 ? buf.readBigInt64LE(0).toString() : String(buf.readInt32LE(0));
    if (aegisNative?.applyBorderlessNoFlicker) {
      aegisNative.applyBorderlessNoFlicker(hwnd, roundCorners);
      return;
    }
    const helper = ensureWin32DwmHelper();
    if (helper && helper.stdin && !helper.stdin.destroyed) {
      helper.stdin.write(`${hwnd}\n`);
    }
  } catch {}
}

function fetchInitialEdgeLightingSettings() {
  try {
    const req = http.get(`${SERVER_ORIGIN}/api/settings/edge-lighting`, { timeout: 2500 }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (raw += c));
      res.on('end', () => {
        try {
          const data = JSON.parse(raw);
          if (data && typeof data === 'object') {
            edgeLightingConfig = { ...edgeLightingConfig, ...data };
            if (glowWindow && !glowWindow.isDestroyed()) {
              glowWindow.webContents.send('ages:glow-update', { settings: edgeLightingConfig });
            }
            syncGlowWindowVisibility();
          }
        } catch {}
      });
    });
    req.on('error', () => {});
  } catch {}
}

const API_HOST = process.env.AGES_API_HOST || '127.0.0.1';
const API_PORT = Number(process.env.AGES_API_PORT || 4320);
const SERVER_ORIGIN = ['http', '://', API_HOST, ':', String(API_PORT)].join('');
const DEV_URL = process.env.AGES_DEV_URL || '';
const DIST_SERVER = path.join(__dirname, '..', 'dist', 'server', 'server', 'index.js');

function getAppOrigin() {
  return DEV_URL || SERVER_ORIGIN;
}

/**
 * Block browser-style shortcuts inside the native desktop app:
 * - Ctrl+W / Cmd+W (must NEVER close the Notch or Workstation)
 * - Ctrl+R / Ctrl+Shift+R / F5 (must NEVER reload the desktop app)
 */
function hardenDesktopShortcuts(win) {
  if (!win || win.isDestroyed()) return;
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = (input.key || '').toLowerCase();
    const ctrlOrMeta = Boolean(input.control || input.meta);
    // Block browser-like close/reload shortcuts inside the desktop app while keeping intentional app/dev chords usable
    if (ctrlOrMeta && !input.alt && !input.shift && (key === 'w' || key === 'q')) {
      event.preventDefault();
      return;
    }
    if (ctrlOrMeta && input.shift && key === 'r') {
      event.preventDefault();
      return;
    }
    if (key === 'f5') {
      event.preventDefault();
      return;
    }
  });
}

function showNotch() {
  if (!notchWindow || notchWindow.isDestroyed()) createNotchWindow();
  if (notchWindow && !notchWindow.isDestroyed()) {
    // NEVER mutate setFocusable() or call stripWin32NonClientFrame on transparent layered windows:
    // toggling WS_EX_NOACTIVATE after creation causes Windows 11 / Chromium OnNCCalcSize to paint a white 31px bar.
    notchWindow.setAlwaysOnTop(true, 'screen-saver');
    notchWindow.showInactive();
  }
}

function setCursorHudPhase(phase = 'standby', label = '') {
  if (cursorHudWindow && !cursorHudWindow.isDestroyed()) {
    try {
      cursorHudWindow.setAlwaysOnTop(true, 'screen-saver');
      cursorHudWindow.webContents.send('ages:cursor-phase', { phase, label });
    } catch {}
  }
}

function setOverlayIgnoreMouse(ignore) {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  const next = Boolean(ignore);
  if (overlayIgnoreMouse === next) return;
  overlayIgnoreMouse = next;
  try {
    overlayWindow.setIgnoreMouseEvents(next, next ? { forward: true } : undefined);
  } catch {}
}

/** Called from the cursor timer so clicks always reach the app outside Aegis surfaces. */
function updateOverlayMousePolicy(point) {
  if (!overlayWindow || overlayWindow.isDestroyed() || !overlayWindow.isVisible()) return;
  if (overlayForceInteractive) {
    setOverlayIgnoreMouse(false);
    return;
  }
  let inside = false;
  if (overlayHitRegions.length) {
    const b = overlayWindow.getBounds();
    const lx = point.x - b.x;
    const ly = point.y - b.y;
    inside = overlayHitRegions.some(
      (r) => lx >= r.x && lx <= r.x + r.w && ly >= r.y && ly <= r.y + r.h,
    );
  }
  setOverlayIgnoreMouse(!inside);
}

function createCursorHudWindow() {
  if (cursorHudWindow && !cursorHudWindow.isDestroyed()) return;
  const pt = screen.getCursorScreenPoint();
  const winW = 200;
  const winH = 128;
  const hotX = 56;
  const hotY = 56;
  cursorHudWindow = new BrowserWindow({
    x: Math.round(pt.x - hotX),
    y: Math.round(pt.y - hotY),
    width: winW,
    height: winH,
    title: '',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    roundedCorners: false,
    autoHideMenuBar: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    movable: false,
    fullscreenable: false,
    hasShadow: false,
    focusable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  cursorHudWindow.setAlwaysOnTop(true, 'screen-saver');
  cursorHudWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  cursorHudWindow.setIgnoreMouseEvents(true, { forward: false });
  cursorHudWindow.loadFile(path.join(__dirname, '..', 'cursor-hud.html'));
  cursorHudWindow.once('ready-to-show', () => {
    if (cursorHudWindow && !cursorHudWindow.isDestroyed()) {
      cursorHudWindow.showInactive();
    }
  });
  let lastX = pt.x;
  let lastY = pt.y;
  let lastMovedAt = 0;
  let wasMoving = false;
  let zAssertTick = 0;
  let lastNotchHover = false;
  if (cursorHudTimer) clearInterval(cursorHudTimer);
  cursorHudTimer = setInterval(() => {
    if (isQuitting || !cursorHudWindow || cursorHudWindow.isDestroyed()) return;
    try {
      const p = screen.getCursorScreenPoint();
      const dx = p.x - lastX;
      const dy = p.y - lastY;
      const now = Date.now();
      if (dx !== 0 || dy !== 0) {
        lastX = p.x;
        lastY = p.y;
        lastMovedAt = now;
        wasMoving = true;
        cursorHudWindow.setBounds({ x: Math.round(p.x - hotX), y: Math.round(p.y - hotY), width: winW, height: winH }, false);
        cursorHudWindow.webContents.send('ages:cursor-motion', { dx, dy, moving: true });
      } else if (wasMoving && now - lastMovedAt > 90) {
        wasMoving = false;
        cursorHudWindow.webContents.send('ages:cursor-motion', { dx: 0, dy: 0, moving: false });
      }

      // Deterministic 83Hz cursor hit-test for the top Notch pill/panel so hover & click always work
      // instantaneously on Windows 11 without relying on flaky setIgnoreMouseEvents(true, { forward: true }).
      if (notchWindow && !notchWindow.isDestroyed() && notchWindow.isVisible()) {
        const nb = notchWindow.getBounds();
        // Prefer the real rendered pill/panel rect (synced from the renderer). Fall back to
        // conservative padding only until the first sync arrives.
        let hx, hy, hw, hh;
        if (lastNotchRegion && lastNotchRegion.width > 0 && lastNotchRegion.height > 0) {
          hx = nb.x + Math.max(0, Math.round(lastNotchRegion.x));
          hy = nb.y + Math.max(0, Math.round(lastNotchRegion.y));
          hw = Math.max(1, Math.round(lastNotchRegion.width));
          hh = Math.max(1, Math.round(lastNotchRegion.height));
        } else {
          const padX = currentNotchExpanded ? 36 : 120;
          hx = nb.x + padX;
          hy = nb.y;
          hw = Math.max(1, nb.width - padX * 2);
          hh = currentNotchExpanded ? 430 : 48;
        }
        const insideNotch =
          p.x >= hx &&
          p.x <= hx + hw &&
          p.y >= hy &&
          p.y <= hy + hh;
        if (insideNotch !== lastNotchHover) {
          lastNotchHover = insideNotch;
          notchWindow.setIgnoreMouseEvents(!insideNotch, { forward: false });
          if (insideNotch) notchWindow.setAlwaysOnTop(true, 'screen-saver');
          notchWindow.webContents.send('ages:notch-hover', insideNotch);
        }
      } else if (lastNotchHover) {
        lastNotchHover = false;
      }

      if (overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible()) {
        updateOverlayMousePolicy(p);
      }

      zAssertTick = (zAssertTick + 1) % 200;
      if (zAssertTick === 0) {
        if (notchWindow && !notchWindow.isDestroyed() && notchWindow.isVisible()) {
          notchWindow.setAlwaysOnTop(true, 'screen-saver');
        }
        cursorHudWindow.setAlwaysOnTop(true, 'screen-saver');
      }
    } catch {}
  }, 12);
  cursorHudWindow.on('closed', () => {
    if (cursorHudTimer) {
      clearInterval(cursorHudTimer);
      cursorHudTimer = null;
    }
    cursorHudWindow = null;
  });
}

function hideNotch() {
  if (notchWindow && !notchWindow.isDestroyed() && notchWindow.isVisible()) {
    notchWindow.hide();
  }
}

function syncNotchWithMainWindow() {
  const mainActive =
    mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.isVisible() &&
    !mainWindow.isMinimized();

  if (mainActive) {
    hideNotch();
  } else {
    showNotch();
  }
}

function checkServerReady() {
  return new Promise((resolve) => {
    const req = http.get({ hostname: API_HOST, port: API_PORT, path: '/api/health', timeout: 800 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

let serverEnsureInFlight = false;

async function ensureLocalServerRunning() {
  if (serverEnsureInFlight) return;
  serverEnsureInFlight = true;
  try {
    await startLocalServerIfNeeded();
  } catch (err) {
    logLifecycle(`ensureLocalServerRunning failed: ${err instanceof Error ? err.stack : String(err)}`);
  } finally {
    serverEnsureInFlight = false;
  }
}

async function startLocalServerIfNeeded() {
  if (DEV_URL) return;
  if (await checkServerReady()) return;
  if (!fs.existsSync(DIST_SERVER)) {
    logLifecycle(`server bundle missing at ${DIST_SERVER}`);
    return;
  }

  serverProc = spawn(process.execPath, [DIST_SERVER], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      AGES_API_PORT: String(API_PORT),
      ELECTRON_RUN_AS_NODE: '1',
    },
    windowsHide: true,
    stdio: ['ignore', fs.openSync(path.join(__dirname, '..', 'data', 'server.out.log'), 'a'), fs.openSync(path.join(__dirname, '..', 'data', 'server.err.log'), 'a')],
  });
  logLifecycle(`server spawned pid=${serverProc.pid}`);
  serverProc.on('error', (err) => {
    logLifecycle(`server spawn error: ${err.message}`);
  });
  serverProc.on('exit', (code, signal) => {
    logLifecycle(`server exited code=${code} signal=${signal}`);
    serverProc = null;
    if (!isQuitting) {
      setTimeout(() => {
        void ensureLocalServerRunning();
      }, 1500);
    }
  });

  for (let i = 0; i < 120; i++) {
    if (await checkServerReady()) {
      logLifecycle('server ready');
      return;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  logLifecycle('server did not become ready within 30s');
}

function ensureLocalVoiceSidecarRunning() {
  if (process.platform !== 'win32') return;
  if (voiceProc && !voiceProc.killed) return;
  const checkVoice = http.get('http://127.0.0.1:4325/health', (res) => {
    res.resume();
  });
  checkVoice.setTimeout(2500, () => {
    checkVoice.destroy(new Error('voice health check timeout'));
  });
  checkVoice.on('error', () => {
    const candidates = [
      'D:\\Aegis 2\\aegis\\services\\daemon\\.venv311\\Scripts\\python.exe',
      path.join(__dirname, '..', 'services', 'voice', '.venv', 'Scripts', 'python.exe'),
    ];
    const pyExe = candidates.find((p) => fs.existsSync(p));
    const script = path.join(__dirname, '..', 'services', 'voice', 'server.py');
    if (!pyExe || !fs.existsSync(script)) {
      logLifecycle(`voice sidecar not started (python=${Boolean(pyExe)} script=${fs.existsSync(script)})`);
      return;
    }
    try {
      const voiceErrFd = fs.openSync(path.join(__dirname, '..', 'data', 'voice-sidecar.err.log'), 'a');
      voiceProc = spawn(pyExe, [script], {
        cwd: path.join(__dirname, '..'),
        env: {
          ...process.env,
          AGES_VOICE_PORT: '4325',
          VOICES_DIR: 'D:\\Aegis 2\\aegis\\services\\daemon\\voices',
        },
        windowsHide: true,
        stdio: ['ignore', 'ignore', voiceErrFd],
      });
      logLifecycle(`voice sidecar spawned pid=${voiceProc.pid}`);
      voiceProc.on('error', (err) => logLifecycle(`voice sidecar spawn error: ${err.message}`));
      voiceProc.on('exit', (code, signal) => {
        logLifecycle(`voice sidecar exited code=${code} signal=${signal}`);
        voiceProc = null;
        if (!isQuitting) {
          setTimeout(() => ensureLocalVoiceSidecarRunning(), 2500);
        }
      });
    } catch (err) {
      logLifecycle(`voice sidecar failed to spawn: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
}

let lastOllamaSpawnAt = 0;

function ensureOllamaRunning() {
  if (process.platform !== 'win32') return;
  if (Date.now() - lastOllamaSpawnAt < 20000) return;
  const check = http.get('http://127.0.0.1:11434/api/version', (res) => {
    res.resume();
  });
  check.setTimeout(2000, () => check.destroy(new Error('ollama health timeout')));
  check.on('error', () => {
    const candidates = [
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe'),
      'C:\\Program Files\\Ollama\\ollama.exe',
    ];
    const exe = candidates.find((p) => fs.existsSync(p));
    if (!exe) {
      logLifecycle('ollama not installed (local models unavailable)');
      return;
    }
    lastOllamaSpawnAt = Date.now();
    try {
      // Detached: Ollama is a machine-wide model server and should outlive the Ages window.
      const child = spawn(exe, ['serve'], {
        cwd: path.join(__dirname, '..'),
        windowsHide: true,
        stdio: 'ignore',
        detached: true,
      });
      child.unref();
      logLifecycle(`ollama serve started pid=${child.pid}`);
    } catch (err) {
      logLifecycle(`ollama serve failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
}

function startWinShiftNativeHook() {
  if (process.platform !== 'win32') return;
  if (aegisNative?.startHotkeyHook) {
    aegisNative.startHotkeyHook();
    let ctrlWinDownAt = 0;
    let lastCtrlWinUpAt = 0;
    let ctrlWinToggledOn = false;
    let ctrlWinTapTimer = null;

    setInterval(() => {
      if (isQuitting) return;
      const ev = aegisNative.pollHotkeyEvents();
      if (!ev) return;
      if (ev & 1) {
        // Hold Ctrl+Alt down -> HeyClicky Talk + cursor-monitor capture + live cursor ring
        setCursorHudPhase('listening', 'TALK');
        try {
          const cap = aegisNative.captureCursorMonitor();
          if (cap?.imageDataUrl) {
            const rawB64 = cap.imageDataUrl.replace(/^data:image\/bmp;base64,/, '');
            const img = nativeImage.createFromBuffer(Buffer.from(rawB64, 'base64'));
            if (!img.isEmpty()) {
              const capW = Math.min(1440, cap.width);
              const resized = img.getSize().width > capW ? img.resize({ width: capW }) : img;
              const jpg = resized.toJPEG(82);
              latestCursorCapture = {
                dataUrl: `data:image/jpeg;base64,${jpg.toString('base64')}`,
                bounds: { x: cap.x, y: cap.y, width: cap.width, height: cap.height },
                scaleFactor: cap.scaleFactor,
                fgHwnd: cap.fgHwnd,
                fgTitle: cap.fgTitle,
                capturedAt: new Date().toISOString(),
              };
            }
          }
        } catch {}
        showNotch();
        if (notchWindow && !notchWindow.isDestroyed()) {
          notchWindow.webContents.send('ages:voice-shortcut', 'ptt-down');
        } else if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ages:voice-shortcut', 'ptt-down');
        }
      }
      if (ev & 2) {
        if (notchWindow && !notchWindow.isDestroyed()) {
          notchWindow.webContents.send('ages:voice-shortcut', 'ptt-up');
        } else if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ages:voice-shortcut', 'ptt-up');
        }
      }
      if (ev & 4) {
        // Double-Tap Ctrl -> expand & focus TSX Notch quick-input bar
        showNotch();
        if (notchWindow && !notchWindow.isDestroyed()) {
          notchWindow.setIgnoreMouseEvents(false);
          notchWindow.focus();
          notchWindow.webContents.send('ages:voice-shortcut', 'quick-type');
        }
      }
      if (ev & 16) {
        // Hold or Double-Tap Ctrl+Win -> Dictate directly into active text input
        const now = Date.now();
        if (ctrlWinTapTimer) {
          clearTimeout(ctrlWinTapTimer);
          ctrlWinTapTimer = null;
        }
        showNotch();
        if (ctrlWinToggledOn) {
          ctrlWinToggledOn = false;
          setCursorHudPhase('standby', 'AEGIS');
          if (notchWindow && !notchWindow.isDestroyed()) {
            notchWindow.webContents.send('ages:voice-shortcut', 'dictate-up');
          }
        } else if (now - lastCtrlWinUpAt < 520) {
          // Double-tap Ctrl+Win -> toggle listening ON continuously until next tap/Stop/Esc
          ctrlWinToggledOn = true;
          ctrlWinDownAt = now;
          setCursorHudPhase('dictating', 'DICTATE');
          if (notchWindow && !notchWindow.isDestroyed()) {
            notchWindow.webContents.send('ages:voice-shortcut', 'dictate-toggle');
          }
        } else {
          ctrlWinDownAt = now;
          setCursorHudPhase('dictating', 'DICTATE');
          if (notchWindow && !notchWindow.isDestroyed()) {
            notchWindow.webContents.send('ages:voice-shortcut', 'dictate-down');
          }
        }
      }
      if (ev & 32) {
        const now = Date.now();
        lastCtrlWinUpAt = now;
        const heldMs = now - ctrlWinDownAt;
        if (!ctrlWinToggledOn) {
          if (heldMs >= 320) {
            setCursorHudPhase('standby', 'AEGIS');
            if (notchWindow && !notchWindow.isDestroyed()) {
              notchWindow.webContents.send('ages:voice-shortcut', 'dictate-up');
            }
          } else {
            ctrlWinTapTimer = setTimeout(() => {
              ctrlWinTapTimer = null;
              if (!ctrlWinToggledOn && notchWindow && !notchWindow.isDestroyed()) {
                setCursorHudPhase('standby', 'AEGIS');
                notchWindow.webContents.send('ages:voice-shortcut', 'dictate-up');
              }
            }, 530);
          }
        }
      }
      if (ev & 64) {
        // Escape -> immediately cancel active voice/dictation listening & reset cursor HUD
        ctrlWinToggledOn = false;
        if (ctrlWinTapTimer) {
          clearTimeout(ctrlWinTapTimer);
          ctrlWinTapTimer = null;
        }
        setCursorHudPhase('standby', 'AEGIS');
        if (notchWindow && !notchWindow.isDestroyed()) {
          notchWindow.webContents.send('ages:voice-shortcut', 'cancel-voice');
        }
      }
      if (ev & 128) {
        if (cursorHudWindow && !cursorHudWindow.isDestroyed()) {
          try { cursorHudWindow.webContents.send('ages:cursor-click', { down: true }); } catch {}
        }
      }
      if (ev & 256) {
        if (cursorHudWindow && !cursorHudWindow.isDestroyed()) {
          try { cursorHudWindow.webContents.send('ages:cursor-click', { down: false }); } catch {}
        }
      }
      // NOTE: Win+Shift (bit 8) intentionally disabled so Win+Shift+S always launches Windows Snipping Tool natively.
    }, 25);
    return;
  }
  // Never spawn legacy Win+Shift PowerShell hook (collides with Win+Shift+S).
}

async function capturePrimaryScreenWin32Fallback(width, height, scale) {
  if (process.platform !== 'win32') return '';
  try {
    const { execFile } = require('node:child_process');
    const { promisify } = require('node:util');
    const execFileAsync = promisify(execFile);
    const pw = Math.max(320, Math.round(width * scale));
    const ph = Math.max(240, Math.round(height * scale));
    const capW = Math.min(1440, pw);
    const capH = Math.max(180, Math.round((capW / Math.max(1, pw)) * ph));
    const ps = `
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap(${pw}, ${ph})
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen(0, 0, 0, 0, $bmp.Size)
$g.Dispose()
$scaled = New-Object System.Drawing.Bitmap(${capW}, ${capH})
$gs = [System.Drawing.Graphics]::FromImage($scaled)
$gs.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$gs.DrawImage($bmp, 0, 0, ${capW}, ${capH})
$gs.Dispose()
$bmp.Dispose()
$ms = New-Object System.IO.MemoryStream
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
$encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
$encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [Int64]84)
$scaled.Save($ms, $codec, $encParams)
$scaled.Dispose()
[Convert]::ToBase64String($ms.ToArray())
`;
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], {
      timeout: 3500,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    });
    const b64 = (stdout || '').trim();
    return b64.length > 256 ? `data:image/jpeg;base64,${b64}` : '';
  } catch {
    return '';
  }
}

async function capturePrimaryScreen() {
  const display = screen.getPrimaryDisplay();
  const { width, height } = display.size;
  const scale = display.scaleFactor || 1;
  let dataUrl = '';
  let bounds = { x: display.bounds.x, y: display.bounds.y, width, height };
  let nativeScale = scale;
  let fgHwnd = '';
  let fgTitle = '';

  // Fast <35ms native Rust+C BitBlt capture of the cursor-active monitor (zero PowerShell!)
  if (aegisNative?.captureCursorMonitor) {
    try {
      const cap = aegisNative.captureCursorMonitor();
      if (cap?.imageDataUrl) {
        const rawB64 = cap.imageDataUrl.replace(/^data:image\/bmp;base64,/, '');
        const img = nativeImage.createFromBuffer(Buffer.from(rawB64, 'base64'));
        if (!img.isEmpty()) {
          const capW = Math.min(1440, cap.width);
          const resized = img.getSize().width > capW ? img.resize({ width: capW }) : img;
          const jpgBuf = resized.toJPEG(84);
          if (jpgBuf && jpgBuf.length > 256) {
            dataUrl = `data:image/jpeg;base64,${jpgBuf.toString('base64')}`;
          }
        }
        bounds = { x: cap.x, y: cap.y, width: cap.width, height: cap.height };
        if (typeof cap.scaleFactor === 'number') nativeScale = cap.scaleFactor;
        fgHwnd = cap.fgHwnd || '';
        fgTitle = cap.fgTitle || '';
      }
    } catch {}
  }
  if (!dataUrl) {
    // Cap capture width at 1440px and encode JPEG so vision APIs never hit 413/422 payload limits
    const capW = Math.min(1440, Math.round(width * scale));
    const capH = Math.round((capW / Math.max(1, width)) * height);
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: capW, height: capH },
      });
      const primary = sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
      if (primary && !primary.thumbnail.isEmpty()) {
        try {
          const jpgBuf = primary.thumbnail.toJPEG(84);
          if (jpgBuf && jpgBuf.length > 256) {
            dataUrl = `data:image/jpeg;base64,${jpgBuf.toString('base64')}`;
          }
        } catch {
          const pngUrl = primary.thumbnail.toDataURL();
          if (pngUrl && pngUrl.length > 256) dataUrl = pngUrl;
        }
      }
    } catch {}
  }
  if (!dataUrl) {
    dataUrl = await capturePrimaryScreenWin32Fallback(width, height, scale);
  }
  return {
    dataUrl,
    width,
    height,
    bounds,
    scaleFactor: nativeScale,
    capturedAt: new Date().toISOString(),
  };
}

function getNotchBounds() {
  const display = screen.getPrimaryDisplay();
  const { x, y, width } = display.bounds;
  // Fixed transparent canvas anchored flush to physical top center (y=bounds.y) so Notch never drifts down
  const winW = 740;
  const winH = 450;
  return {
    x: Math.round(x + (width - winW) / 2),
    y: Math.max(0, y),
    width: winW,
    height: winH,
  };
}

function createNotchWindow() {
  const bounds = getNotchBounds();
  notchWindow = new BrowserWindow({
    ...bounds,
    title: '',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    roundedCorners: false,
    autoHideMenuBar: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    movable: false,
    fullscreenable: false,
    hasShadow: false,
    focusable: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  
  hardenDesktopShortcuts(notchWindow);
  notchWindow.setAlwaysOnTop(true, 'screen-saver');
  notchWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  notchWindow.setIgnoreMouseEvents(true, { forward: false });
  // Clip transparent Notch HWND pixel-accurately at creation to collapsed pill bounds so
  // Windows 11 DWM never paints a 31px white caption strip beside or behind it.
  const applyInitialNotchClip = () => {
    if (!notchWindow || notchWindow.isDestroyed()) return;
    try {
      const sf = screen.getPrimaryDisplay().scaleFactor || 1;
      const rx = 185;
      const rw = 370;
      const rh = 38;
      if (typeof notchWindow.setShape === 'function') {
        notchWindow.setShape([{ x: rx, y: 0, width: rw, height: rh }]);
      }
      const buf = notchWindow.getNativeWindowHandle();
      const hwnd = buf.length >= 8 ? buf.readBigInt64LE(0).toString() : String(buf.readInt32LE(0));
      aegisNative?.setNotchRegion?.(hwnd, Math.round(rx * sf), 0, Math.round(rw * sf), Math.round(rh * sf), 0, Math.round(20 * sf));
    } catch {}
  };
  notchWindow.once('ready-to-show', applyInitialNotchClip);
  notchWindow.loadURL(`${getAppOrigin()}/notch.html`);

  // Prevent accidental close (e.g. Alt+F4 or Ctrl+W) unless app is quitting
  notchWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      notchWindow?.hide();
    }
  });
  notchWindow.on('closed', () => {
    notchWindow = null;
  });
}

function getAppIconPath() {
  const lightIcon = path.join(__dirname, '..', 'assets', 'icon.png');
  if (fs.existsSync(lightIcon)) return lightIcon;
  const ico = path.join(__dirname, '..', 'assets', 'aegis-icon.ico');
  if (fs.existsSync(ico)) return ico;
  return path.join(__dirname, '..', 'assets', 'aegis-icon.png');
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1040,
    minHeight: 680,
    title: 'Ages — Desktop AI Workstation',
    icon: getAppIconPath(),
    transparent: false,
    backgroundColor: '#0e0e11',
    frame: false,
    titleBarStyle: 'hidden',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  hardenDesktopShortcuts(mainWindow);
  mainWindow.webContents.on('did-fail-load', () => {
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.loadURL(getAppOrigin());
      }
    }, 650);
  });
  mainWindow.loadURL(getAppOrigin());

  mainWindow.once('ready-to-show', () => {
    stripWin32NonClientFrame(mainWindow, true);
    mainWindow?.show();
    // Main app is open -> Notch stays hidden until minimized/hidden
    hideNotch();
  });

  mainWindow.on('minimize', () => {
    showNotch();
  });

  mainWindow.on('hide', () => {
    showNotch();
  });

  mainWindow.on('restore', () => {
    hideNotch();
  });

  mainWindow.on('show', () => {
    hideNotch();
  });

  mainWindow.on('focus', () => {
    hideNotch();
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow?.hide();
      showNotch();
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function createOverlayWindow() {
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;
  overlayWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    title: '',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    roundedCorners: false,
    autoHideMenuBar: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    movable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  hardenDesktopShortcuts(overlayWindow);
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Keep the drawing layer out of screenshots. This is what lets scroll-follow recapture the
  // underlying app while Aegis annotations are on screen, without reading its own ink.
  overlayWindow.setContentProtection(true);
  overlayWindow.setIgnoreMouseEvents(false);
  overlayIgnoreMouse = false;
  overlayWindow.loadURL(`${getAppOrigin()}/overlay.html`);
  overlayWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      closeOverlayAndReset();
    }
  });
  overlayWindow.on('closed', () => {
    overlayWindow = null;
  });
}

function closeOverlayAndReset() {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  // Reset any running 3D/2D scene and marks cleanly before hiding
  overlayWindow.webContents.send('ages:overlay-reset');
  overlayWindow.hide();
  overlayForceInteractive = false;
  overlayHitRegions = [];
  overlayIgnoreMouse = null;
  syncNotchWithMainWindow();
}

async function waitForOverlayLoaded() {
  if (!overlayWindow || overlayWindow.isDestroyed()) return false;
  if (overlayWindow.webContents.isLoadingMainFrame()) {
    await Promise.race([
      new Promise((resolve) => overlayWindow.webContents.once('did-finish-load', resolve)),
      new Promise((resolve) => setTimeout(resolve, 1800)),
    ]);
  }
  return Boolean(overlayWindow && !overlayWindow.isDestroyed());
}

async function toggleOverlayWithCapture(trigger = 'hotkey', opts = null) {
  const autoPrompt = opts && typeof opts === 'object' && opts.prompt ? String(opts.prompt) : undefined;
  const autoMode = opts && typeof opts === 'object' && opts.mode ? String(opts.mode) : undefined;
  if (!overlayWindow || overlayWindow.isDestroyed()) {
    createOverlayWindow();
  }
  if (!(await waitForOverlayLoaded())) return { open: false };

  if (overlayWindow.isVisible()) {
    // The overlay is already on screen. Never recapture/reset it from here: recapturing would
    // wipe the drawing the person is working on and freeze the app behind a stale screenshot.
    if (autoPrompt) {
      overlayWindow.webContents.send('ages:overlay-voice-command', {
        text: autoPrompt,
        mode: autoMode,
        trigger,
        nonce: Date.now(),
      });
      return { open: true, forwarded: 'voice' };
    }
    const p = screen.getCursorScreenPoint();
    const b = overlayWindow.getBounds();
    overlayForceInteractive = true;
    setOverlayIgnoreMouse(false);
    overlayWindow.showInactive();
    overlayWindow.webContents.send('ages:overlay-hotkey', {
      cursor: { x: Math.max(0, p.x - b.x), y: Math.max(0, p.y - b.y) },
      trigger,
    });
    return { open: true, forwarded: 'hotkey' };
  }

  const hadOverlaySurfaces = Boolean(
    (notchWindow && !notchWindow.isDestroyed() && notchWindow.isVisible()) ||
      (glowWindow && !glowWindow.isDestroyed() && glowWindow.isVisible()),
  );
  hardHideGlowWindow();
  hideNotch();
  if (hadOverlaySurfaces) {
    await new Promise((r) => setTimeout(r, 40));
  }
  const capture = await capturePrimaryScreen();
  if (!overlayWindow || overlayWindow.isDestroyed()) return { open: false };
  if (overlayWindow.webContents.isLoadingMainFrame()) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const display = screen.getPrimaryDisplay();
  const cursor = screen.getCursorScreenPoint();
  overlayWindow.setBounds(display.bounds);
  overlayForceInteractive = true;
  overlayIgnoreMouse = null;
  setOverlayIgnoreMouse(false);
  overlayWindow.showInactive();
  overlayWindow.webContents.send('ages:overlay-captured', {
    ...capture,
    trigger,
    cursor: { x: Math.max(0, cursor.x - display.bounds.x), y: Math.max(0, cursor.y - display.bounds.y) },
    ...(autoPrompt ? { autoPrompt } : {}),
    ...(autoMode ? { autoMode } : {}),
  });
  return { open: true };
}

let pttHolding = false;
let pttReleaseTimer = null;

function registerFallbackHotkey(accelerator) {
  // Do NOT globalShortcut.unregisterAll() here: that used to wipe the Clicky-parity shortcuts
  // (Ctrl+Alt+Space / Ctrl+Alt+D) whenever the fallback hotkey was re-bound. Only drop the chord
  // we are replacing.
  if (currentFallbackHotkey && currentFallbackHotkey !== accelerator) {
    unregisterHotkey(currentFallbackHotkey);
  }

  // Hold-to-Talk Push-to-Talk hotkey (Alt+A): hold down to listen, release to stop & process!
  if (!registeredHotkeys.has('Alt+A')) {
    registerHotkey(
      'Alt+A',
      () => {
        const targetWin = notchWindow && !notchWindow.isDestroyed() ? notchWindow : mainWindow;
        if (!targetWin || targetWin.isDestroyed()) return;
        if (!pttHolding) {
          pttHolding = true;
          showNotch();
          targetWin.webContents.send('ages:ptt-state', { active: true, key: 'Alt+A' });
        }
        if (pttReleaseTimer) clearTimeout(pttReleaseTimer);
        pttReleaseTimer = setTimeout(() => {
          pttHolding = false;
          targetWin.webContents.send('ages:ptt-state', { active: false, key: 'Alt+A' });
        }, 900);
      },
      'push-to-talk',
    );
  }

  if (accelerator && accelerator !== 'Win+Shift') {
    const ok = registerHotkey(
      accelerator,
      () => {
        void toggleOverlayWithCapture(accelerator);
      },
      'Aegis Drawing',
    );
    if (ok) currentFallbackHotkey = accelerator;
  }

  // Always register a second, distinct short chord so screen access never depends on one accelerator.
  if (!registeredHotkeys.has('Control+Shift+A')) {
    registerHotkey(
      'Control+Shift+A',
      () => {
        void toggleOverlayWithCapture('Ctrl+Shift+A');
      },
      'Aegis Drawing (alt)',
    );
  }

  return { ok: true, accelerator: currentFallbackHotkey };
}

/** Clicky-parity shortcuts, registered once and never wiped by a hotkey re-bind. */
function registerCoreHotkeys() {
  if (!registeredHotkeys.has('Control+Alt+Space')) {
    registerHotkey(
      'Control+Alt+Space',
      () => {
        showNotch();
        if (notchWindow && !notchWindow.isDestroyed()) {
          notchWindow.webContents.send('ages:voice-shortcut', 'voice');
        } else if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ages:voice-shortcut', 'voice');
        }
      },
      'voice / notch',
    );
  }
  if (!registeredHotkeys.has('Control+Alt+D')) {
    registerHotkey(
      'Control+Alt+D',
      () => {
        if (notchWindow && !notchWindow.isDestroyed() && notchWindow.isVisible()) {
          notchWindow.webContents.send('ages:voice-shortcut', 'dictation');
        } else if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ages:voice-shortcut', 'dictation');
        }
      },
      'dictation',
    );
  }
}

function createTray() {
  const trayMascot = path.join(__dirname, '..', 'assets', 'tray-mascot.png');
  const trayFallback = path.join(__dirname, '..', 'assets', 'tray.png');
  const chosen = fs.existsSync(trayMascot) ? trayMascot : trayFallback;
  const iconImg = nativeImage.createFromPath(chosen).resize({ width: 18, height: 18 });
  tray = new Tray(iconImg.isEmpty() ? nativeImage.createEmpty() : iconImg);
  tray.setToolTip('Aegis AI — Hold Ctrl+Alt Talk/Drawing · 2xCtrl Type · Ctrl+Win Dictate');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: 'Open App',
        click: () => {
          if (!mainWindow) createMainWindow();
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
          hideNotch();
        },
      },
      {
        label: 'Turn Off / On Notch',
        click: () => {
          if (notchWindow && !notchWindow.isDestroyed() && notchWindow.isVisible()) {
            hideNotch();
          } else {
            if (mainWindow && mainWindow.isVisible() && !mainWindow.isMinimized()) mainWindow.minimize();
            showNotch();
          }
        },
      },
      {
        label: 'Activate "Hey Ages" Listener',
        click: () => {
          const req = http.request(`${SERVER_ORIGIN}/api/voice/daemon`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
          });
          req.on('error', () => {});
          req.end(JSON.stringify({ enabled: true }));
        },
      },
      {
        label: 'Open Aegis Drawing (Hold Ctrl+Alt)',
        click: () => void toggleOverlayWithCapture('tray'),
      },
      { type: 'separator' },
      {
        label: 'Close App Entirely',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.on('click', () => {
    toggleTrayPill();
  });
}

function createTrayPillWindow() {
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.workArea;
  const w = 340;
  const h = 258;
  trayPillWindow = new BrowserWindow({
    x: Math.round(x + width - w - 8),
    y: Math.round(y + height - h - 4),
    width: w,
    height: h,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  trayPillWindow.setAlwaysOnTop(true, 'pop-up-menu');
  trayPillWindow.loadFile(path.join(__dirname, '..', 'tray-pill.html'));
  trayPillWindow.on('blur', () => {
    if (trayPillWindow && !trayPillWindow.isDestroyed()) trayPillWindow.hide();
  });
  trayPillWindow.on('closed', () => {
    trayPillWindow = null;
  });
}

function toggleTrayPill() {
  if (!trayPillWindow || trayPillWindow.isDestroyed()) createTrayPillWindow();
  if (trayPillWindow.isVisible()) {
    trayPillWindow.hide();
    return;
  }
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.workArea;
  trayPillWindow.setBounds({ x: Math.round(x + width - 348), y: Math.round(y + height - 262), width: 340, height: 258 });
  trayPillWindow.show();
  trayPillWindow.focus();
}

function createGlowWindow() {
  if (glowWindow && !glowWindow.isDestroyed()) return;
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;
  glowWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    title: '',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    roundedCorners: false,
    autoHideMenuBar: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    movable: false,
    focusable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  glowWindow.setAlwaysOnTop(true, 'screen-saver');
  glowWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  glowWindow.setIgnoreMouseEvents(true, { forward: true });
  glowWindow.once('ready-to-show', () => {
    if (glowWindow && !glowWindow.isDestroyed()) {
      glowWindow.webContents.send('ages:glow-update', { settings: edgeLightingConfig });
    }
    syncGlowWindowVisibility();
  });
  glowWindow.loadFile(path.join(__dirname, '..', 'screen-glow.html'));
  glowWindow.on('closed', () => {
    glowWindow = null;
  });
}

function hardHideGlowWindow() {
  clearTimeout(glowHideTimer);
  if (glowWindow && !glowWindow.isDestroyed()) {
    try {
      glowWindow.webContents.send('ages:glow-update', { hide: true });
    } catch {}
    if (glowWindow.isVisible()) {
      glowWindow.hide();
    }
  }
}

function syncGlowWindowVisibility() {
  const phaseAllowed = ACTIVE_GLOW_PHASES.has(currentAegisPhase);
  const ambientAllowed = Boolean(fullscreenAmbilightActive && edgeLightingConfig.fullscreenAmbilight !== false);
  const shouldShow = edgeLightingConfig.enabled !== false && (phaseAllowed || ambientAllowed);
  if (!shouldShow) {
    hardHideGlowWindow();
    return false;
  }
  return true;
}

function boostAmbientRgb(r, g, b) {
  const max = Math.max(r, g, b);
  if (max < 18) return [24, 34, 52];
  const avg = (r + g + b) / 3;
  const boost = 1.38;
  let nr = Math.round(avg + (r - avg) * boost);
  let ng = Math.round(avg + (g - avg) * boost);
  let nb = Math.round(avg + (b - avg) * boost);
  const scale = max < 110 ? 110 / Math.max(1, max) : 1.0;
  return [
    Math.max(0, Math.min(255, Math.round(nr * scale))),
    Math.max(0, Math.min(255, Math.round(ng * scale))),
    Math.max(0, Math.min(255, Math.round(nb * scale))),
  ];
}

function stopStudioAmbientSampler() {
  studioAmbientActive = false;
  if (studioAmbientTimer) {
    clearInterval(studioAmbientTimer);
    studioAmbientTimer = null;
  }
}

function startStudioAmbientSampler() {
  stopStudioAmbientSampler();
  studioAmbientActive = true;
  const sampleTick = async () => {
    if (!studioAmbientActive) return;
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 16, height: 9 },
      });
      const primary = sources[0];
      if (!primary || !studioAmbientActive) return;
      const bitmap = primary.thumbnail.toBitmap(); // BGRA 16x9x4 bytes
      if (!bitmap || bitmap.length < 16 * 9 * 4) return;
      const avgBox = (x0, y0, x1, y1) => {
        let r = 0, g = 0, b = 0, n = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const idx = (y * 16 + x) * 4;
            b += bitmap[idx];
            g += bitmap[idx + 1];
            r += bitmap[idx + 2];
            n++;
          }
        }
        return n ? boostAmbientRgb(r / n, g / n, b / n) : [56, 189, 248];
      };
      const corners = {
        tl: avgBox(0, 1, 5, 4),
        tr: avgBox(11, 1, 16, 4),
        bl: avgBox(0, 5, 5, 8),
        br: avgBox(11, 5, 16, 8),
      };
      triggerScreenGlow({
        mode: 'ambient',
        corners,
        persistent: true,
        notchExpanded: currentNotchExpanded,
      });
    } catch {}
  };
  void sampleTick();
  studioAmbientTimer = setInterval(() => void sampleTick(), 160);
}

function triggerScreenGlow(payload) {
  if (!glowWindow || glowWindow.isDestroyed()) createGlowWindow();
  if (!glowWindow || glowWindow.isDestroyed()) return;
  clearTimeout(glowHideTimer);

  if (payload && payload.previewMs && edgeLightingConfig.enabled !== false) {
    if (payload.settings) {
      edgeLightingConfig = { ...edgeLightingConfig, ...payload.settings };
    }
    const display = screen.getPrimaryDisplay();
    glowWindow.setBounds(display.bounds);
    if (!glowWindow.isVisible()) glowWindow.showInactive();
    glowWindow.webContents.send('ages:glow-update', {
      mode: payload.mode || 'listening',
      settings: edgeLightingConfig,
      previewMs: payload.previewMs,
    });
    glowHideTimer = setTimeout(() => {
      if (!ACTIVE_GLOW_PHASES.has(currentAegisPhase) && !fullscreenAmbilightActive) {
        hardHideGlowWindow();
      }
    }, Number(payload.previewMs) + 380);
    return;
  }

  if (payload && payload.settings) {
    edgeLightingConfig = { ...edgeLightingConfig, ...payload.settings };
    glowWindow.webContents.send('ages:glow-update', { settings: edgeLightingConfig });
    if (!syncGlowWindowVisibility()) return;
    if (!payload.mode && !payload.corners && !payload.edges && !payload.cursor) return;
  }

  if (payload && payload.cursor && !payload.mode && !payload.hide && !payload.corners && !payload.edges) {
    if (!glowWindow.isVisible()) glowWindow.showInactive();
    glowWindow.webContents.send('ages:glow-update', payload);
    return;
  }

  if (payload && (payload.hide || payload.mode === 'standby')) {
    stopStudioAmbientSampler();
    if (payload.mode === 'standby') {
      currentAegisPhase = 'standby';
    }
    if (payload.clearAmbient) {
      fullscreenAmbilightActive = false;
    }
    if (payload.hide && !fullscreenAmbilightActive) {
      currentAegisPhase = 'standby';
    }
    if (!syncGlowWindowVisibility()) {
      hardHideGlowWindow();
      return;
    }
    return;
  }

  // Track phase and fullscreen Ambilight strictly
  if (payload && typeof payload.mode === 'string') {
    if (ACTIVE_GLOW_PHASES.has(payload.mode)) {
      currentAegisPhase = payload.mode;
    } else if (payload.mode === 'ambient') {
      fullscreenAmbilightActive = Boolean(payload.isFullscreen !== false && payload.active !== false);
    } else {
      // Never show edge lighting for idle/standby/wait/aurora-when-idle states!
      if (!ACTIVE_GLOW_PHASES.has(currentAegisPhase) && !fullscreenAmbilightActive) {
        hardHideGlowWindow();
        return;
      }
    }
  }

  if (!syncGlowWindowVisibility()) {
    hardHideGlowWindow();
    return;
  }

  if (payload && payload.mode === 'ambient' && payload.alpha === 0) {
    // True-black scene: keep glow alpha 0
    glowWindow.webContents.send('ages:glow-update', { ...payload, settings: edgeLightingConfig });
    return;
  }

  const display = screen.getPrimaryDisplay();
  glowWindow.setBounds(display.bounds);
  if (!glowWindow.isVisible()) glowWindow.showInactive();
  glowWindow.webContents.send('ages:glow-update', { ...payload, settings: edgeLightingConfig });
  if (payload && payload.persistent) return;
  const ttl = (payload && payload.durationMs ? payload.durationMs : 2800) + 350;
  glowHideTimer = setTimeout(() => {
    if (!ACTIVE_GLOW_PHASES.has(currentAegisPhase) && !fullscreenAmbilightActive) {
      hardHideGlowWindow();
    }
  }, ttl);
}

function connectVoiceStream() {
  const req = http.get(`${SERVER_ORIGIN}/api/voice/stream`, (res) => {
    let buf = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
      buf += chunk;
      let sep = buf.indexOf('\n\n');
      while (sep >= 0) {
        const block = buf.slice(0, sep);
        buf = buf.slice(sep + 2);
        sep = buf.indexOf('\n\n');
        const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
        if (!dataLine) continue;
        try {
          const evt = JSON.parse(dataLine.slice(6));
          if (evt.type === 'connected') continue;

          if (tray && !tray.isDestroyed() && evt.action) {
            tray.setToolTip(`Ages — ${evt.action}`);
          }

          if (evt.type === 'permission_request' && evt.permission) {
            showNotch();
            triggerScreenGlow({
              mode: 'permission',
              color: 'coral',
              tag: 'Approval Needed',
              text: evt.permission.title || 'Action requires your permission',
              persistent: true,
            });
            if (notchWindow && !notchWindow.isDestroyed()) {
              notchWindow.setIgnoreMouseEvents(false);
              notchWindow.webContents.send('ages:voice-event', evt);
            }
            continue;
          }

          if (evt.type === 'permission_resolved') {
            if (notchWindow && !notchWindow.isDestroyed()) {
              notchWindow.webContents.send('ages:voice-event', evt);
            }
            continue;
          }

          if (evt.type === 'desktop_cursor' && evt.cursor) {
            triggerScreenGlow({ cursor: evt.cursor, persistent: true });
            continue;
          }

          if (evt.type === 'agent_thinking') {
            // Normal text chat thinking/working updates the Notch pill ONLY — never triggers full-screen Edge Lighting.
            if (notchWindow && !notchWindow.isDestroyed()) {
              notchWindow.webContents.send('ages:voice-event', evt);
            }
            continue;
          }

          if (evt.type === 'edge_lighting_settings' && evt.settings) {
            edgeLightingConfig = { ...edgeLightingConfig, ...evt.settings };
            if (!edgeLightingConfig.fullscreenAmbilight) {
              fullscreenAmbilightActive = false;
            }
            if (glowWindow && !glowWindow.isDestroyed()) {
              glowWindow.webContents.send('ages:glow-update', { settings: edgeLightingConfig });
            }
            syncGlowWindowVisibility();
            continue;
          }

          if (evt.type === 'aegis_phase' && evt.phase) {
            const nextPhase = String(evt.phase);
            const changed = nextPhase !== currentAegisPhase;
            currentAegisPhase = nextPhase;
            if (ACTIVE_GLOW_PHASES.has(currentAegisPhase)) {
              triggerScreenGlow({
                mode: currentAegisPhase,
                persistent: true,
              });
            } else {
              syncGlowWindowVisibility();
            }
            if ((changed || evt.text) && notchWindow && !notchWindow.isDestroyed()) {
              notchWindow.webContents.send('ages:voice-event', evt);
            }
            continue;
          }

          if (evt.type === 'ambient_glow') {
            const isFsActive = Boolean(evt.active && evt.isFullscreen && edgeLightingConfig.fullscreenAmbilight !== false);
            fullscreenAmbilightActive = isFsActive;
            if (!isFsActive) {
              syncGlowWindowVisibility();
              continue;
            }
            if (studioAmbientActive) stopStudioAmbientSampler();
            if (evt.corners || evt.edges) {
              triggerScreenGlow({
                mode: 'ambient',
                active: true,
                isFullscreen: true,
                alpha: typeof evt.alpha === 'number' ? evt.alpha : 1,
                corners: evt.corners,
                edges: evt.edges,
                persistent: true,
                notchExpanded: true,
              });
            }
            continue;
          }

          if (evt.type === 'wake_glow_on' || evt.uiAction === 'activate_glow') {
            if (notchWindow && !notchWindow.isDestroyed()) {
              notchWindow.webContents.send('ages:voice-event', evt);
            }
            continue;
          }

          if (evt.type === 'wake_dismiss' || evt.uiAction === 'dismiss_glow') {
            currentAegisPhase = 'standby';
            syncGlowWindowVisibility();
            if (notchWindow && !notchWindow.isDestroyed()) {
              notchWindow.webContents.send('ages:voice-event', evt);
            }
            continue;
          }

          if (evt.type === 'wake_partial') {
            // Do NOT spontaneously light up edge lighting or show Notch on unverified partial noise
            continue;
          }

          if (evt.type === 'wake_wait' || evt.uiAction === 'wait_pause') {
            showNotch();
            currentAegisPhase = 'standby';
            syncGlowWindowVisibility();
            if (notchWindow && !notchWindow.isDestroyed()) {
              notchWindow.webContents.send('ages:voice-event', evt);
            }
            continue;
          }

          if (evt.type === 'wake_command' || evt.type === 'wake_action') {
            const overlayVisible =
              overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible();
            const voiceText = String((evt.data && evt.data.prompt) || evt.text || '').trim();
            const voiceMode = (evt.data && evt.data.mode) || undefined;
            const voiceRelevant =
              evt.uiAction === 'open_drawing' ||
              /\b(explain|annotate|highlight|draw|diagram|whiteboard|2d|3d|next|previous|pause|resume|replay|close)\b/i.test(
                voiceText,
              );
            if (overlayVisible && voiceText && voiceRelevant) {
              // "Hey Aegis" while a drawing is open must act on the LIVE overlay, never recapture
              // the screen or wipe the paper the person is already annotating.
              overlayWindow.webContents.send('ages:overlay-voice-command', {
                text: voiceText,
                mode: voiceMode,
                uiAction: evt.uiAction,
                nonce: Date.now(),
              });
              if (evt.uiAction === 'open_drawing') {
                triggerScreenGlow({ hide: true });
                continue;
              }
            }
            if (evt.uiAction === 'open_drawing') {
              triggerScreenGlow({ hide: true });
              const voicePrompt = voiceText;
              void toggleOverlayWithCapture('voice', voicePrompt ? { prompt: voicePrompt, mode: voiceMode } : null);
              continue;
            }
            if (evt.uiAction === 'show_app') {
              if (!mainWindow) createMainWindow();
              if (mainWindow.isMinimized()) mainWindow.restore();
              mainWindow.show();
              mainWindow.focus();
              hideNotch();
              continue;
            }
            if (evt.uiAction === 'hide_notch') {
              triggerScreenGlow({ hide: true });
              hideNotch();
              continue;
            }
            if (evt.type === 'wake_glow_on' || evt.uiAction === 'activate_glow') {
              if (evt.color === 'studio') {
                triggerScreenGlow({ mode: 'studio_sync', persistent: true });
              } else {
                triggerScreenGlow({
                  mode: 'aurora',
                  color: evt.color || 'aurora',
                  tag: 'Edge Lighting',
                  text: evt.text || 'Edge lighting activated',
                  persistent: true,
                  notchExpanded: currentNotchExpanded,
                });
              }
              if (notchWindow && !notchWindow.isDestroyed()) {
                notchWindow.webContents.send('ages:voice-event', evt);
              }
              continue;
            }

            if (evt.uiAction === 'wake_listen') {
              // Only light up in BLUE when explicit high-confidence "Hey Aegis" wake-word is heard (12s safety auto-hide)
              showNotch();
              currentAegisPhase = 'listening';
              triggerScreenGlow({
                mode: 'listening',
                color: 'blue',
                tag: 'Listening',
                text: 'Speak now…',
                durationMs: 12000,
                notchExpanded: currentNotchExpanded,
              });
              if (notchWindow && !notchWindow.isDestroyed()) {
                notchWindow.webContents.send('ages:voice-event', evt);
              }
              continue;
            }

            // Do NOT show edge lighting during normal non-voice background events unless ambient video is active
            if (notchWindow && !notchWindow.isDestroyed()) {
              notchWindow.webContents.send('ages:voice-event', evt);
            }
          }
        } catch {}
      }
    });
    res.on('end', () => {
      if (!isQuitting) setTimeout(connectVoiceStream, 1500);
    });
  });
  req.on('error', () => {
    if (!isQuitting) setTimeout(connectVoiceStream, 2000);
  });
}

ipcMain.handle('ages:open-overlay', (_evt, opts) => toggleOverlayWithCapture('ipc', opts || null));
ipcMain.handle('ages:overlay-pointer-state', (_evt, state) => {
  overlayForceInteractive = Boolean(state && state.force);
  const rawRects = state && Array.isArray(state.rects) ? state.rects : [];
  overlayHitRegions = rawRects
    .slice(0, 24)
    .map((r) => ({
      x: Math.max(0, Math.round(Number(r && r.x) || 0)),
      y: Math.max(0, Math.round(Number(r && r.y) || 0)),
      w: Math.max(1, Math.round(Number(r && r.w) || 0)),
      h: Math.max(1, Math.round(Number(r && r.h) || 0)),
    }))
    .filter((r) => r.w > 2 && r.h > 2);
  if (overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible()) {
    updateOverlayMousePolicy(screen.getCursorScreenPoint());
  }
  return { ok: true };
});
ipcMain.handle('ages:close-overlay', () => {
  closeOverlayAndReset();
  return { open: false };
});
ipcMain.handle('ages:toggle-notch', () => {
  // Clicking "Notch" from inside the app minimizes the main app and activates the Notch
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()) {
    mainWindow.minimize();
    showNotch();
    return { visible: true };
  }
  if (!notchWindow || notchWindow.isDestroyed() || !notchWindow.isVisible()) {
    showNotch();
    return { visible: true };
  }
  hideNotch();
  return { visible: false };
});
ipcMain.handle('ages:set-notch-expanded', (_evt, expanded) => {
  currentNotchExpanded = Boolean(expanded);
  if (glowWindow && !glowWindow.isDestroyed()) {
    glowWindow.webContents.send('ages:glow-update', { notchExpanded: currentNotchExpanded });
  }
  if (!notchWindow || notchWindow.isDestroyed()) return { ok: false };
  if (currentNotchExpanded) {
    notchWindow.setIgnoreMouseEvents(false);
    notchWindow.setAlwaysOnTop(true, 'screen-saver');
    notchWindow.focus();
  } else {
    notchWindow.setIgnoreMouseEvents(true, { forward: false });
  }
  return { ok: true, expanded: currentNotchExpanded };
});
ipcMain.handle('ages:sync-notch-region', (_evt, rect) => {
  if (!notchWindow || notchWindow.isDestroyed() || !rect) return { ok: false };
  try {
    const sf = screen.getPrimaryDisplay().scaleFactor || 1;
    const x = Math.max(0, Math.round(Number(rect.x || 0)));
    const y = Math.max(0, Math.round(Number(rect.y || 0)));
    const w = Math.max(40, Math.round(Number(rect.width || 370)));
    const h = Math.max(24, Math.round(Number(rect.height || 38)));
    const topR = Number(rect.topRadius || 0);
    const botR = Number(rect.bottomRadius || 20);
    // Remember the real on-screen rect for the 83Hz cursor hit-test.
    lastNotchRegion = { x, y, width: w, height: h };
    if (typeof notchWindow.setShape === 'function') {
      notchWindow.setShape([{ x, y, width: w, height: h }]);
    }
    const buf = notchWindow.getNativeWindowHandle();
    const hwnd = buf.length >= 8 ? buf.readBigInt64LE(0).toString() : String(buf.readInt32LE(0));
    aegisNative?.setNotchRegion?.(
      hwnd,
      Math.round(x * sf),
      Math.round(y * sf),
      Math.round(w * sf),
      Math.round(h * sf),
      Math.round(topR * sf),
      Math.round(botR * sf),
    );
    return { ok: true };
  } catch {
    return { ok: false };
  }
});
ipcMain.handle('ages:set-notch-ignore-mouse', (_evt, ignore) => {
  if (!notchWindow || notchWindow.isDestroyed()) return { ok: false };
  const nextIgnore = Boolean(ignore);
  notchWindow.setIgnoreMouseEvents(nextIgnore, { forward: false });
  return { ok: true, ignore: nextIgnore };
});
ipcMain.handle('ages:set-notch-style', (_evt, style) => {
  currentNotchStyle = style === 'floating' ? 'floating' : 'attached';
  if (notchWindow && !notchWindow.isDestroyed()) {
    notchWindow.webContents.send('ages:notch-style-changed', currentNotchStyle);
  }
  return { ok: true, style: currentNotchStyle };
});
ipcMain.handle('ages:trigger-glow', (_evt, payload) => {
  triggerScreenGlow(payload || { hide: true });
  return { ok: true };
});
ipcMain.handle('ages:tray-command', (_evt, command) => {
  if (trayPillWindow && !trayPillWindow.isDestroyed()) trayPillWindow.hide();
  if (command === 'open' || command === 'talk' || command === 'settings') {
    if (!mainWindow) createMainWindow();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    hideNotch();
    if (command === 'settings') mainWindow.webContents.send('ages:navigate-tab', 'settings');
  } else if (command === 'wake') {
    const req = http.request(`${SERVER_ORIGIN}/api/voice/daemon`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    req.on('error', () => {});
    req.end(JSON.stringify({ enabled: true }));
  } else if (command === 'notch') {
    if (notchWindow && !notchWindow.isDestroyed() && notchWindow.isVisible()) {
      hideNotch();
    } else {
      if (mainWindow && mainWindow.isVisible() && !mainWindow.isMinimized()) {
        mainWindow.minimize();
      }
      showNotch();
    }
  } else if (command === 'overlay') {
    void toggleOverlayWithCapture('tray-pill');
  } else if (command === 'quit') {
    isQuitting = true;
    app.quit();
  }
  return { ok: true };
});
ipcMain.handle('ages:show-main', (_evt, tab) => {
  if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  hideNotch();
  if (tab) mainWindow.webContents.send('ages:navigate-tab', tab);
  return { ok: true };
});
ipcMain.handle('ages:window-control', (_evt, action) => {
  if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
  if (action === 'minimize') {
    mainWindow.minimize();
    showNotch();
  } else if (action === 'maximize') {
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  } else if (action === 'close') {
    mainWindow.hide();
    showNotch();
  }
  return { ok: true };
});
ipcMain.handle('ages:capture-screen', () => capturePrimaryScreen());
ipcMain.handle('ages:set-fallback-hotkey', (_evt, acc) => registerFallbackHotkey(acc));
ipcMain.handle('ages:set-cursor-phase', (_evt, payload) => {
  setCursorHudPhase(payload?.phase || 'standby', payload?.label || '');
  return { ok: true };
});
ipcMain.handle('ages:set-cursor-color', (_evt, color) => {
  const hex = typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color.trim()) ? color.trim() : '#d96b52';
  if (cursorHudWindow && !cursorHudWindow.isDestroyed()) {
    try {
      cursorHudWindow.webContents.send('ages:cursor-color', hex);
    } catch {}
  }
  return { ok: true, color: hex };
});
ipcMain.handle('ages:set-login-item', (_evt, openAtLogin) => {
  try {
    app.setLoginItemSettings({ openAtLogin: Boolean(openAtLogin) });
    return { ok: true, openAtLogin: Boolean(openAtLogin) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) createMainWindow();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    hideNotch();
  });

  app.whenReady().then(async () => {
    // Strip default Electron application menu so Ctrl+W / Ctrl+R / Ctrl+Shift+R accelerators never fire
    Menu.setApplicationMenu(null);
    // Explicitly grant microphone & media permissions so MediaRecorder STT works reliably in Electron
    try {
      session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
        if (permission === 'media' || permission === 'audioCapture' || permission === 'notifications') {
          callback(true);
          return;
        }
        callback(false);
      });
      session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
        if (permission === 'media' || permission === 'audioCapture' || permission === 'notifications') {
          return true;
        }
        return false;
      });
    } catch {}
    await ensureLocalServerRunning();
    ensureLocalVoiceSidecarRunning();
    ensureOllamaRunning();
    createNotchWindow();
    // Re-dock the Notch to the (new) primary display centre whenever monitors or
    // resolution/scale change, and drop the stale region so the next render re-syncs.
    const redockNotch = () => {
      lastNotchRegion = null;
      if (notchWindow && !notchWindow.isDestroyed()) {
        try {
          notchWindow.setBounds(getNotchBounds(), false);
        } catch {}
      }
    };
    screen.on('display-metrics-changed', redockNotch);
    screen.on('display-added', redockNotch);
    screen.on('display-removed', redockNotch);
    createCursorHudWindow();
    createOverlayWindow();
    createMainWindow();
    createTray();
    // Pre-create click-through perimeter glow window & attach instant SSE voice stream (<15ms latency!)
    createGlowWindow();
    // Keep interactive Notch and Cursor HUD above the full-screen Edge Glow layer
    if (notchWindow && !notchWindow.isDestroyed()) notchWindow.setAlwaysOnTop(true, 'screen-saver');
    if (cursorHudWindow && !cursorHudWindow.isDestroyed()) cursorHudWindow.setAlwaysOnTop(true, 'screen-saver');
    fetchInitialEdgeLightingSettings();
    connectVoiceStream();
    // Resident supervisor: if the API server or the local voice sidecar ever dies, bring it back.
    setInterval(() => {
      if (isQuitting) return;
      void ensureLocalServerRunning();
      ensureLocalVoiceSidecarRunning();
      ensureOllamaRunning();
    }, 30000);
    registerFallbackHotkey(currentFallbackHotkey);
    // Clicky-parity global shortcuts (Ctrl+Alt+Space voice/notch, Ctrl+Alt+D dictation) — registered
    // via the tracked helper so a later fallback re-bind can never wipe them.
    registerCoreHotkeys();

  app.on('will-quit', () => {
    isQuitting = true;
    logLifecycle('will-quit');
    try {
      globalShortcut.unregisterAll();
    } catch {}
  });

  startWinShiftNativeHook();
  });
}

app.on('before-quit', () => {
  isQuitting = true;
  globalShortcut.unregisterAll();
  if (dwmHelperProc) {
    try { dwmHelperProc.kill(); } catch {}
  }
  if (hotkeyProc) hotkeyProc.kill();
  if (voiceProc) voiceProc.kill();
  if (serverProc) serverProc.kill();
});
