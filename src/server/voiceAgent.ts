import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { controlLocalMedia, getLocalSpotifyPlayback } from './media.js';
import { runCloudVisionOrJson, runWinRtOcr } from './providers.js';
import { runFreePiWebSearch } from './webSearch.js';
import { normalizeAegisTranscript } from './speechCleanup.js';
import { executeAgesTool, type ToolContext } from './tools.js';
import { extensionBridge } from './extensionBridge.js';
import {
  activateWorkspaceScene,
  executeWin32WindowOp,
  executeWindowsFileTask,
  executeWindowsSystemApi,
  launchWindowsNativeTool,
  matchWindowsNativeTool,
} from './windowsNativeSuite.js';

const execFileAsync = promisify(execFile);

export interface PendingPermission {
  id: string;
  tool: string;
  title: string;
  description: string;
  risk: 'write' | 'destructive';
  createdAt: string;
}

interface PendingResolver {
  item: PendingPermission;
  resolve: (approved: boolean) => void;
  timer: NodeJS.Timeout;
}

class NotchPermissionHub extends EventEmitter {
  private pending = new Map<string, PendingResolver>();
  private autoApproveAll = false;

  /**
   * When the user picks "Allow all", stop raising confirmation cards. This is what makes an
   * approved session actually run without repeated popups.
   */
  setAutoApproveAll(value: boolean): void {
    this.autoApproveAll = Boolean(value);
    if (this.autoApproveAll) {
      // Resolve anything already waiting so nothing is left hanging on an old card.
      for (const [id, entry] of Array.from(this.pending.entries())) {
        clearTimeout(entry.timer);
        this.pending.delete(id);
        this.emit('permission_resolved', { id, approved: true, reason: 'auto-approved' });
        entry.resolve(true);
      }
    }
  }

  isAutoApproveAll(): boolean {
    return this.autoApproveAll;
  }

  list(): PendingPermission[] {
    return Array.from(this.pending.values()).map((p) => p.item);
  }

  request(params: {
    tool: string;
    title: string;
    description: string;
    risk?: 'write' | 'destructive';
    timeoutMs?: number;
  }): Promise<boolean> {
    if (this.autoApproveAll) {
      this.emit('permission_resolved', {
        id: `perm_auto_${Date.now()}`,
        tool: params.tool,
        approved: true,
        reason: 'auto-approved',
      });
      return Promise.resolve(true);
    }
    const id = `perm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const item: PendingPermission = {
      id,
      tool: params.tool,
      title: params.title,
      description: params.description,
      risk: params.risk || 'destructive',
      createdAt: new Date().toISOString(),
    };
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          this.emit('permission_resolved', { id, approved: false, reason: 'timeout' });
          resolve(false);
        }
      }, params.timeoutMs ?? 45000);

      this.pending.set(id, { item, resolve, timer });
      this.emit('permission_request', item);
    });
  }

  respond(id: string, approved: boolean): { ok: boolean; id: string; approved: boolean } {
    const entry = this.pending.get(id);
    if (!entry) return { ok: false, id, approved };
    clearTimeout(entry.timer);
    this.pending.delete(id);
    this.emit('permission_resolved', { id, approved });
    entry.resolve(approved);
    return { ok: true, id, approved };
  }

  respondLatest(approved: boolean): { ok: boolean; id?: string; approved: boolean } {
    const list = this.list();
    if (!list.length) return { ok: false, approved };
    return this.respond(list[list.length - 1].id, approved);
  }
}

export const permissionHub = new NotchPermissionHub();

async function runPsHidden(script: string, timeout = 10000): Promise<string> {
  try {
    const { stdout, stderr } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout, windowsHide: true },
    );
    return (stdout || stderr || '').trim();
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * Captures the primary Windows desktop screen as a compact 1280px-wide JPEG data URL
 * so Vision models (Nemotron 3.5 VL) can inspect the user's live screen in ~1.4s.
 */
export async function captureDesktopScreenDataUrl(): Promise<string | null> {
  if (process.platform !== 'win32') return null;
  const outPath = join(tmpdir(), `ages-screen-${Date.now()}.jpg`);
  const safePath = outPath.replace(/'/g, "''");
  const script = `
Add-Type -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
'@ -Name DpiFix -Namespace Win32
try { [void][Win32.DpiFix]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch {}
try { [void][Win32.DpiFix]::SetProcessDPIAware() } catch {}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$g.Dispose()
$targetW = [Math]::Min(1600, $bounds.Width)
$targetH = [int]($bounds.Height * ($targetW / [double]$bounds.Width))
$resized = New-Object System.Drawing.Bitmap($targetW, $targetH)
$rg = [System.Drawing.Graphics]::FromImage($resized)
$rg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$rg.DrawImage($bmp, 0, 0, $targetW, $targetH)
$rg.Dispose()
$bmp.Dispose()
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]78)
$resized.Save('${safePath}', $codec, $ep)
$resized.Dispose()
`;
  try {
    await execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      timeout: 8000,
      windowsHide: true,
    });
    const buf = await readFile(outPath);
    await unlink(outPath).catch(() => {});
    if (buf.length > 500) {
      return `data:image/jpeg;base64,${buf.toString('base64')}`;
    }
  } catch {
    await unlink(outPath).catch(() => {});
  }
  return null;
}

const SAFE_APP_MAP: Record<string, string> = {
  spotify: 'spotify:',
  chrome: 'chrome',
  'google chrome': 'chrome',
  edge: 'msedge',
  notepad: 'notepad.exe',
  calculator: 'calc.exe',
  calc: 'calc.exe',
  explorer: 'explorer.exe',
  'file explorer': 'explorer.exe',
  terminal: 'wt.exe',
  powershell: 'powershell.exe',
  vscode: 'code',
  'vs code': 'code',
  'visual studio code': 'code',
  paint: 'mspaint.exe',
  settings: 'ms-settings:',
  'task manager': 'taskmgr.exe',
  whatsapp: 'whatsapp:',
  discord: 'discord:',
};

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Reliable end-to-end Spotify launcher + playback controller:
 * - Launches Spotify if not already running and waits until the window is actually ready.
 * - If a specific song/artist query is given, opens Spotify search URI, focuses Spotify, and presses play.
 * - If generic ("open Spotify and play a song for me" / "play a song for me"), ensures Spotify is active
 *   and starts playback via SMTC media control + Space fallback, verifying playback state.
 */
async function resolveSpotifyTrackUri(query: string): Promise<{ uri: string; trackId: string } | null> {
  try {
    const q = encodeURIComponent(`site:open.spotify.com/track ${query}`);
    const res = await fetch(`https://html.duckduckgo.com/html/?q=${q}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(5500),
    });
    if (res.ok) {
      const html = await res.text();
      const match = html.match(/open\.spotify\.com(?:%2F|\/)track(?:%2F|\/)([a-zA-Z0-9]{22})/);
      if (match?.[1]) {
        return { uri: `spotify:track:${match[1]}`, trackId: match[1] };
      }
    }
  } catch {}
  return null;
}

let lastSpotifyTrackPlay = { key: '', at: 0 };
let activeSpotifyPlayPromise: Promise<{ ok: boolean; action: string; reply: string }> | null = null;

export async function playMusicOnSpotify(songQuery?: string): Promise<{ ok: boolean; action: string; reply: string }> {
  const cleanQuery = (songQuery || '')
    .replace(/^(?:a|the|some|any)\s+(?:song|music|track)(?:\s+for\s+me)?$/i, '')
    .replace(/\b(?:for\s+me|please|on\s+spotify|in\s+spotify|now|song|track|music)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  const dedupeKey = cleanQuery.toLowerCase() || '__generic__';
  if (activeSpotifyPlayPromise && Date.now() - lastSpotifyTrackPlay.at < 4500 && lastSpotifyTrackPlay.key === dedupeKey) {
    return activeSpotifyPlayPromise;
  }
  lastSpotifyTrackPlay = { key: dedupeKey, at: Date.now() };

  const run = async (): Promise<{ ok: boolean; action: string; reply: string }> => {
    // Check if Spotify process is running
    const procCheck = await runPsHidden(`if (Get-Process -Name Spotify -ErrorAction SilentlyContinue) { 'RUNNING' } else { 'STOPPED' }`, 3000);
    const wasRunning = procCheck.includes('RUNNING');

    if (cleanQuery) {
      // 1. Resolve the EXACT Spotify track URI (spotify:track:<22-char-id>) so Spotify jumps directly to THAT song!
      // NEVER call controlLocalMedia('play', 'Spotify') here — it resumes the old paused track!
      const beforeTrack = await getLocalSpotifyPlayback(true).catch(() => null);
      const prevTitle = (beforeTrack?.title || '').toLowerCase();
      const queryTokens = cleanQuery.toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
      const matchesRequested = (state: typeof beforeTrack) => {
        const title = (state?.title || '').toLowerCase();
        if (!title) return false;
        const tokenHit = queryTokens.length > 0 && queryTokens.some((tok) => title.includes(tok));
        const changed = title !== prevTitle;
        return Boolean(state?.playing && (tokenHit || changed));
      };

      // If Spotify is ALREADY playing this exact song, do nothing!
      if (beforeTrack?.playing && queryTokens.length > 0 && queryTokens.every((tok) => prevTitle.includes(tok))) {
        return {
          ok: true,
          action: `Already playing "${beforeTrack.title}" on Spotify`,
          reply: `${beforeTrack.title} is already playing on Spotify.`,
        };
      }

      const resolved = await resolveSpotifyTrackUri(cleanQuery);
      const targetUri = resolved ? resolved.uri : `spotify:search:${encodeURIComponent(cleanQuery)}`;
      await runPsHidden(`Start-Process '${targetUri}'`, 5000);

      // 2. Wait & check SMTC FIRST: Spotify usually auto-plays spotify:track:<id> immediately!
      //    If it already started playing the requested track, DO NOT click any UIA Play button
      //    (otherwise clicking another "Play *" button on the page switches away from the song!).
      let finalState: typeof beforeTrack = null;
      const autoStartDeadline = Date.now() + (wasRunning ? 2200 : 4000);
      while (Date.now() < autoStartDeadline) {
        await sleep(550);
        finalState = await getLocalSpotifyPlayback(true).catch(() => null);
        if (matchesRequested(finalState)) {
          const activeTitle = (finalState?.title || cleanQuery).trim();
          return {
            ok: true,
            action: `Playing "${activeTitle}" on Spotify`,
            reply: `Playing ${activeTitle} by ${finalState?.artist || 'Spotify'}.`,
          };
        }
      }

      // 3. Only if Spotify opened the track page paused, click the SINGLE exact hero 'Play' button
      //    strictly inside the upper track hero area (Top < windowHeight * 0.65 and Height >= 40)
      //    and NEVER match 'Play *' (which matches 'Play Radio' or recommended tracks!).
      await runPsHidden(`
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
[DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
'@ -Name SpClick -Namespace Win32

$ws = New-Object -ComObject WScript.Shell
$null = $ws.AppActivate('Spotify')
Start-Sleep -Milliseconds 350

$spProc = Get-Process -Name Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
$clickedPlay = $false
if ($spProc) {
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $pCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $spProc.Id)
  $win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $pCond)
  if ($win) {
    $btnCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
    $btns = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
    $winRect = $win.Current.BoundingRectangle
    $windowHeight = [double]$winRect.Height
    $heroBottomLimit = $winRect.Top + ($windowHeight * 0.65)
    foreach ($b in $btns) {
      $n = ([string]$b.Current.Name).Trim()
      $r = $b.Current.BoundingRectangle
      # Exact hero 'Play' button ONLY (never 'Play Radio', 'Play Next', or bottom playback bar!)
      if ($n -eq 'Play' -and $r.Height -ge 40 -and $r.Width -ge 40 -and $r.Top -ge ($winRect.Top + 60) -and $r.Top -lt $heroBottomLimit) {
        try {
          $ip = $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
          $ip.Invoke()
          $clickedPlay = $true
          break
        } catch {
          $cx = [int]($r.Left + $r.Width / 2)
          $cy = [int]($r.Top + $r.Height / 2)
          [Win32.SpClick]::SetCursorPos($cx, $cy)
          Start-Sleep -Milliseconds 60
          [Win32.SpClick]::mouse_event(0x0002, 0, 0, 0, 0)
          [Win32.SpClick]::mouse_event(0x0004, 0, 0, 0, 0)
          $clickedPlay = $true
          break
        }
      }
    }
  }
}
Write-Output "CLICKED_PLAY=$clickedPlay"
`, 7000);

      // 4. Verify active title via getLocalSpotifyPlayback() for 2.5s
      finalState = await getLocalSpotifyPlayback(true).catch(() => null);
      const verifyStart = Date.now();
      while (!matchesRequested(finalState) && Date.now() - verifyStart < 2500) {
        await sleep(500);
        finalState = await getLocalSpotifyPlayback(true).catch(() => null);
      }

      const activeTitle = (finalState?.title || '').trim();
      const matchedTitle = matchesRequested(finalState);
      if (matchedTitle && activeTitle) {
        return {
          ok: true,
          action: `Playing "${activeTitle}" on Spotify`,
          reply: `Playing ${activeTitle} by ${finalState?.artist || 'Spotify'}.`,
        };
      }
      return {
        ok: Boolean(resolved),
        action: `Opened "${cleanQuery}" on Spotify`,
        reply: activeTitle && activeTitle.toLowerCase() !== prevTitle
          ? `Opened ${activeTitle} on Spotify.`
          : `Opened "${cleanQuery}" in Spotify — click Play if playback did not start automatically.`,
      };
    }

    // Generic "open Spotify and play a song for me" / "play the song" / "play a song":
    // Strictly targets Spotify (NEVER resumes YouTube!).
    const before = await getLocalSpotifyPlayback(true).catch(() => null);
    const beforeIsSpotify = Boolean(before?.sourceApp && /spotify/i.test(before.sourceApp));
    if (before?.playing && beforeIsSpotify) {
      return {
        ok: true,
        action: `Already playing ${before.title || 'music'}`,
        reply: before.title ? `${before.title} is already playing on Spotify.` : 'Music is already playing on Spotify.',
      };
    }

    if (!wasRunning) {
      await runPsHidden(`Start-Process 'spotify:'`, 5000);
      for (let i = 0; i < 9; i++) {
        await sleep(500);
        const up = await runPsHidden(`if (Get-Process -Name Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }) { 'READY' }`, 2000);
        if (up.includes('READY')) break;
      }
      await sleep(800);
    }

    await controlLocalMedia('play', 'Spotify');
    await sleep(900);
    const check1 = await getLocalSpotifyPlayback(true).catch(() => null);
    if (check1?.playing && /spotify/i.test(check1.sourceApp || '')) {
      return {
        ok: true,
        action: `Playing ${check1.title || 'Spotify'}`,
        reply: check1.title ? `Playing ${check1.title} by ${check1.artist || 'Spotify'}.` : 'Playing music on Spotify now.',
      };
    }

    await runPsHidden(`
Add-Type -AssemblyName System.Windows.Forms
$ws = New-Object -ComObject WScript.Shell
$null = $ws.AppActivate('Spotify')
Start-Sleep -Milliseconds 300
[System.Windows.Forms.SendKeys]::SendWait(' ')
`, 4000);
    await sleep(600);
    const check2 = await getLocalSpotifyPlayback(true).catch(() => null);
    if (check2?.playing) {
      return {
        ok: true,
        action: `Playing ${check2.title || 'Spotify'}`,
        reply: check2.title ? `Playing ${check2.title} on Spotify.` : 'Playing music on Spotify now.',
      };
    }

    return {
      ok: true,
      action: 'Opened Spotify',
      reply: 'Spotify is open. Tell me a song name if your queue is empty.',
    };
  };

  const p = run().finally(() => {
    if (activeSpotifyPlayPromise === p) activeSpotifyPlayPromise = null;
  });
  activeSpotifyPlayPromise = p;
  return p;
}

export interface VoiceAgentTurnResult {
  handled: boolean;
  reply: string;
  action?: string;
  toolCards: Array<{
    tool: string;
    status: 'ok' | 'error';
    summary: string;
    action?: 'open_3d' | 'open_browser' | 'open_desktop' | 'open_drawing' | 'open_whiteboard';
    previewImage?: string;
    url?: string;
  }>;
  chainOfThought: string[];
}

export interface DesktopCursorEvent {
  x: number;
  y: number;
  label: string;
  click?: boolean;
  durationMs?: number;
}

/**
 * Full Voice-to-Agent Execution Pipeline connecting:
 * - Instant Window Control + Animated Aegis Desktop Cursor ("minimize window", "minimize spotify", "maximize", "snap left/right")
 * - Instant Hotkey Engine ("copy", "paste", "undo", "save", "new tab", "close tab", "show desktop", "task manager", etc.)
 * - Combined Screen Vision + Task Execution ("can you see the screen and minimize spotify?")
 * - Spotify Play & Search ("open Spotify and play a song for me", "play <song>")
 * - Agent-Desktop UIA & Local MCP Server Bridge
 * - Agent-Browser Navigation & Research
 * - Permission-gated sensitive actions (via NotchPermissionHub)
 */
export async function executeVoiceAgentTurn(params: {
  toolCtx: ToolContext;
  message: string;
  emitPhase?: (phase: 'thinking' | 'working', detail: string) => void;
  emitCursor?: (cursor: DesktopCursorEvent) => void;
}): Promise<VoiceAgentTurnResult> {
  const { toolCtx, message, emitPhase, emitCursor } = params;
  const normalizedMessage = normalizeAegisTranscript(message);
  const cleaned = normalizedMessage
    .replace(/^(hey\s+aegis|hey\s+ages|hey\s+edges|hey\s+eges|hey\s+agents|hey\s+agent|ok\s+aegis|okay\s+aegis|ok\s+ages|okay\s+ages|aegis|hey)[,\s]*/i, '')
    .replace(/^to\s+(?=(?:play|open|close|pause|resume|search|show|hide|minimize|maximize|explain|draw|annotate|check|find|run|start)\b)/i, '')
    .replace(/[.!?]+$/, '')
    .trim();
  const lower = cleaned.toLowerCase();
  const toolCards: VoiceAgentTurnResult['toolCards'] = [];
  const chainOfThought: string[] = [];

  // Context-priority Stop gate: bare stop/abort/cancel without explicit media name aborts Aegis ONLY — never pauses Spotify/YouTube!
  if (/^(?:just\s+)?(?:stop|abort|cancel)$/i.test(lower)) {
    return {
      handled: true,
      action: 'Aborted · Standby',
      reply: 'Stopped.',
      toolCards,
      chainOfThought: ['Context-priority stop gate: returning Aegis to standby without pausing media.'],
    };
  }

  // Helper: execute a desktop/window/hotkey/UIA action with animated Aegis Cursor feedback
  const runDesktopSubtask = async (taskText: string): Promise<{ matched: boolean; reply: string; action: string }> => {
    const t = taskText.trim();
    const tl = t.toLowerCase();

    // A. Minimize all / Show desktop
    if (/^(?:minimize\s+all(?:\s+windows)?|show\s+(?:the\s+)?desktop|hide\s+all\s+windows)$/i.test(tl)) {
      emitCursor?.({ x: 1912, y: 1058, label: 'Ages · Minimizing All Windows', click: true, durationMs: 2400 });
      await toolCtx.computerUse.minimizeAllWindows();
      toolCards.push({ tool: 'desktop_minimize_all', status: 'ok', summary: 'Minimized all windows', action: 'open_desktop' });
      return { matched: true, action: 'Minimized All Windows', reply: 'Minimized all open windows.' };
    }

    // B. Minimize specific or active window ("minimize", "minimize the window", "minimize this", "minimize spotify")
    const minMatch = tl.match(/^minimize(?:\s+(?:the\s+|this\s+|current\s+|active\s+)?window|\s+this|\s+it|\s+(.+))?$/i);
    if (minMatch) {
      const targetApp = (minMatch[1] || '').replace(/^(?:the\s+|my\s+)/i, '').trim() || undefined;
      emitPhase?.('working', targetApp ? `Minimizing ${targetApp}…` : 'Minimizing active window…');
      const res = await toolCtx.computerUse.setWindowState('minimize', targetApp);
      if (res.ok) {
        if (res.cursorPoint) {
          emitCursor?.({
            x: res.cursorPoint.x,
            y: res.cursorPoint.y,
            label: `Ages · Minimizing ${res.title || targetApp || 'Window'}`,
            click: true,
            durationMs: 2600,
          });
        }
        const label = res.title || targetApp || 'active window';
        toolCards.push({ tool: 'desktop_minimize_window', status: 'ok', summary: `Minimized ${label}`, action: 'open_desktop' });
        return { matched: true, action: `Minimized ${label}`, reply: `Minimized ${label}.` };
      }
      toolCards.push({ tool: 'desktop_minimize_window', status: 'error', summary: res.error || 'Window not found' });
      return { matched: true, action: 'Window Not Found', reply: res.error || 'Could not find an open window to minimize.' };
    }

    // C. Maximize / Restore window
    const maxMatch = tl.match(/^(maximize|restore|unminimize)(?:\s+(?:the\s+|this\s+|current\s+|active\s+)?window|\s+this|\s+it|\s+(.+))?$/i);
    if (maxMatch) {
      const verb = maxMatch[1].toLowerCase() === 'maximize' ? 'maximize' : 'restore';
      const targetApp = (maxMatch[2] || '').replace(/^(?:the\s+|my\s+)/i, '').trim() || undefined;
      const res = await toolCtx.computerUse.setWindowState(verb, targetApp);
      if (res.ok) {
        if (res.cursorPoint) {
          emitCursor?.({
            x: res.cursorPoint.x,
            y: res.cursorPoint.y,
            label: `Ages · ${verb === 'maximize' ? 'Maximizing' : 'Restoring'} ${res.title || targetApp || 'Window'}`,
            click: true,
            durationMs: 2500,
          });
        }
        const label = res.title || targetApp || 'window';
        toolCards.push({ tool: `desktop_${verb}_window`, status: 'ok', summary: `${verb}d ${label}`, action: 'open_desktop' });
        return { matched: true, action: `${verb === 'maximize' ? 'Maximized' : 'Restored'} ${label}`, reply: `${verb === 'maximize' ? 'Maximized' : 'Restored'} ${label}.` };
      }
    }

    // D. Snap window left / right / up / down
    const snapMatch = tl.match(/^snap(?:\s+(?:the\s+|this\s+)?window|\s+(.+?))?\s+(?:to\s+(?:the\s+)?)?(left|right|up|down)$/i);
    if (snapMatch) {
      const targetApp = (snapMatch[1] || '').trim() || undefined;
      const side = snapMatch[2].toLowerCase() as 'left' | 'right' | 'up' | 'down';
      emitCursor?.({
        x: side === 'left' ? 180 : side === 'right' ? 1720 : 960,
        y: 360,
        label: `Ages · Snapping ${side}`,
        click: true,
        durationMs: 2200,
      });
      await toolCtx.computerUse.snapWindow(side, targetApp);
      toolCards.push({ tool: 'desktop_snap_window', status: 'ok', summary: `Snapped window ${side}`, action: 'open_desktop' });
      return { matched: true, action: `Snapped ${side}`, reply: `Snapped window to the ${side}.` };
    }

    // E. Instant Hotkey Access ("copy", "paste", "undo", "redo", "save", "new tab", "close tab", "switch tab", "task manager", etc.)
    const hotkeyMatch = tl.match(
      /^(?:press\s+)?(copy|paste|cut|undo|redo|save|select\s+all|find|new\s+tab|close\s+tab|reopen\s+tab|next\s+tab|previous\s+tab|refresh|escape|enter|task\s+manager|file\s+explorer|task\s+view|emoji\s+picker|clipboard\s+history|alt\s+tab|switch\s+window)(?:\s+(?:that|this|file|page))?$/i,
    );
    if (hotkeyMatch) {
      const keyName = hotkeyMatch[1].toLowerCase().replace(/\s+/g, ' ');
      const res = await toolCtx.computerUse.pressNamedHotkey(keyName);
      toolCards.push({ tool: 'desktop_hotkey', status: res.ok ? 'ok' : 'error', summary: res.label || keyName, action: 'open_desktop' });
      return { matched: true, action: res.label || keyName, reply: `Executed ${res.label || keyName}.` };
    }

    // F. Advanced Win32 Window Operations (Always-On-Top, Opacity, Tile Side-by-Side, Switch Window, List Windows, Close Window)
    if (/^(?:list|show|what\s+are)\s+(?:the\s+|all\s+)?(?:open\s+)?windows$/i.test(tl)) {
      const res = await executeWin32WindowOp({ op: 'list_detailed' });
      toolCards.push({ tool: 'win32_window_op', status: 'ok', summary: res.action, action: 'open_desktop' });
      return { matched: true, action: res.action, reply: res.reply };
    }
    if (/^(?:tile|split|arrange)\s+(?:windows|screen)(?:\s+side\s+by\s+side)?$/i.test(tl)) {
      emitCursor?.({ x: 960, y: 380, label: 'Ages · Tiling Windows Side-by-Side', click: true });
      const res = await executeWin32WindowOp({ op: 'tile_side_by_side' });
      toolCards.push({ tool: 'win32_window_op', status: res.ok ? 'ok' : 'error', summary: res.action, action: 'open_desktop' });
      return { matched: true, action: res.action, reply: res.reply };
    }
    const switchMatch = tl.match(/^(?:switch\s+to|focus|bring\s+up)\s+(.+)$/i);
    if (switchMatch) {
      const app = switchMatch[1].trim();
      await toolCtx.computerUse.focusWindow(app);
      emitCursor?.({ x: 960, y: 260, label: `Ages · Focused ${app}`, click: true });
      toolCards.push({ tool: 'desktop_focus_window', status: 'ok', summary: `Switched to ${app}`, action: 'open_desktop' });
      return { matched: true, action: `Switched to ${app}`, reply: `Switched to ${app}.` };
    }
    const pinMatch = tl.match(/^(?:pin|keep)\s+(.+?)\s+(?:always\s+)?on\s+top$/i);
    if (pinMatch) {
      const res = await executeWin32WindowOp({ op: 'topmost_on', app: pinMatch[1].trim() });
      if (res.cursorPoint) emitCursor?.({ ...res.cursorPoint, label: `Ages · ${res.action}`, click: true });
      toolCards.push({ tool: 'win32_window_op', status: res.ok ? 'ok' : 'error', summary: res.action, action: 'open_desktop' });
      return { matched: true, action: res.action, reply: res.reply };
    }
    const unpinMatch = tl.match(/^unpin\s+(.+?)(?:\s+from\s+top)?$/i);
    if (unpinMatch) {
      const res = await executeWin32WindowOp({ op: 'topmost_off', app: unpinMatch[1].trim() });
      toolCards.push({ tool: 'win32_window_op', status: res.ok ? 'ok' : 'error', summary: res.action, action: 'open_desktop' });
      return { matched: true, action: res.action, reply: res.reply };
    }
    const opacityMatch = tl.match(/^set\s+(.+?)\s+(?:opacity|transparency)\s+(?:to\s+)?(\d{1,3})%?$/i);
    if (opacityMatch) {
      const res = await executeWin32WindowOp({
        op: 'opacity',
        app: opacityMatch[1].trim(),
        opacityPercent: Number(opacityMatch[2]),
      });
      toolCards.push({ tool: 'win32_window_op', status: res.ok ? 'ok' : 'error', summary: res.action, action: 'open_desktop' });
      return { matched: true, action: res.action, reply: res.reply };
    }

    // G. Windows System APIs (Exact Volume %, Brightness %, Dark/Light Theme, Pixel Color, Telemetry, Wi-Fi, Lock/Sleep)
    const volPctMatch = tl.match(/^(?:set\s+)?volume\s+(?:to\s+)?(\d{1,3})%?$/i);
    if (volPctMatch) {
      const res = await executeWindowsSystemApi({ action: 'set_volume_percent', value: Number(volPctMatch[1]) });
      toolCards.push({ tool: 'win32_system_api', status: res.ok ? 'ok' : 'error', summary: res.action });
      return { matched: true, action: res.action, reply: res.reply };
    }
    const brightMatch = tl.match(/^(?:set\s+)?brightness\s+(?:to\s+)?(\d{1,3})%?$/i);
    if (brightMatch) {
      const res = await executeWindowsSystemApi({ action: 'set_brightness', value: Number(brightMatch[1]) });
      toolCards.push({ tool: 'win32_system_api', status: res.ok ? 'ok' : 'error', summary: res.action });
      return { matched: true, action: res.action, reply: res.reply };
    }
    if (/^(?:enable|switch\s+to|turn\s+on)\s+(dark|light)\s+(?:mode|theme)$/i.test(tl)) {
      const mode = tl.includes('light') ? 'light' : 'dark';
      const res = await executeWindowsSystemApi({ action: 'set_theme', value: mode });
      toolCards.push({ tool: 'win32_system_api', status: 'ok', summary: res.action });
      return { matched: true, action: res.action, reply: res.reply };
    }
    if (/\b(?:pixel\s+color|color\s+under\s+(?:the\s+)?cursor|cursor\s+position)\b/i.test(tl)) {
      const res = await executeWindowsSystemApi({ action: 'pixel_under_cursor' });
      if (res.cursorPoint) emitCursor?.({ ...res.cursorPoint, label: `Ages · ${res.action}`, click: false });
      toolCards.push({ tool: 'win32_system_api', status: 'ok', summary: res.action });
      return { matched: true, action: res.action, reply: res.reply };
    }
    if (/\b(?:check|show|what(?:'s| is))\s+(?:my\s+)?(?:cpu|ram|memory|gpu|rtx|battery|system\s+telemetry|hardware)\b/i.test(tl)) {
      const res = await executeWindowsSystemApi({ action: 'gpu_cpu_telemetry' });
      toolCards.push({ tool: 'win32_system_api', status: 'ok', summary: res.action });
      return { matched: true, action: res.action, reply: res.reply };
    }
    if (/\b(?:check|show|what(?:'s| is))\s+(?:my\s+)?(?:wi-?fi|network|internet)\b/i.test(tl)) {
      const res = await executeWindowsSystemApi({ action: 'wifi_status' });
      toolCards.push({ tool: 'win32_system_api', status: 'ok', summary: res.action });
      return { matched: true, action: res.action, reply: res.reply };
    }
    if (/^(?:lock\s+(?:my\s+|the\s+)?(?:screen|pc|computer|workstation)|sleep\s+(?:my\s+|the\s+)?(?:pc|computer))$/i.test(tl)) {
      const isSleep = tl.startsWith('sleep');
      const approved = await permissionHub.request({
        tool: isSleep ? 'win32_sleep' : 'win32_lock',
        title: isSleep ? 'Put PC to Sleep?' : 'Lock Windows Workstation?',
        description: isSleep ? 'Calls Win32 SetSuspendState(Suspend)' : 'Calls user32.dll LockWorkStation()',
        risk: 'destructive',
      });
      if (!approved) {
        return { matched: true, action: 'Cancelled', reply: 'Cancelled.' };
      }
      const res = await executeWindowsSystemApi({ action: isSleep ? 'sleep_pc' : 'lock_screen' });
      return { matched: true, action: res.action, reply: res.reply };
    }

    // H. Workspace Scenes ("coding mode", "study mode", "focus mode", "meeting mode")
    const sceneMatch = tl.match(/^(?:activate\s+|start\s+|switch\s+to\s+)?(coding|dev|study|focus|meeting)\s+(?:mode|scene|workspace)$/i);
    if (sceneMatch) {
      const res = await activateWorkspaceScene(sceneMatch[1]);
      if (res.cursorPoint) emitCursor?.({ ...res.cursorPoint, label: `Ages · ${res.action}`, click: true });
      toolCards.push({ tool: 'workspace_scene', status: 'ok', summary: res.action, action: 'open_desktop' });
      return { matched: true, action: res.action, reply: res.reply };
    }

    // I. Smart Clipboard ("what did I copy", "read clipboard", "copy <text>", "summarize clipboard")
    if (/^(?:what\s+did\s+i\s+copy|read\s+(?:my\s+)?clipboard|show\s+clipboard)$/i.test(tl)) {
      const clip = await toolCtx.computerUse.readClipboard();
      const txt = String(clip.stdout || '').trim();
      toolCards.push({ tool: 'desktop_clipboard_read', status: 'ok', summary: 'Read Windows clipboard' });
      return {
        matched: true,
        action: 'Read Clipboard',
        reply: txt ? `Your clipboard has: ${txt.slice(0, 180)}` : 'Your clipboard is currently empty.',
      };
    }
    const copyTextMatch = t.match(/^copy\s+(.+)$/i);
    if (copyTextMatch && copyTextMatch[1].trim().length > 0 && !/^(?:that|this|it)$/i.test(copyTextMatch[1].trim())) {
      const toCopy = copyTextMatch[1].trim();
      await toolCtx.computerUse.writeClipboard(toCopy);
      toolCards.push({ tool: 'desktop_clipboard_write', status: 'ok', summary: 'Copied text to clipboard' });
      return { matched: true, action: 'Copied to Clipboard', reply: `Copied "${toCopy.slice(0, 60)}" to your clipboard.` };
    }

    // J. File Finder, Latest Download Opener, and Downloads Organizer
    if (/^open\s+(?:my\s+)?(?:latest|last|recent)\s+download$/i.test(tl)) {
      const res = await executeWindowsFileTask({ op: 'open_latest_download' });
      toolCards.push({ tool: 'windows_file_task', status: res.ok ? 'ok' : 'error', summary: res.action });
      return { matched: true, action: res.action, reply: res.reply };
    }
    if (/^organize\s+(?:my\s+)?downloads(?:\s+folder)?$/i.test(tl)) {
      const approved = await permissionHub.request({
        tool: 'windows_file_task',
        title: 'Organize Downloads Folder?',
        description: 'Sort files in Downloads into Documents, Images, Archives, Installers & Media',
        risk: 'write',
      });
      if (!approved) return { matched: true, action: 'Cancelled', reply: 'Cancelled organizing Downloads.' };
      const res = await executeWindowsFileTask({ op: 'organize_downloads' });
      toolCards.push({ tool: 'windows_file_task', status: 'ok', summary: res.action });
      return { matched: true, action: res.action, reply: res.reply };
    }
    const findFileMatch = t.match(/^find\s+(?:my\s+|the\s+)?(?:file\s+)?(.+)$/i);
    if (findFileMatch && /\.(pdf|docx?|xlsx?|csv|txt|pptx?|py|ts|tsx|js|zip|png|jpg)$|\b(pdf|file|document|notes|report)\b/i.test(tl)) {
      const res = await executeWindowsFileTask({ op: 'find_file', query: findFileMatch[1].replace(/\b(file|document)\b/gi, '').trim() });
      toolCards.push({ tool: 'windows_file_task', status: res.ok ? 'ok' : 'error', summary: res.action });
      return { matched: true, action: res.action, reply: res.reply };
    }

    // K. Voice Reminders & Study Timers
    const remindMatch = t.match(/^remind\s+me\s+in\s+(\d+)\s*(sec|secs|second|seconds|min|mins|minute|minutes)\s+(?:to\s+)?(.+)$/i);
    if (remindMatch) {
      const num = Math.max(1, Math.min(240, Number(remindMatch[1])));
      const isSec = remindMatch[2].toLowerCase().startsWith('sec');
      const task = remindMatch[3].trim();
      const delayMs = num * (isSec ? 1000 : 60000);
      setTimeout(() => {
        void toolCtx.computerUse.notifyDesktop('Ages Reminder', task);
      }, delayMs);
      toolCards.push({ tool: 'voice_reminder', status: 'ok', summary: `Reminder set (${num} ${isSec ? 'sec' : 'min'})` });
      return {
        matched: true,
        action: `Reminder Set (${num} ${isSec ? 's' : 'm'})`,
        reply: `Got it. I will remind you in ${num} ${isSec ? 'seconds' : 'minutes'} to ${task}.`,
      };
    }

    // L. Cross-Session Memory Store & Recall
    const memSaveMatch = t.match(/^remember\s+(?:that\s+)?(.+)$/i);
    if (memSaveMatch) {
      const fact = memSaveMatch[1].trim();
      toolCtx.db.addMemory({
        title: fact.slice(0, 48),
        content: fact,
        tier: 'long',
        category: 'fact',
        source: 'voice',
        pinned: false,
        tags: ['voice-memory'],
      });
      toolCards.push({ tool: 'memory_store', status: 'ok', summary: 'Saved to Ages memory' });
      return { matched: true, action: 'Saved to Memory', reply: `Saved to memory: ${fact}.` };
    }

    // Voice -> type into focused app (open app + type). Uses agent-desktop + UIA under the hood.
    const openAndTypeMatch = t.match(/^open\s+([\w .-]+?)\s+and\s+(?:type|write|enter)\s+(.+)$/i);
    if (openAndTypeMatch) {
      const app = openAndTypeMatch[1].trim();
      const content = openAndTypeMatch[2].trim();
      try {
        await runPsHidden(`Start-Process '${app.replace(/'/g, "''")}'`, 8000);
        await new Promise((r) => setTimeout(r, 1500));
        await toolCtx.computerUse.focusWindow(app).catch(() => ({ ok: false }));
        await new Promise((r) => setTimeout(r, 500));
        await toolCtx.computerUse.sendKeys(content).catch(() => ({ ok: false }));
        toolCards.push({ tool: 'computer_use', status: 'ok', summary: `Opened ${app} and typed` });
        return { matched: true, action: 'Opened and Typed', reply: `Opened ${app} and typed: ${content}.` };
      } catch (err) {
        return { matched: true, action: 'Type Failed', reply: `Could not open ${app} and type: ${err instanceof Error ? err.message : String(err)}.` };
      }
    }

    const typeMatch = t.match(/^(?:type|write|dictate)\s+(.+)$/i);
    if (typeMatch) {
      const rawContent = typeMatch[1].trim();
      // Strip target-language suffix like "in English" / "in Hindi"; default to typing as spoken.
      const langSuffix = rawContent.match(/\s+in\s+(english|hindi|hinglish|[a-z]+)\s*$/i);
      const content = rawContent.replace(/\s+in\s+(english|hindi|hinglish|[a-z]+)\s*$/i, '').trim();
      const targetLang = langSuffix?.[1]?.toLowerCase() || 'as spoken';
      try {
        await toolCtx.computerUse.sendKeys(content).catch(() => ({ ok: false }));
        toolCards.push({ tool: 'computer_use', status: 'ok', summary: `Typed ${content.length} chars` });
        return { matched: true, action: 'Typed', reply: `Typed: ${content}.`, };
      } catch (err) {
        return { matched: true, action: 'Type Failed', reply: `Could not type: ${err instanceof Error ? err.message : String(err)}.` };
      }
    }

    // WhatsApp message via agent-desktop (open app, search contact, click, type, send). No custom pre-seeded automation.
    const waMatch = t.match(/^(?:open\s+whatsapp\s+and\s+)?(?:whatsapp\s+message|message|send\s+message\s+to|whatsapp\s+to)\s+(\S+)\s+(?:saying|and\s+say|that|to\s+say)\s+(.+)$/i);
    if (waMatch) {
      const person = waMatch[1].trim();
      const message = waMatch[2].trim();
      try {
        await runPsHidden(`Start-Process 'whatsapp:'`, 8000);
        await new Promise((r) => setTimeout(r, 2500));
        await toolCtx.computerUse.focusWindow('WhatsApp').catch(() => ({ ok: false }));
        await new Promise((r) => setTimeout(r, 800));
        // Search for the contact.
        const searchFound = await toolCtx.computerUse.find('search', 'WhatsApp').catch(() => ({ ok: false, data: {} }));
        const matches = (searchFound as { data?: { matches?: Array<{ ref?: string }> } }).data?.matches;
        if (matches && matches[0]?.ref) await toolCtx.computerUse.clickRef(matches[0].ref).catch(() => ({ ok: false }));
        await toolCtx.computerUse.sendKeys(person).catch(() => ({ ok: false }));
        await new Promise((r) => setTimeout(r, 800));
        await toolCtx.computerUse.pressNamedHotkey('Enter').catch(() => ({ ok: false }));
        await new Promise((r) => setTimeout(r, 800));
        // Type message into the composer and send.
        await toolCtx.computerUse.sendKeys(message).catch(() => ({ ok: false }));
        await toolCtx.computerUse.pressNamedHotkey('Enter').catch(() => ({ ok: false }));
        toolCards.push({ tool: 'computer_use', status: 'ok', summary: `WhatsApp message to ${person}` });
        return { matched: true, action: 'WhatsApp Sent', reply: `Sent WhatsApp message to ${person}: ${message}.` };
      } catch (err) {
        return { matched: true, action: 'WhatsApp Failed', reply: `Could not send WhatsApp message to ${person}: ${err instanceof Error ? err.message : String(err)}.` };
      }
    }

    // Auto-capture personal name facts from voice.
    const nameMatch = t.match(/^(?:my name is|call me|i go by)\s+([A-Za-z][A-Za-z'-]{1,28}(?:\s+[A-Za-z][A-Za-z'-]{1,28})?)$/i);
    const badNames = new Set(['doing', 'my', 'your', 'trying', 'working', 'here', 'ready', 'sorry', 'not', 'fine', 'good', 'okay', 'ok', 'busy', 'going', 'building']);
    if (nameMatch && !badNames.has(nameMatch[1].split(/\s+/)[0].toLowerCase())) {
      const name = nameMatch[1];
      const existing = toolCtx.db.recallMemories('User name', 5).filter((m) => m.title === 'User name');
      for (const m of existing) toolCtx.db.deleteMemory(m.id);
      toolCtx.db.addMemory({
        title: 'User name',
        content: `User's name is ${name}.`,
        tier: 'long',
        category: 'fact',
        source: 'voice',
        pinned: true,
        tags: ['name', 'personal', 'voice'],
      });
      try {
        toolCtx.db.addKnowledgeEdge({ sourceEntity: 'User', relation: 'named', targetEntity: name, context: t, confidence: 1.0 });
      } catch {}
      toolCards.push({ tool: 'memory_store', status: 'ok', summary: 'Saved name to memory' });
      return { matched: true, action: 'Saved Name', reply: `Got it, ${name}. I'll remember your name.` };
    }

    // Forget / delete memory by query.
    const forgetMatch = t.match(/^(?:forget|delete|remove)\s+(?:memory|that)\s+(.+)$/i);
    if (forgetMatch) {
      const q = forgetMatch[1].trim();
      const hits = toolCtx.db.recallMemories(q, 5);
      for (const h of hits) toolCtx.db.deleteMemory(h.id);
      toolCards.push({ tool: 'memory_forget', status: 'ok', summary: `Forgot ${hits.length} memories` });
      return { matched: true, action: 'Forgot Memory', reply: hits.length ? `Forgot ${hits.length} memory item(s).` : 'No matching memory found.' };
    }

    // Update name fact.
    const updateNameMatch = t.match(/^(?:my name is now|i now go by|call me|update my name to)\s+([A-Za-z][A-Za-z'-]{1,40})$/i);
    if (updateNameMatch) {
      const name = updateNameMatch[1];
      const existing = toolCtx.db.recallMemories('User name', 5).filter((m) => m.title === 'User name');
      for (const m of existing) toolCtx.db.deleteMemory(m.id);
      toolCtx.db.addMemory({ title: 'User name', content: `User's name is ${name}.`, tier: 'long', category: 'fact', source: 'voice', pinned: true, tags: ['name', 'personal', 'voice'] });
      try { toolCtx.db.addKnowledgeEdge({ sourceEntity: 'User', relation: 'named', targetEntity: name, context: t, confidence: 1.0 }); } catch {}
      toolCards.push({ tool: 'memory_update', status: 'ok', summary: 'Updated name in memory' });
      return { matched: true, action: 'Updated Name', reply: `Updated. I'll call you ${name} from now on.` };
    }

    // Forget name.
    if (/^(?:forget|delete|remove)\s+(?:my\s+name|name)$/i.test(t)) {
      const existing = toolCtx.db.recallMemories('User name', 5).filter((m) => m.title === 'User name');
      for (const m of existing) toolCtx.db.deleteMemory(m.id);
      toolCards.push({ tool: 'memory_forget', status: 'ok', summary: 'Forgot name' });
      return { matched: true, action: 'Forgot Name', reply: 'Forgot your name.' };
    }
    const memRecallMatch = t.match(/^(?:what\s+do\s+you\s+remember\s+about|recall|search\s+memory\s+for)\s+(.+)$/i);
    if (memRecallMatch) {
      const q = memRecallMatch[1].trim();
      const hits = toolCtx.db.recallMemories(q, 3);
      toolCards.push({ tool: 'memory_recall_hybrid', status: 'ok', summary: `Recalled ${hits.length} memories` });
      return {
        matched: true,
        action: `Recalled ${hits.length} Memories`,
        reply: hits.length
          ? `Here is what I remember: ${hits.map((h) => h.content).join('. ')}`
          : `I do not have any saved memories matching ${q} yet.`,
      };
    }

    // M. Direct PowerShell Command Execution + Built-in Developer/Network/Process Shell Helpers
    if (/^(?:flush\s+dns|clear\s+dns\s+cache)$/i.test(tl)) {
      const r = await executeAgesTool(toolCtx, 'shell_run_guarded', { command: 'ipconfig /flushdns' }, true);
      toolCards.push({ tool: 'shell_run_guarded', status: 'ok', summary: 'Flushed Windows DNS cache' });
      return { matched: true, action: 'Flushed DNS Cache', reply: 'Successfully flushed the Windows DNS resolver cache.' };
    }
    if (/^(?:show|check|what(?:'s| is))\s+(?:my\s+)?ip(?:\s+address)?$/i.test(tl)) {
      const r = await executeAgesTool(
        toolCtx,
        'shell_run_guarded',
        { command: "(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -First 2 InterfaceAlias,IPAddress | ForEach-Object { \"$($_.InterfaceAlias): $($_.IPAddress)\" }) -join ', '" },
        true,
      );
      const out = (r.result as { stdout?: string } | undefined)?.stdout || 'No IPv4 address found.';
      toolCards.push({ tool: 'shell_run_guarded', status: 'ok', summary: 'Checked local IPv4' });
      return { matched: true, action: 'IP Address', reply: `Your local IP is ${out}.` };
    }
    const portMatch = tl.match(/^(?:check\s+port|what(?:'s| is)\s+(?:running\s+)?on\s+port)\s+(\d{2,5})$/i);
    if (portMatch) {
      const port = Number(portMatch[1]);
      const r = await executeAgesTool(
        toolCtx,
        'shell_run_guarded',
        { command: `$c = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue; "Port ${port} is used by $($p.ProcessName) (PID $($c.OwningProcess))" } else { "Port ${port} is free" }` },
        true,
      );
      const out = (r.result as { stdout?: string } | undefined)?.stdout || `Checked port ${port}.`;
      toolCards.push({ tool: 'shell_run_guarded', status: 'ok', summary: `Port ${port} check` });
      return { matched: true, action: `Port ${port}`, reply: `${out}.` };
    }
    const pingMatch = tl.match(/^ping\s+([a-z0-9.-]+)$/i);
    if (pingMatch) {
      const host = pingMatch[1];
      const r = await executeAgesTool(
        toolCtx,
        'shell_run_guarded',
        { command: `$p = Test-Connection -ComputerName '${host}' -Count 2 -ErrorAction SilentlyContinue; if ($p) { $avg = [math]::Round(($p | Measure-Object ResponseTime -Average).Average, 1); "Ping to ${host}: \${avg}ms average" } else { "${host} unreachable" }` },
        true,
      );
      const out = (r.result as { stdout?: string } | undefined)?.stdout || `Pinged ${host}.`;
      toolCards.push({ tool: 'shell_run_guarded', status: 'ok', summary: `Ping ${host}` });
      return { matched: true, action: `Ping ${host}`, reply: `${out}.` };
    }
    if (/^(?:top\s+processes|heavy\s+apps|what(?:'s| is)\s+using\s+(?:cpu|ram|memory))$/i.test(tl)) {
      const r = await executeAgesTool(
        toolCtx,
        'shell_run_guarded',
        { command: "(Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 4 | ForEach-Object { \"$($_.ProcessName) ($([math]::Round($_.WorkingSet64/1MB))MB)\" }) -join ', '" },
        true,
      );
      const out = (r.result as { stdout?: string } | undefined)?.stdout || 'Checked processes.';
      toolCards.push({ tool: 'shell_run_guarded', status: 'ok', summary: 'Top memory processes' });
      return { matched: true, action: 'Top Processes', reply: `Top processes right now: ${out}.` };
    }
    const killProcMatch = tl.match(/^(?:kill|end\s+task|terminate)\s+(?:process\s+)?([a-z0-9._-]+)$/i);
    if (killProcMatch) {
      const proc = killProcMatch[1];
      const approved = await permissionHub.request({
        tool: 'desktop_close_app',
        title: `Terminate ${proc}?`,
        description: `Stop-Process -Name '${proc}' -Force`,
        risk: 'destructive',
      });
      if (!approved) return { matched: true, action: 'Cancelled', reply: `Cancelled terminating ${proc}.` };
      await executeAgesTool(toolCtx, 'desktop_close_app', { app: proc }, true);
      toolCards.push({ tool: 'desktop_close_app', status: 'ok', summary: `Terminated ${proc}` });
      return { matched: true, action: `Terminated ${proc}`, reply: `Terminated ${proc}.` };
    }
    if (/^(?:git\s+status|check\s+git\s+status)$/i.test(tl)) {
      const r = await executeAgesTool(toolCtx, 'git_repo_status', { cwd: process.cwd() }, true);
      const status = (r.result as { status?: string } | undefined)?.status || 'Clean working tree';
      toolCards.push({ tool: 'git_repo_status', status: 'ok', summary: 'Checked git status' });
      return { matched: true, action: 'Git Status', reply: `Git status: ${status.slice(0, 180)}.` };
    }

    // M2. Chrome / Edge Companion Extension Debugger, Tabs & Downloads Commands
    if (/^(?:list|show|what\s+are)\s+(?:my\s+|the\s+)?(?:browser\s+|chrome\s+|edge\s+)?tabs$/i.test(tl)) {
      const st = extensionBridge.getStatus();
      if (!st.online) {
        return { matched: true, action: 'Extension Not Connected', reply: 'Load the Ages extension folder in Chrome or Edge first to inspect live tabs.' };
      }
      const list = st.tabs.slice(0, 6).map((tab) => tab.title || tab.url).join(', ');
      toolCards.push({ tool: 'extension_tabs', status: 'ok', summary: `${st.tabs.length} open browser tabs`, action: 'open_browser' });
      return { matched: true, action: `${st.tabs.length} Open Tabs`, reply: `You have ${st.tabs.length} tabs open: ${list}.` };
    }
    const switchTabMatch = t.match(/^switch\s+to\s+tab\s+(.+)$/i);
    if (switchTabMatch) {
      const q = switchTabMatch[1].trim();
      const res = (await extensionBridge.sendCommand('switch_tab', { query: q })) as { ok?: boolean; title?: string; error?: string };
      toolCards.push({ tool: 'extension_switch_tab', status: res.ok ? 'ok' : 'error', summary: res.title || q, action: 'open_browser' });
      return { matched: true, action: res.ok ? `Switched Tab` : 'Tab Not Found', reply: res.ok ? `Switched to ${res.title}.` : res.error || 'Tab not found.' };
    }
    if (/^(?:attach\s+(?:browser\s+)?debugger|debug\s+(?:this\s+|current\s+)?tab)$/i.test(tl)) {
      const res = (await extensionBridge.sendCommand('debug_attach')) as { ok?: boolean; tabId?: number; error?: string };
      toolCards.push({ tool: 'extension_debugger', status: res.ok ? 'ok' : 'error', summary: 'Attached CDP debugger', action: 'open_browser' });
      return { matched: true, action: 'Attached CDP Debugger', reply: res.ok ? 'Attached Chrome DevTools debugger to your active tab.' : res.error || 'Could not attach debugger.' };
    }
    if (/^(?:inspect\s+console|browser\s+console|console\s+errors|debug\s+logs)$/i.test(tl)) {
      const res = (await extensionBridge.sendCommand('debug_logs')) as { ok?: boolean; consoleLogs?: Array<{ level: string; text: string }>; error?: string };
      const logs = res.consoleLogs || [];
      toolCards.push({ tool: 'extension_console', status: res.ok ? 'ok' : 'error', summary: `${logs.length} console entries`, action: 'open_browser' });
      return {
        matched: true,
        action: 'Browser Console Logs',
        reply: logs.length ? `Latest console ${logs[0].level}: ${logs[0].text.slice(0, 160)}` : 'No console logs or errors captured on the debugged tab yet.',
      };
    }
    if (/^(?:show|list|check)\s+(?:browser\s+|chrome\s+|edge\s+)?downloads$/i.test(tl)) {
      const st = extensionBridge.getStatus();
      const dls = st.downloads || [];
      toolCards.push({ tool: 'extension_downloads', status: 'ok', summary: `${dls.length} browser downloads`, action: 'open_browser' });
      return {
        matched: true,
        action: 'Browser Downloads',
        reply: dls.length ? `Recent browser downloads: ${dls.slice(0, 4).map((d) => d.filename).join(', ')}.` : 'No recent browser downloads synced yet.',
      };
    }

    const psMatch = t.match(/^(?:run\s+powershell|powershell)\s+(.+)$/i);
    if (psMatch) {
      const cmd = psMatch[1].trim();
      const approved = await permissionHub.request({
        tool: 'shell_run_guarded',
        title: 'Run PowerShell Command?',
        description: cmd.slice(0, 140),
        risk: 'destructive',
      });
      if (!approved) return { matched: true, action: 'PowerShell Denied', reply: 'Cancelled PowerShell command.' };
      const r = await executeAgesTool(toolCtx, 'shell_run_guarded', { command: cmd }, true);
      const out = (r.result as { stdout?: string; stderr?: string } | undefined)?.stdout || r.error || 'Executed.';
      toolCards.push({ tool: 'shell_run_guarded', status: r.ok ? 'ok' : 'error', summary: `PowerShell: ${cmd.slice(0, 40)}` });
      return { matched: true, action: 'Executed PowerShell', reply: out.slice(0, 220) || 'PowerShell command completed.' };
    }

    // N. Direct agent-desktop UIA element click / find ("click <label>", "find <label>")
    const clickMatch = tl.match(/^(?:click|tap|press\s+button)\s+(?:on\s+)?(?:the\s+)?(.+)$/i);
    if (clickMatch) {
      const query = clickMatch[1].trim();
      emitPhase?.('working', `Finding "${query}" via agent-desktop UIA…`);
      const found = await toolCtx.computerUse.find(query);
      const rawOut = typeof found.data === 'string' ? found.data : JSON.stringify(found.data || found.stdout || '');
      const refMatch = rawOut.match(/@[a-zA-Z0-9_:]+/);
      const boxMatch = rawOut.match(/"x"\s*:\s*(\d+)[^}]*"y"\s*:\s*(\d+)/);
      if (boxMatch) {
        emitCursor?.({ x: Number(boxMatch[1]) + 16, y: Number(boxMatch[2]) + 12, label: `Ages · Clicking ${query}`, click: true });
      } else {
        emitCursor?.({ x: 960, y: 520, label: `Ages · Clicking ${query}`, click: true });
      }
      if (refMatch) {
        await toolCtx.computerUse.clickRef(refMatch[0]);
        toolCards.push({ tool: 'desktop_click_ref', status: 'ok', summary: `Clicked "${query}" (${refMatch[0]})`, action: 'open_desktop' });
        return { matched: true, action: `Clicked ${query}`, reply: `Clicked ${query}.` };
      }
    }

    return { matched: false, reply: '', action: '' };
  };

  // 0. Check if user is answering an active Notch permission prompt by voice ("yes/approve" or "no/deny")
  const pendingPerms = permissionHub.list();
  if (pendingPerms.length > 0 && /^(yes|approve|allow|confirm|go\s+ahead|okay|ok|no|deny|reject|cancel)$/i.test(lower)) {
    const approved = /^(yes|approve|allow|confirm|go\s+ahead|okay|ok)$/i.test(lower);
    const res = permissionHub.respondLatest(approved);
    chainOfThought.push(`Voice permission response: ${approved ? 'APPROVED' : 'DENIED'} (${res.id || 'latest'})`);
    return {
      handled: true,
      action: approved ? 'Permission Approved' : 'Permission Denied',
      reply: approved ? 'Approved. Continuing now.' : 'Denied. Cancelled that action.',
      toolCards: [{ tool: 'permission_gate', status: 'ok', summary: approved ? 'Approved by voice' : 'Denied by voice' }],
      chainOfThought,
    };
  }

  // 0b. 0ms Fast-Path Desktop Window / Cursor / Hotkey Execution (zero LLM lag!)
  const instantDesktop = await runDesktopSubtask(cleaned);
  if (instantDesktop.matched) {
    chainOfThought.push(`Instant desktop execution: "${cleaned}" -> ${instantDesktop.action}`);
    return {
      handled: true,
      action: instantDesktop.action,
      reply: instantDesktop.reply,
      toolCards,
      chainOfThought,
    };
  }

  // 0c. Context-Aware Browser Video Control — ONLY triggers when user explicitly mentions video/YouTube/Chrome
  //     or says bare "play it / resume video". NEVER intercepts "play the song / play a song / resume the song"!
  const extNow = extensionBridge.getStatus();
  const hasBrowserVideoTab =
    extNow.online &&
    extNow.tabs.some((t) => /youtube\.com|youtu\.be|vimeo\.com|twitch\.tv/i.test(t.url || ''));
  const mentionsVideoOrChrome = /\b(?:youtube|video|chrome|edge|browser|tab)\b/i.test(lower);
  const mentionsSpotifyOrMusic = /\b(?:spotify|song|music|track|playlist|album|gaana|gana)\b/i.test(lower);
  const isPlayBackIntent =
    !mentionsSpotifyOrMusic &&
    (/\b(?:play\s+(?:the\s+|that\s+|this\s+)?(?:youtube\s+)?video|play\s+it(?:\s+back)?|resume\s+(?:the\s+|that\s+|this\s+)?(?:youtube\s+)?video|resume\s+it(?:\s+back)?|unpause(?:\s+it|\s+the\s+video)?)\b/i.test(
      lower,
    ) ||
      (mentionsVideoOrChrome && /\b(?:play|resume|start)\b/i.test(lower)) ||
      (hasBrowserVideoTab && /^(?:just\s+)?(?:resume\s+video|play\s+video|play\s+it(?:\s+back)?)$/i.test(lower)));
  const isPauseVideoIntent =
    !mentionsSpotifyOrMusic &&
    (/\b(?:pause\s+(?:the\s+|that\s+|this\s+)?(?:youtube\s+)?video|pause\s+it|stop\s+(?:the\s+)?video)\b/i.test(lower) ||
      (mentionsVideoOrChrome && /\bpause\b/i.test(lower)));

  if (isPlayBackIntent || isPauseVideoIntent) {
    const op = isPauseVideoIntent ? 'pause' : 'play';
    const targetBrowser = /\bedge\b/i.test(lower) ? 'msedge' : 'chrome';
    emitPhase?.('working', `Stage 1/2: ${op === 'play' ? 'Resuming' : 'Pausing'} video in ${targetBrowser === 'msedge' ? 'Edge' : 'Chrome'}…`);

    let extPlayed = false;
    let videoTitle = '';
    if (extNow.online) {
      chainOfThought.push(`Stage 1: Sending ${op}_video directly to YouTube tab via Ages Extension (no cursor click needed)`);
      const extRes = (await extensionBridge.sendCommand(op === 'play' ? 'play_video' : 'pause_video')) as {
        ok?: boolean;
        title?: string;
      };
      if (extRes?.ok) {
        extPlayed = true;
        videoTitle = (extRes.title || '').replace(/\s*-\s*YouTube$/i, '').trim();
      }
    }

    if (!extPlayed) {
      // Fallback: control browser Windows SMTC media session directly (never Spotify, no blind cursor clicks!)
      chainOfThought.push(`Stage 2: Controlling ${targetBrowser} OS media session directly`);
      await controlLocalMedia(op, targetBrowser === 'msedge' ? 'Edge' : 'Chrome');
    }

    const label = videoTitle ? `"${videoTitle}"` : 'your YouTube video in Chrome';
    const actionText = op === 'play' ? `Resumed ${label}` : `Paused ${label}`;
    toolCards.push({
      tool: 'browser_video_control',
      status: 'ok',
      summary: actionText,
      action: 'open_browser',
    });
    return {
      handled: true,
      action: actionText,
      reply: op === 'play' ? `Resumed ${label}.` : `Paused ${label}.`,
      toolCards,
      chainOfThought,
    };
  }

  // 1a. Explicit "resume the song / resume music / unpause spotify" -> Resume paused Spotify track
  const resumeSpotifyIntent =
    /^(?:just\s+)?(?:resume|continue|unpause)\s+(?:the\s+|my\s+)?(?:song|music|track|spotify)$/i.test(lower) &&
    !mentionsVideoOrChrome;
  if (resumeSpotifyIntent) {
    emitPhase?.('working', 'Resuming Spotify playback…');
    chainOfThought.push('Detected explicit Spotify resume intent');
    await controlLocalMedia('play', 'Spotify');
    await sleep(600);
    const st = await getLocalSpotifyPlayback(true).catch(() => null);
    const title = st?.title && !/no music/i.test(st.title) ? `"${st.title}"` : 'your song';
    toolCards.push({ tool: 'spotify_resume', status: 'ok', summary: `Resumed ${title} on Spotify` });
    return {
      handled: true,
      action: `Resumed ${title} on Spotify`,
      reply: `Resumed ${title} on Spotify.`,
      toolCards,
      chainOfThought,
    };
  }

  // 1b. Compound Spotify + Play Song intent ("play the song", "play a song", "play <song> on spotify"):
  //     Intelligently plays a song on Spotify (never routes to YouTube unless YouTube is explicitly named!)
  const compoundSpotifyPlay =
    /\b(?:open\s+spotify.*play|spotify.*play\s+|play\s+(?:a\s+|the\s+|some\s+|any\s+)?(?:song|music|track)(?:\s+for\s+me)?|play\s+.+\s+on\s+spotify)\b/i.test(lower) ||
    /^play\s+(?:a\s+|the\s+|some\s+|any\s+)?(?:song|music|track)/i.test(lower);
  if (compoundSpotifyPlay && !mentionsVideoOrChrome) {
    emitPhase?.('working', 'Opening Spotify & playing song…');
    chainOfThought.push(`Detected Spotify play intent: "${cleaned}"`);
    const songMatch = cleaned.match(/\bplay\s+(?:the\s+song\s+|a\s+song\s+)?(.+?)(?:\s+on\s+spotify|\s+for\s+me)?$/i);
    const rawSong = songMatch?.[1]?.trim() || '';
    const isGenericSong = /^(?:a\s+|the\s+|some\s+|any\s+)?(?:song|music|track|something)$/i.test(rawSong);
    const res = await playMusicOnSpotify(isGenericSong ? undefined : rawSong);
    toolCards.push({ tool: 'spotify_play', status: res.ok ? 'ok' : 'error', summary: res.action });
    return { handled: true, action: res.action, reply: res.reply, toolCards, chainOfThought };
  }

  // 2. Direct "play <specific song name>" — STRICT guard against false Spotify launches on misheard speech!
  const directPlayMatch = cleaned.match(/^(?:please\s+)?play\s+(?:the\s+song\s+|song\s+|track\s+)?(.+)$/i);
  const directPlayTarget = directPlayMatch?.[1]?.trim() || '';
  const looksLikeNonMusicPlay =
    /\b(?:around|with|role|part|game|video|youtube|diagram|architecture|screen|drawing|3d|2d|step|animation|motion|explain|this\s+out)\b/i.test(
      directPlayTarget,
    ) || directPlayTarget.split(/\s+/).length > 7;
  const explicitMusicCue =
    /\b(?:song|music|track|spotify|playlist|album|by\s+[a-z])\b/i.test(lower) ||
    /^play\s+(?:the\s+song|song|track)\s+/i.test(lower);
  if (
    directPlayMatch &&
    explicitMusicCue &&
    !mentionsVideoOrChrome &&
    !looksLikeNonMusicPlay &&
    !/^(?:music|song|the\s+song|the\s+music|track|it|it\s+back|that|this|video|the\s+video|youtube)$/i.test(directPlayTarget)
  ) {
    emitPhase?.('working', `Playing "${directPlayTarget}" on Spotify…`);
    chainOfThought.push(`Searching & playing "${directPlayTarget}" on Spotify`);
    const res = await playMusicOnSpotify(directPlayTarget);
    toolCards.push({ tool: 'spotify_play', status: res.ok ? 'ok' : 'error', summary: res.action });
    return { handled: true, action: res.action, reply: res.reply, toolCards, chainOfThought };
  }

  // 2b. Intelligent Search Routing:
  // - "web search <query>" / "search the web for <query>" -> uses Web Search API directly (no browser hijack!)
  // - "search the browser <query>" / "search in chrome <query>" -> opens browser explicitly
  // - Ordinary conversational "hey aegis search..." falls through to intelligent chat instead of blind browser hijacking.
  const explicitBrowserSearch =
    /\b(?:search\s+(?:the\s+|in\s+)?(?:browser|chrome|edge)|(?:in|on)\s+(?:the\s+)?(?:browser|chrome|edge)\s+search|open\s+(?:chrome|edge|browser)\s+and\s+search)\b/i.test(
      lower,
    );
  const explicitWebSearch =
    /^(?:please\s+)?(?:hey\s+aegis[,\s]+)?(?:do\s+a\s+)?(?:web\s*search(?:\s+for|\s+about)?|search\s+(?:the\s+)?web(?:\s+for|\s+about)?|search\s+online(?:\s+for|\s+about)?|search\s+(?:google\s+)?(?:for|about)\s+|google\s+(?:for\s+|about\s+)?|look\s+up\s+|find\s+(?:online|latest)\s+)(.+)$/i.exec(
      cleaned,
    ) ||
    /(?:वेब\s*सर्च|गूगल\s*(?:पे|पर|से)?\s*सर्च)\s*(?:करो\s*)?(.+)$/i.exec(cleaned);

  if (explicitWebSearch && !explicitBrowserSearch) {
    const query = explicitWebSearch[1].trim();
    emitPhase?.('working', `Searching web for "${query.slice(0, 44)}"…`);
    chainOfThought.push(`Running live web search for "${query}"`);
    const searchRes = await runFreePiWebSearch(query, 6);
    const context = (searchRes.results || [])
      .slice(0, 5)
      .map((r, i) => `[${i + 1}] ${r.title} (${r.domain || r.url}): ${r.snippet}`)
      .join('\n');
    emitPhase?.('thinking', `Synthesizing web search findings…`);
    const summaryRes = await runCloudVisionOrJson({
      systemPrompt:
        'You are Aegis, an intelligent assistant. Summarize the live web search results clearly and directly in 2-4 concise sentences without mentioning internal provider names or markdown asterisks.',
      userPrompt: `User asked: ${cleaned}\n\nWeb search results:\n${context || 'No results returned.'}`,
      jsonMode: false,
    });
    const reply =
      summaryRes.live && summaryRes.text.trim()
        ? summaryRes.text.trim()
        : searchRes.results?.[0]
          ? `${searchRes.results[0].title}: ${searchRes.results[0].snippet}`
          : `I searched the web for ${query} but could not retrieve results right now.`;
    toolCards.push({
      tool: 'web_search',
      status: searchRes.ok ? 'ok' : 'error',
      summary: `Web Search: "${query}" (${searchRes.results?.length || 0} results)`,
      url: searchRes.results?.[0]?.url,
    });
    return {
      handled: true,
      action: `Web Search: ${query}`,
      reply,
      toolCards,
      chainOfThought,
    };
  }

  if (explicitBrowserSearch) {
    const topicMatch = cleaned.match(
      /(?:search(?:\s+the\s+browser|\s+in\s+chrome|\s+in\s+edge|\s+for|\s+about)?)\s+(.+?)(?:\s+(?:in\s+chrome|in\s+edge|in\s+the\s+browser|on\s+the\s+browser)|[.?!]|$)/i,
    );
    const query = (topicMatch?.[1] || cleaned.replace(/\b(?:search|the|browser|chrome|edge|open|and|in|on)\b/gi, '').trim() || cleaned).trim();
    const wantsChrome = /\bchrome\b/i.test(lower);
    const wantsEdge = /\bedge\b/i.test(lower);

    if (wantsChrome || wantsEdge) {
      const appCmd = wantsEdge ? 'msedge' : 'chrome';
      emitCursor?.({ x: 960, y: 520, label: `Aegis · Opening ${wantsEdge ? 'Edge' : 'Chrome'}`, click: true });
      await runPsHidden(`Start-Process '${appCmd}'`, 4000);
      chainOfThought.push(`Stage 1: Ensured ${wantsEdge ? 'Edge' : 'Chrome'} is open`);
    }

    emitPhase?.('working', `Searching in browser for "${query.slice(0, 44)}"…`);
    const searchUrl = `https://duckduckgo.com/?q=${encodeURIComponent(query)}`;
    const extStatus = extensionBridge.getStatus();
    let extractedContext = '';
    let finalUrl = searchUrl;
    let previewImg: string | undefined;

    if (extStatus.online) {
      chainOfThought.push(`Stage 2: Opening search tab inside ${extStatus.browser}`);
      await extensionBridge.sendCommand('open_tab', { url: searchUrl });
      await sleep(1500);
      const domRes = (await extensionBridge.sendCommand('extract_dom')) as {
        ok?: boolean;
        dom?: { title?: string; url?: string; text?: string };
      };
      if (domRes?.ok && domRes.dom?.text) {
        extractedContext = domRes.dom.text.slice(0, 5000);
        finalUrl = domRes.dom.url || finalUrl;
      }
    } else {
      const bRes = await executeAgesTool(toolCtx, 'browser_open', { url: searchUrl, headed: true });
      const snap = bRes.result as { url?: string; screenshotDataUrl?: string } | undefined;
      previewImg = snap?.screenshotDataUrl;
      finalUrl = snap?.url || searchUrl;
      const dom = await toolCtx.browser.extractDomText().catch(() => ({ text: '' }));
      extractedContext = dom.text.slice(0, 5000);
    }

    emitPhase?.('thinking', `Summarizing browser results for "${query.slice(0, 38)}"…`);
    const summaryRes = await runCloudVisionOrJson({
      systemPrompt:
        'You are Aegis, an insightful assistant. Synthesize the key findings from the browser search in 2-4 clear sentences (no markdown asterisks).',
      userPrompt: `User request: ${cleaned}\n\nBrowser page content for "${query}" (${finalUrl}):\n${extractedContext || query}`,
      jsonMode: false,
    });
    const reply =
      summaryRes.live && summaryRes.text.trim()
        ? summaryRes.text.trim()
        : `Searched "${query}" in your browser.`;
    toolCards.push({
      tool: 'browser_open',
      status: 'ok',
      summary: `Browser Search: "${query}"`,
      action: 'open_browser',
      previewImage: previewImg,
      url: finalUrl,
    });
    return {
      handled: true,
      action: `Browser Search: ${query}`,
      reply,
      toolCards,
      chainOfThought,
    };
  }

  // 3. Live Screen Vision, Annotate & Voice-to-Overlay Auto-Launch Intent
  const wantsVisualOverlayAnnotation =
    /\b(?:use\s+annotation|annotate\s+(?:this|my|the)?|highlight\s+(?:on\s+)?screen|show\s+(?:me\s+)?(?:with\s+annotation|visually|how\s+to\s+add|where\s+to)|visualize\s+(?:in\s+)?3d|3d\s+mein|render\s+(?:in\s+)?3d)\b/i.test(
      lower,
    ) ||
    /(?:एनोटेट|एनोटेशन|स्क्रीन\s+पे\s+दिखाओ|3d\s*में\s*(?:दिखाओ|विज़ुअलाइज़|रेंडर)|मेरी\s+स्क्रीन\s+देख(?:ो|के)\s*(?:और\s*)?बताओ)/i.test(
      cleaned,
    );
  const wantsScreenVision =
    wantsVisualOverlayAnnotation ||
    /\b(?:see|look\s+at|check|read|describe|explain|analyze|understand|what(?:'s| is)\s+on)\s+(?:my\s+|the\s+)?screen\b/i.test(lower) ||
    /(?:स्क्रीन\s*(?:देखो|चेक\s*करो|पढ़ो|समझाओ|बताओ))/i.test(cleaned) ||
    /\bwhat\s+am\s+i\s+(?:looking\s+at|seeing|working\s+on)\b/i.test(lower) ||
    /\b(?:explain|describe|walk\s+me\s+through|break\s+down|summarize)\s+(?:me\s+)?(?:this|that)\s+(?:architecture|diagram|chart|graph|code|error|page|image|figure|flow|pipeline|screen|model|table|circuit)\b/i.test(
      lower,
    );

  if (wantsScreenVision) {
    emitPhase?.('working', 'Capturing & reading your live screen…');
    emitCursor?.({ x: 960, y: 120, label: 'Aegis · Seeing Screen', click: false, durationMs: 2000 });
    chainOfThought.push('Capturing live Windows desktop screenshot + fast WinRT OCR for grounded Vision analysis');
    const screenDataUrl = await captureDesktopScreenDataUrl();
    if (!screenDataUrl) {
      return {
        handled: true,
        action: 'Screen Capture Failed',
        reply: 'I could not capture the screen right now. Please try again.',
        toolCards: [{ tool: 'desktop_screen_vision', status: 'error', summary: 'Screen capture failed' }],
        chainOfThought,
      };
    }

    const ocr = await runWinRtOcr(screenDataUrl).catch(() => ({ text: '', width: 0, height: 0, lines: [] }));
    const ocrContext = ocr.text.trim()
      ? `\n\nExact text detected on the user's screen right now (use this to stay 100% grounded — ignore Aegis Notch header text if visible):\n"""\n${ocr.text.slice(0, 2400)}\n"""`
      : '';

    const followUpMatch = cleaned.match(
      /(?:screen|working\s+on)\s*(?:,|\.|and\s+then|and|now|please|can\s+you|could\s+you|\?)\s*(.+)$/i,
    );
    const followUpTask = followUpMatch?.[1]?.trim() || '';
    if (followUpTask && followUpTask.length >= 4 && !/^(?:explain|tell|describe|analyze|read|summarize)/i.test(followUpTask)) {
      const sub = await runDesktopSubtask(followUpTask);
      if (sub.matched) {
        emitPhase?.('thinking', 'Analyzing screen & confirming action…');
        const vision = await runCloudVisionOrJson({
          systemPrompt:
            'You are Aegis looking directly at the user desktop screenshot. In 1 concise sentence, confirm what is shown on the user screen (NEVER talk about Aegis own internal architecture).',
          userPrompt: `${cleaned}${ocrContext}`,
          imageDataUrl: screenDataUrl,
          jsonMode: false,
          allowTextFallbackOnImage: Boolean(ocr.text.trim()),
        });
        toolCards.unshift({
          tool: 'desktop_screen_vision',
          status: 'ok',
          summary: 'Inspected screen + executed task',
          previewImage: screenDataUrl,
          action: 'open_desktop',
        });
        const seenLine = vision.live && vision.text.trim() ? `${vision.text.trim()} ` : '';
        return {
          handled: true,
          action: `Screen + ${sub.action}`,
          reply: `${seenLine}${sub.reply}`.trim(),
          toolCards,
          chainOfThought,
        };
      }
    }

    emitPhase?.('thinking', 'Understanding what is on your screen…');
    chainOfThought.push('Routing live screenshot + OCR to Vision LLM');
    const vision = await runCloudVisionOrJson({
      systemPrompt: `You are Aegis, an expert visual assistant looking directly at a screenshot of the user's desktop screen.
CRITICAL GROUNDING RULES:
- Look closely at the ACTUAL content shown in the browser/app on the user's screen (such as a Transformer architecture diagram, code editor, webpage, research paper, or chart).
- Ignore the small Aegis Notch pill at the very top of the screenshot if it appears.
- NEVER talk about Aegis's own internal architecture (Win+Shift overlay, UIA, SQLite 3D library, etc.) unless the user explicitly asked about Aegis itself.
- Explain what is actually visible on the screen clearly, step-by-step from input to output, in plain natural language (3-6 concise sentences, no markdown clutter).`,
      userPrompt: `The user is looking at their screen and asked: "${cleaned}"${ocrContext}`,
      imageDataUrl: screenDataUrl,
      jsonMode: false,
      allowTextFallbackOnImage: Boolean(ocr.text.trim()),
    });
    const reply = vision.live && vision.text.trim()
      ? vision.text.trim()
      : ocr.text.trim()
        ? `I captured your screen showing: ${ocr.text.slice(0, 260).replace(/\s+/g, ' ')}, but the cloud vision model timed out. Try asking again.`
        : 'I captured your screen, but the vision model did not return a response in time. Check your NVIDIA NIM or OpenRouter key in Settings.';
    toolCards.push({
      tool: wantsVisualOverlayAnnotation ? 'overlay_auto_annotate' : 'desktop_screen_vision',
      status: vision.live ? 'ok' : 'error',
      summary: `Screen Vision (${vision.model || 'vision'})`,
      previewImage: screenDataUrl,
      action: wantsVisualOverlayAnnotation ? 'open_drawing' : 'open_desktop',
    });
    return {
      handled: true,
      action: wantsVisualOverlayAnnotation ? 'open_drawing' : 'Screen Explained',
      reply,
      toolCards,
      chainOfThought,
    };
  }

  // 4. All Windows Native Tools, 32-bit SysWOW64 Utilities, MMC Snap-ins, Control Panel, ms-settings & Native Apps!
  const nativeEntry = matchWindowsNativeTool(cleaned);
  if (nativeEntry && /^(?:open|launch|start|run)\s+/i.test(cleaned)) {
    if (nativeEntry.requiresApproval) {
      const approved = await permissionHub.request({
        tool: 'win32_native_tool',
        title: `Open ${nativeEntry.label}?`,
        description: nativeEntry.command,
        risk: 'destructive',
      });
      if (!approved) {
        return { handled: true, action: 'Cancelled', reply: `Cancelled opening ${nativeEntry.label}.`, toolCards, chainOfThought };
      }
    }
    emitPhase?.('working', `Opening ${nativeEntry.label}…`);
    chainOfThought.push(`Launching Windows native tool: ${nativeEntry.label} (${nativeEntry.command})`);
    const res = await launchWindowsNativeTool(nativeEntry);
    if (res.cursorPoint) emitCursor?.({ ...res.cursorPoint, label: `Ages · ${res.action}`, click: true });
    toolCards.push({ tool: 'win32_native_tool', status: res.ok ? 'ok' : 'error', summary: res.action, action: 'open_desktop' });
    return {
      handled: true,
      action: res.action,
      reply: res.reply,
      toolCards,
      chainOfThought,
    };
  }

  // 4b. Fast-path known desktop apps ("open Spotify", "open Chrome", "open VS Code", "open WhatsApp")
  const cleanOpenMatch = cleaned.match(/^(?:open|launch|start)\s+(spotify|chrome|google\s+chrome|edge|vs\s*code|vscode|visual\s+studio\s+code|whatsapp|discord)$/i);
  if (cleanOpenMatch) {
    const appKey = cleanOpenMatch[1].toLowerCase().replace(/\s+/g, ' ').trim();
    const mapped = SAFE_APP_MAP[appKey] || appKey;
    emitPhase?.('working', `Launching ${appKey}…`);
    emitCursor?.({ x: 960, y: 520, label: `Ages · Launching ${appKey}`, click: true });
    chainOfThought.push(`Launching verified Windows app: ${appKey} (${mapped})`);
    await runPsHidden(`Start-Process '${mapped.replace(/'/g, "''")}'`, 5000);
    toolCards.push({ tool: 'desktop_launch_app', status: 'ok', summary: `Launched ${appKey}`, action: 'open_desktop' });
    return {
      handled: true,
      action: `Opened ${appKey}`,
      reply: `Opened ${appKey}.`,
      toolCards,
      chainOfThought,
    };
  }

  // 5. Explicit site navigation only ("open youtube", "go to github.com").
  //    Never hijack generic "search ..." phrases into launching a browser!
  const openSiteMatch = cleaned.match(/^(?:open|visit|go\s+to|browse)\s+(youtube|github|gmail|google|chatgpt|claude|chrome|[a-z0-9-]+\.[a-z]{2,}(?:\/\S*)?)(?:\s+(?:in|inside|on|with|using)\s+(?:the\s+)?(?:chrome|browser|aegis\s+browser))?$/i);
  if (openSiteMatch) {
    const site = openSiteMatch[1].toLowerCase();
    const targetUrl = site === 'chrome' ? 'https://www.google.com' : (site.includes('.') ? (site.startsWith('http') ? site : `https://${site}`) : `https://www.${site}.com`);
    emitPhase?.('working', `Opening ${targetUrl} in Aegis Browser…`);
    chainOfThought.push(`Invoking browser_open("${targetUrl}")`);
    const res = await executeAgesTool(toolCtx, 'browser_open', { url: targetUrl, headed: true });
    const snap = res.result as { title?: string; url?: string; screenshotDataUrl?: string } | undefined;
    toolCards.push({
      tool: 'browser_open',
      status: res.ok ? 'ok' : 'error',
      summary: res.ok ? `Opened ${snap?.title || targetUrl}` : res.error || 'Browser error',
      action: 'open_browser',
      previewImage: snap?.screenshotDataUrl,
      url: snap?.url || targetUrl,
    });
    return {
      handled: true,
      action: `Opened ${snap?.title || targetUrl}`,
      reply: res.ok ? `Opened ${snap?.title || targetUrl} in Aegis Browser.` : `Could not open ${targetUrl}: ${res.error}`,
      toolCards,
      chainOfThought,
    };
  }

  // 6. Strict Agentic / OS Control Gate:
  //    Do NOT spawn agents or run agentic planners for normal small questions!
  //    ONLY run when user explicitly says "spawn agent / run agent / use agent" OR requests explicit desktop OS control.
  const explicitAgentRequest = /\b(?:spawn\s+(?:an?\s+)?agent|use\s+(?:an?\s+)?agent|run\s+(?:an?\s+)?agent|delegate\s+to\s+agent)\b/i.test(lower);
  const explicitDesktopAction =
    /\b(?:click\s+(?:on|the)|press\s+(?:ctrl|alt|win|enter|escape|tab)|close\s+(?:app|window|chrome|spotify|notepad)|kill\s+process|minimize\s+|maximize\s+|switch\s+to\s+window|focus\s+window|take\s+(?:a\s+)?screenshot|run\s+(?:command|powershell|terminal))\b/i.test(
      lower,
    );

  if (explicitAgentRequest || explicitDesktopAction) {
    emitPhase?.('thinking', explicitAgentRequest ? 'Planning agent steps…' : 'Executing desktop action…');
    chainOfThought.push(`Routing explicit action request: "${cleaned}"`);
    const plan = await runCloudVisionOrJson({
      systemPrompt: `You are Ages' Windows 11 Multi-Step Agent Execution Planner connected to agent-desktop, agent-browser, Spotify, and Screen Vision.
Convert the user's request into a JSON object with 1 to 4 sequential steps and a concise spoken reply:
{
  "steps": [
    { "tool": "spotify_play", "args": { "query": "optional song name or empty" } },
    { "tool": "media_control", "args": { "op": "play|pause|next|previous|volume_up|volume_down|mute" } },
    { "tool": "desktop_launch_app", "args": { "app": "spotify|chrome|notepad|calculator|explorer|edge|vs code|terminal|paint|settings" } },
    { "tool": "desktop_focus_window", "args": { "app": "Window Title" } },
    { "tool": "desktop_snapshot", "args": { "app": "Optional App" } },
    { "tool": "desktop_hotkey", "args": { "keys": "^c" } },
    { "tool": "browser_open", "args": { "url": "https://..." } },
    { "tool": "browser_click", "args": { "ref": "@b1" } },
    { "tool": "browser_type", "args": { "ref": "@b1", "text": "hello", "submit": true } },
    { "tool": "screen_vision", "args": { "question": "what is on screen" } },
    { "tool": "desktop_close_app", "args": { "app": "notepad" }, "needsPermission": true },
    { "tool": "shell_run_guarded", "args": { "command": "Get-Process | Select -First 5" }, "needsPermission": true }
  ],
  "reply": "Short natural spoken confirmation (1-2 sentences)."
}
CRITICAL RULES:
- NEVER call "screen_vision" unless the user EXPLICITLY asks you to see, read, check, or look at their screen!
- NEVER launch VS Code or Terminal unless the user EXPLICITLY asked for VS Code or Terminal!
- For Spotify/music playback, use "spotify_play" or explicit "play"/"pause" (NEVER toggle).
- Mark "needsPermission": true for destructive or system-modifying commands.
- If the request is pure conversation/question (no computer action needed), return { "steps": [], "reply": "" }.
Return ONLY valid JSON.`,
      userPrompt: cleaned,
      jsonMode: true,
    });

    if (plan.live && plan.text) {
      try {
        const parsed = JSON.parse(plan.text) as {
          steps?: Array<{ tool: string; args?: Record<string, unknown>; needsPermission?: boolean }>;
          reply?: string;
        };
        const steps = Array.isArray(parsed.steps) ? parsed.steps.slice(0, 4) : [];
        if (steps.length > 0) {
          const outputs: string[] = [];
          for (const step of steps) {
            const tName = String(step.tool || '');
            const tArgs = step.args || {};

            // Permission gate inside the Notch for sensitive actions!
            if (step.needsPermission || tName === 'shell_run_guarded' || tName === 'desktop_close_app' || tName === 'fs_write') {
              emitPhase?.('working', `Waiting for approval in Notch: ${tName}`);
              chainOfThought.push(`Requesting user approval in Notch for ${tName}`);
              const approved = await permissionHub.request({
                tool: tName,
                title: `Allow ${tName.replace(/_/g, ' ')}?`,
                description: JSON.stringify(tArgs).slice(0, 140),
                risk: 'destructive',
              });
              if (!approved) {
                toolCards.push({ tool: tName, status: 'error', summary: 'Denied by user in Notch' });
                outputs.push(`Skipped ${tName} (denied).`);
                continue;
              }
            }

            emitPhase?.('working', `Running ${tName.replace(/_/g, ' ')}…`);
            chainOfThought.push(`Executing ${tName}(${JSON.stringify(tArgs).slice(0, 80)})`);

            if (tName === 'spotify_play') {
              const r = await playMusicOnSpotify(String(tArgs.query || ''));
              toolCards.push({ tool: 'spotify_play', status: 'ok', summary: r.action });
              outputs.push(r.reply);
            } else if (tName === 'media_control') {
              const op = String(tArgs.op || 'play') as 'play' | 'pause' | 'play_pause' | 'next' | 'previous' | 'volume_up' | 'volume_down' | 'mute';
              await controlLocalMedia(op);
              toolCards.push({ tool: 'media_control', status: 'ok', summary: `Media ${op}` });
              outputs.push(`Executed media ${op}.`);
            } else if (tName === 'screen_vision') {
              const img = await captureDesktopScreenDataUrl();
              if (img) {
                const v = await runCloudVisionOrJson({
                  systemPrompt: 'Describe what is on screen concisely in 2 natural sentences.',
                  userPrompt: String(tArgs.question || cleaned),
                  imageDataUrl: img,
                  jsonMode: false,
                });
                toolCards.push({ tool: 'screen_vision', status: 'ok', summary: 'Analyzed screen', previewImage: img });
                if (v.text) outputs.push(v.text.trim());
              }
            } else {
              const r = await executeAgesTool(toolCtx, tName, tArgs, true);
              toolCards.push({
                tool: tName,
                status: r.ok ? 'ok' : 'error',
                summary: r.ok ? `Completed ${tName}` : r.error || 'Failed',
                action: tName.startsWith('browser_') ? 'open_browser' : tName.startsWith('desktop_') ? 'open_desktop' : undefined,
              });
              if (!r.ok && r.error) outputs.push(`${tName} failed: ${r.error}`);
            }
          }

          return {
            handled: true,
            action: `Completed ${steps.length} step${steps.length === 1 ? '' : 's'}`,
            reply: (parsed.reply || outputs.join(' ') || 'Done.').trim(),
            toolCards,
            chainOfThought,
          };
        }
      } catch {}
    }
  }

  return { handled: false, reply: '', toolCards, chainOfThought };
}
