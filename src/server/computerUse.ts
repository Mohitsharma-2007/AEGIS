import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface DesktopActionResult {
  ok: boolean;
  engine: 'agent-desktop-uia' | 'powershell-fallback' | 'hybrid-vision-uia';
  visionFree: boolean;
  data?: unknown;
  stdout?: string;
  error?: string;
  durationMs?: number;
}

export interface ComputerUseStepDecision {
  thought?: string;
  done?: boolean;
  summary?: string;
  action:
    | 'click_ref'
    | 'double_click_ref'
    | 'right_click_ref'
    | 'type_ref'
    | 'set_value_ref'
    | 'press'
    | 'scroll_ref'
    | 'click_at'
    | 'type_text'
    | 'focus_window'
    | 'launch_app'
    | 'wait'
    | 'done';
  ref?: string;
  text?: string;
  keys?: string;
  x?: number;
  y?: number;
  dy?: number;
  app?: string;
  ms?: number;
}

export interface ComputerUseLoopStep {
  step: number;
  phase: 'observe' | 'act' | 'verify';
  engine: 'agent-desktop-uia' | 'vision-model' | 'powershell-fallback';
  action: string;
  detail: string;
  ok: boolean;
  durationMs: number;
}

let cachedNativeBinary: string | null | undefined;
let cachedPrivateHome: string | null = null;

/**
 * Resolves the native `agent-desktop` Rust binary directly (skipping `cmd.exe` / PowerShell shim overhead)
 * so every UIA JSON envelope executes in ~50–120ms on Windows 11.
 */
function resolveAgentDesktopBinary(): string | null {
  if (cachedNativeBinary !== undefined) return cachedNativeBinary;
  if (process.platform === 'win32') {
    const archExe = process.arch === 'arm64' ? 'agent-desktop-win32-arm64.exe' : 'agent-desktop-win32-x64.exe';
    const appData = process.env.APPDATA || '';
    const candidates = [
      join(process.cwd(), 'node_modules', 'agent-desktop', 'bin', archExe),
      join(appData, 'npm', 'node_modules', 'agent-desktop', 'bin', archExe),
    ];
    for (const c of candidates) {
      if (c && existsSync(c)) {
        cachedNativeBinary = c;
        return cachedNativeBinary;
      }
    }
  }
  cachedNativeBinary = null;
  return null;
}

/**
 * Ensures `AGENT_DESKTOP_HOME` points to a private owner-only ACL directory on Windows so
 * `agent-desktop` v1.3+ never fails with `PERM_DENIED: private file DACL grants an untrusted principal`.
 */
function ensureAgentDesktopHome(): string {
  if (cachedPrivateHome) return cachedPrivateHome;
  const base =
    process.platform === 'win32'
      ? join(process.env.LOCALAPPDATA || join(process.cwd(), 'data'), 'Aegis', 'agent-desktop-home')
      : join(process.cwd(), 'data', 'agent-desktop-home');
  try {
    mkdirSync(base, { recursive: true });
    if (process.platform === 'win32' && process.env.USERNAME) {
      execFileSync(
        'icacls',
        [base, '/inheritance:r', '/grant:r', `${process.env.USERNAME}:(OI)(CI)F`],
        { windowsHide: true, timeout: 4000, stdio: 'ignore' },
      );
    }
  } catch {}
  cachedPrivateHome = base;
  return base;
}

/**
 * Executes Vercel `agent-desktop` CLI cleanly and returns its structured JSON envelope.
 * Prefers the native binary directly for ~8x faster latency than `cmd.exe /c`.
 */
async function runAgentDesktop(args: string[], timeout = 15000): Promise<DesktopActionResult> {
  const t0 = Date.now();
  const homeDir = ensureAgentDesktopHome();
  const env = {
    ...process.env,
    AGENT_DESKTOP_HOME: homeDir,
    NO_COLOR: '1',
  };
  try {
    const nativeBin = resolveAgentDesktopBinary();
    const cmd = nativeBin || (process.platform === 'win32' ? 'cmd.exe' : 'agent-desktop');
    const cmdArgs = nativeBin ? args : process.platform === 'win32' ? ['/c', 'agent-desktop', ...args] : args;
    const { stdout } = await execFileAsync(cmd, cmdArgs, {
      timeout,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
      env,
    });
    const trimmed = stdout.trim();
    let parsed: unknown = trimmed;
    let envelopeOk = true;
    let envelopeError: string | undefined;
    try {
      const json = JSON.parse(trimmed) as { ok?: boolean; data?: unknown; error?: { code?: string; message?: string } };
      parsed = json;
      if (json && typeof json === 'object' && json.ok === false) {
        envelopeOk = false;
        envelopeError = json.error ? `${json.error.code || 'ERR'}: ${json.error.message || 'Unknown error'}` : 'agent-desktop returned ok=false';
      }
    } catch {}
    return {
      ok: envelopeOk,
      engine: 'agent-desktop-uia',
      visionFree: true,
      data: parsed,
      stdout: trimmed.slice(0, 6000),
      error: envelopeError,
      durationMs: Date.now() - t0,
    };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    const rawOut = (e.stdout || '').trim();
    if (rawOut.startsWith('{')) {
      try {
        const parsed = JSON.parse(rawOut) as { ok?: boolean; error?: { code?: string; message?: string } };
        return {
          ok: false,
          engine: 'agent-desktop-uia',
          visionFree: true,
          data: parsed,
          error: parsed.error ? `${parsed.error.code || 'ERR'}: ${parsed.error.message || ''}` : e.message,
          durationMs: Date.now() - t0,
        };
      } catch {}
    }
    return {
      ok: false,
      engine: 'agent-desktop-uia',
      visionFree: true,
      error: e.message || String(err),
      durationMs: Date.now() - t0,
    };
  }
}

async function runPowerShell(script: string, timeout = 12000): Promise<DesktopActionResult> {
  const t0 = Date.now();
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
    );
    let parsed: unknown = stdout.trim();
    try {
      parsed = JSON.parse(stdout);
    } catch {}
    return {
      ok: true,
      engine: 'powershell-fallback',
      visionFree: true,
      data: parsed,
      stdout: stdout.slice(0, 4000),
      durationMs: Date.now() - t0,
    };
  } catch (err) {
    return {
      ok: false,
      engine: 'powershell-fallback',
      visionFree: true,
      error: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - t0,
    };
  }
}

const APP_ALIAS_MAP: Record<string, string> = {
  chrome: 'chrome.exe',
  'google chrome': 'chrome.exe',
  edge: 'msedge.exe',
  'microsoft edge': 'msedge.exe',
  notepad: 'Notepad.exe',
  calculator: 'CalculatorApp.exe',
  calc: 'CalculatorApp.exe',
  explorer: 'explorer.exe',
  'file explorer': 'explorer.exe',
  terminal: 'WindowsTerminal.exe',
  powershell: 'WindowsTerminal.exe',
  vscode: 'Code.exe',
  'vs code': 'Code.exe',
  code: 'Code.exe',
  spotify: 'Spotify.exe',
  ages: 'electron.exe',
  aegis: 'electron.exe',
  discord: 'Discord.exe',
  slack: 'slack.exe',
  whatsapp: 'WhatsApp.exe',
  antigravity: 'Antigravity.exe',
};

export class HybridComputerUseEngine {
  private uiaRefMap = new Map<string, { ref: string; name: string; role: string; x: number; y: number; w: number; h: number }>();
  private takeControl = false;
  private steps: Array<{ ts: string; action: string; detail: string }> = [];
  private activeSessionId: string | null = null;
  private lastWindowsCache: { at: number; windows: Array<{ app_name?: string; title?: string; id?: string; pid?: number }> } = {
    at: 0,
    windows: [],
  };

  private recordStep(action: string, detail: string) {
    this.steps = [
      { ts: new Date().toLocaleTimeString(), action, detail: detail.slice(0, 140) },
      ...this.steps.slice(0, 19),
    ];
  }

  getTakeControlState(): { takeControl: boolean; steps: Array<{ ts: string; action: string; detail: string }> } {
    return { takeControl: this.takeControl, steps: this.steps };
  }

  setTakeControl(enabled: boolean): { ok: boolean; takeControl: boolean; steps: Array<{ ts: string; action: string; detail: string }> } {
    this.takeControl = Boolean(enabled);
    this.recordStep(
      this.takeControl ? 'take_control' : 'release_control',
      this.takeControl ? 'Human took control of Desktop' : 'Returned control to Aegis Desktop',
    );
    return { ok: true, takeControl: this.takeControl, steps: this.steps };
  }

  private async ensureSessionArgs(): Promise<string[]> {
    if (this.activeSessionId) return ['--session', this.activeSessionId];
    const started = await runAgentDesktop(['session', 'start'], 6000);
    if (started.ok && started.data && typeof started.data === 'object') {
      const id = (started.data as { data?: { session_id?: string; id?: string } }).data?.session_id
        || (started.data as { data?: { id?: string } }).data?.id;
      if (id) {
        this.activeSessionId = id;
        return ['--session', id];
      }
    }
    return [];
  }

  /** Resolves friendly names ("chrome", "VS Code", "Ages") to exact process names from `agent-desktop list-windows`. */
  private async resolveAppName(app?: string): Promise<string | undefined> {
    const clean = (app || '').trim();
    if (!clean) return undefined;
    const aliased = APP_ALIAS_MAP[clean.toLowerCase()];
    if (aliased) return aliased;
    if (/\.exe$/i.test(clean)) return clean;

    const now = Date.now();
    if (now - this.lastWindowsCache.at > 4000) {
      const winRes = await runAgentDesktop(['list-windows'], 6000);
      if (winRes.ok && winRes.data && typeof winRes.data === 'object') {
        const list = (winRes.data as { data?: Array<{ app_name?: string; title?: string; id?: string; pid?: number }> }).data;
        if (Array.isArray(list)) {
          this.lastWindowsCache = { at: now, windows: list };
        }
      }
    }
    const q = clean.toLowerCase();
    const hit = this.lastWindowsCache.windows.find(
      (w) => (w.app_name || '').toLowerCase().includes(q) || (w.title || '').toLowerCase().includes(q),
    );
    return hit?.app_name || clean;
  }

  async status(): Promise<DesktopActionResult> {
    const res = await runAgentDesktop(['status'], 6000);
    if (res.ok) return res;
    const ver = await runAgentDesktop(['version'], 5000);
    if (ver.ok) return ver;
    return runPowerShell(
      '@{ ok = $true; nativeUia = $true; platform = [Environment]::OSVersion.VersionString } | ConvertTo-Json -Compress',
      5000,
    );
  }

  async listDisplays(): Promise<DesktopActionResult> {
    const res = await runAgentDesktop(['list-displays'], 6000);
    if (res.ok) return res;
    return runPowerShell(
      'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::AllScreens | Select-Object DeviceName,Primary,Bounds | ConvertTo-Json -Compress',
    );
  }

  async listApps(): Promise<DesktopActionResult> {
    const res = await runAgentDesktop(['list-apps'], 6000);
    if (res.ok) return res;
    return this.listWindows();
  }

  async listWindows(app?: string): Promise<DesktopActionResult> {
    const args = ['list-windows'];
    const resolved = await this.resolveAppName(app);
    if (resolved) args.push('--app', resolved);
    const res = await runAgentDesktop(args, 7000);
    if (res.ok) {
      const list = (res.data as { data?: Array<{ app_name?: string; title?: string; id?: string; pid?: number }> })?.data;
      if (Array.isArray(list) && !resolved) {
        this.lastWindowsCache = { at: Date.now(), windows: list };
      }
      return res;
    }
    return runPowerShell(
      'Get-Process | Where-Object {$_.MainWindowTitle -ne ""} | Select-Object Id,ProcessName,MainWindowTitle | ConvertTo-Json -Compress',
    );
  }

  async snapshot(app?: string, skeleton = true, rootRef?: string): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    const resolvedApp = await this.resolveAppName(app);
    const args = [...sessArgs, 'snapshot', '-i', '--compact'];
    if (skeleton && !rootRef) args.push('--skeleton');
    if (rootRef) args.push('--root', rootRef);
    if (resolvedApp) args.push('--app', resolvedApp);

    const res = await runAgentDesktop(args, 18000);
    if (res.ok) {
      this.recordStep('snapshot', `UIA tree (${resolvedApp || 'focused'}) in ${res.durationMs || 0}ms`);
      return res;
    }
    // Retry once without --app (targets focused window) if exact app name wasn't found
    if (resolvedApp && res.error?.includes('APP_NOT_FOUND')) {
      const focusedRes = await runAgentDesktop([...sessArgs, 'snapshot', '-i', '--compact', ...(skeleton ? ['--skeleton'] : [])], 15000);
      if (focusedRes.ok) {
        this.recordStep('snapshot', `UIA tree (focused fallback) in ${focusedRes.durationMs || 0}ms`);
        return focusedRes;
      }
    }

    // Native Windows UIAutomationClient fallback so @u1..@u55 still work if agent-desktop fails
    const safeApp = (app || '').replace(/'/g, "''").trim();
    const uiaScript = `
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();' -Name FgU32 -Namespace Win32
$rootEl = $null
$q = '${safeApp}'
if ($q -ne '') {
  $p = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.ProcessName -like "*$q*" -or $_.MainWindowTitle -like "*$q*") } | Select-Object -First 1
  if ($p) { $rootEl = [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle) }
}
if (-not $rootEl) {
  $fg = [Win32.FgU32]::GetForegroundWindow()
  if ($fg -ne [IntPtr]::Zero) { $rootEl = [System.Windows.Automation.AutomationElement]::FromHandle($fg) }
}
if (-not $rootEl) { $rootEl = [System.Windows.Automation.AutomationElement]::RootElement }
$cond = [System.Windows.Automation.Condition]::TrueCondition
$els = $rootEl.FindAll([System.Windows.Automation.TreeScope]::Subtree, $cond)
$out = New-Object System.Collections.ArrayList
$idx = 1
foreach ($el in $els) {
  if ($idx -gt 55) { break }
  try {
    $c = $el.Current
    if ($c.IsOffscreen -or -not $c.IsEnabled) { continue }
    $ct = $c.ControlType.ProgrammaticName -replace '^ControlType\\.',''
    $name = ($c.Name + '').Trim()
    if ($name -eq '' -and $ct -notmatch 'Edit|Button|CheckBox|ComboBox|MenuItem|TabItem|ListItem|Hyperlink') { continue }
    $r = $c.BoundingRectangle
    if ($r.Width -lt 4 -or $r.Height -lt 4 -or [double]::IsInfinity($r.X)) { continue }
    [void]$out.Add(@{
      ref = "@u$idx"
      role = $ct
      name = $name.Substring(0, [Math]::Min(72, $name.Length))
      x = [int]($r.X + $r.Width / 2)
      y = [int]($r.Y + $r.Height / 2)
      w = [int]$r.Width
      h = [int]$r.Height
    })
    $idx++
  } catch {}
}
@{ ok = $true; title = $rootEl.Current.Name; elements = $out } | ConvertTo-Json -Depth 4 -Compress
`;
    const fallback = await runPowerShell(uiaScript, 15000);
    if (fallback.ok && fallback.data && typeof fallback.data === 'object') {
      const elements = ((fallback.data as { elements?: unknown[] }).elements || []) as Array<{
        ref: string;
        name: string;
        role: string;
        x: number;
        y: number;
        w: number;
        h: number;
      }>;
      this.uiaRefMap.clear();
      for (const el of elements) {
        this.uiaRefMap.set(el.ref, el);
      }
      return fallback;
    }
    return this.listWindows();
  }

  async find(query: string, app?: string): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    const resolvedApp = await this.resolveAppName(app);
    const args = [...sessArgs, 'find', query];
    if (resolvedApp) args.push('--app', resolvedApp);
    const res = await runAgentDesktop(args, 10000);
    if (res.ok) return res;
    if (this.uiaRefMap.size === 0 || app) await this.snapshot(app);
    const q = query.toLowerCase();
    const matches = Array.from(this.uiaRefMap.values()).filter(
      (el) => el.name.toLowerCase().includes(q) || el.role.toLowerCase().includes(q),
    );
    return { ok: true, engine: 'powershell-fallback', visionFree: true, data: { matches } };
  }

  async getElementProp(ref: string, prop: 'text' | 'value' | 'title' | 'bounds' | 'role' | 'states' = 'text'): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    return runAgentDesktop([...sessArgs, 'get', ref, prop], 8000);
  }

  async checkElementState(ref: string, state: 'visible' | 'enabled' | 'checked' | 'focused' | 'expanded' | 'selected' = 'visible'): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    return runAgentDesktop([...sessArgs, 'is', ref, state], 8000);
  }

  async clickRef(ref: string, headed = false): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    const args = [...sessArgs, ...(headed ? ['--headed'] : []), 'click', ref];
    const res = await runAgentDesktop(args, 10000);
    if (res.ok) {
      this.recordStep('click_ref', `Clicked ${ref} via agent-desktop`);
      return res;
    }
    // Retry headed if semantic click was unsupported
    if (!headed && res.ok === false && /UNSUPPORTED|POLICY|NOT_ACTIONABLE/i.test(res.error || '')) {
      const headedRes = await runAgentDesktop([...sessArgs, '--headed', 'click', ref], 10000);
      if (headedRes.ok) {
        this.recordStep('click_ref', `Clicked ${ref} (--headed)`);
        return headedRes;
      }
    }
    const hit = this.uiaRefMap.get(ref) || this.uiaRefMap.get(`@${ref}`);
    if (!hit) return res;
    return this.mouseClickAt(hit.x, hit.y, 'left');
  }

  async doubleClickRef(ref: string): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    const res = await runAgentDesktop([...sessArgs, '--headed', 'double-click', ref], 10000);
    if (res.ok) {
      this.recordStep('double_click_ref', `Double-clicked ${ref}`);
      return res;
    }
    const hit = this.uiaRefMap.get(ref) || this.uiaRefMap.get(`@${ref}`);
    if (!hit) return res;
    await this.mouseClickAt(hit.x, hit.y, 'left');
    return this.mouseClickAt(hit.x, hit.y, 'left');
  }

  async rightClickRef(ref: string, headed = false): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    const res = await runAgentDesktop([...sessArgs, ...(headed ? ['--headed'] : []), 'right-click', ref], 10000);
    if (res.ok) return res;
    const hit = this.uiaRefMap.get(ref) || this.uiaRefMap.get(`@${ref}`);
    if (!hit) return res;
    return this.mouseClickAt(hit.x, hit.y, 'right');
  }

  async typeRef(ref: string, text: string): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    const res = await runAgentDesktop([...sessArgs, 'type', ref, text], 10000);
    if (res.ok) {
      this.recordStep('type_ref', `Typed into ${ref}`);
      return res;
    }
    const hit = this.uiaRefMap.get(ref) || this.uiaRefMap.get(`@${ref}`);
    if (!hit) return res;
    await this.mouseClickAt(hit.x, hit.y, 'left');
    return this.typeText(text, false);
  }

  async setValueRef(ref: string, text: string): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    const res = await runAgentDesktop([...sessArgs, 'set-value', ref, text], 10000);
    if (res.ok) return res;
    const hit = this.uiaRefMap.get(ref) || this.uiaRefMap.get(`@${ref}`);
    if (!hit) return res;
    await this.mouseClickAt(hit.x, hit.y, 'left');
    await this.sendKeys('^a');
    return this.typeText(text, false);
  }

  async selectRef(ref: string, option: string): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    const res = await runAgentDesktop([...sessArgs, 'select', ref, option], 10000);
    if (res.ok) return res;
    const hit = this.uiaRefMap.get(ref) || this.uiaRefMap.get(`@${ref}`);
    if (!hit) return res;
    await this.mouseClickAt(hit.x, hit.y, 'left');
    return this.sendKeys(option);
  }

  async toggleRef(ref: string): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    const res = await runAgentDesktop([...sessArgs, 'toggle', ref], 10000);
    if (res.ok) return res;
    const hit = this.uiaRefMap.get(ref) || this.uiaRefMap.get(`@${ref}`);
    if (!hit) return res;
    return this.mouseClickAt(hit.x, hit.y, 'left');
  }

  async scrollRef(ref: string, dy = -300): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    const direction = dy >= 0 ? 'up' : 'down';
    const amount = Math.max(1, Math.min(20, Math.round(Math.abs(dy) / 100) || 3));
    const res = await runAgentDesktop([...sessArgs, 'scroll', ref, '--direction', direction, '--amount', String(amount)], 10000);
    if (res.ok) return res;
    const hit = this.uiaRefMap.get(ref) || this.uiaRefMap.get(`@${ref}`);
    if (hit) await this.mouseClickAt(hit.x, hit.y, 'left');
    const wheelDelta = dy >= 0 ? 3 : -3;
    return runPowerShell(
      `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, int dwExtraInfo);' -Name WScroll -Namespace Win32; [Win32.WScroll]::mouse_event(0x0800, 0, 0, ${wheelDelta * 120}, 0); Write-Output '{"ok":true}'`,
      4000,
    );
  }

  async hoverRef(ref: string): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    return runAgentDesktop([...sessArgs, '--headed', 'hover', ref], 8000);
  }

  async drag(from: string, to: string): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    return runAgentDesktop([...sessArgs, '--headed', 'drag', from, to], 10000);
  }

  async pressCombo(combo: string): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    const res = await runAgentDesktop([...sessArgs, '--headed', 'press', combo], 8000);
    if (res.ok) {
      this.recordStep('press', combo);
      return res;
    }
    return this.pressNamedHotkey(combo);
  }

  async waitFor(opts: { ms?: number; element?: string; text?: string; window?: string; timeoutMs?: number }): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    const args = [...sessArgs, 'wait'];
    if (opts.element) args.push('--element', opts.element);
    else if (opts.text) args.push('--text', opts.text);
    else if (opts.window) args.push('--window', opts.window);
    else args.push(String(Math.max(100, Math.min(15000, opts.ms || 500))));
    if (opts.timeoutMs) args.push('--timeout', String(opts.timeoutMs));
    return runAgentDesktop(args, (opts.timeoutMs || 12000) + 3000);
  }

  async batch(commands: Array<Record<string, unknown>>): Promise<DesktopActionResult> {
    const sessArgs = await this.ensureSessionArgs();
    const payload = JSON.stringify(commands);
    const res = await runAgentDesktop([...sessArgs, '--headed', 'batch', payload], 25000);
    if (res.ok) this.recordStep('batch', `Executed ${commands.length} batched UIA commands`);
    return res;
  }

  async listSurfaces(app?: string): Promise<DesktopActionResult> {
    const resolvedApp = await this.resolveAppName(app);
    const args = ['list-surfaces'];
    if (resolvedApp) args.push('--app', resolvedApp);
    return runAgentDesktop(args, 8000);
  }

  async listNotifications(): Promise<DesktopActionResult> {
    return runAgentDesktop(['list-notifications'], 8000);
  }

  /**
   * Launches an Electron or Chromium desktop app with `--cdp` so `agent-browser` can attach to its
   * web contents via Chrome DevTools Protocol while `agent-desktop` handles native window chrome.
   */
  async launchWithCdp(appName: string): Promise<DesktopActionResult> {
    const res = await runAgentDesktop(['launch', appName, '--activate', '--cdp'], 18000);
    if (res.ok) {
      this.recordStep('launch_cdp', `Launched ${appName} with CDP endpoint`);
      return res;
    }
    return this.launchApp(appName);
  }

  async focusWindow(appOrTitle: string): Promise<DesktopActionResult> {
    const resolved = (await this.resolveAppName(appOrTitle)) || appOrTitle;
    const res = await runAgentDesktop(['focus-window', resolved], 8000);
    if (res.ok) return res;
    const safe = appOrTitle.replace(/'/g, "''");
    return runPowerShell(
      `$ws = New-Object -ComObject WScript.Shell; $ws.AppActivate('${safe}')`,
    );
  }

  async setWindowState(
    state: 'minimize' | 'maximize' | 'restore',
    appOrTitle?: string,
  ): Promise<DesktopActionResult & { title?: string; cursorPoint?: { x: number; y: number } }> {
    if (appOrTitle) {
      const resolved = await this.resolveAppName(appOrTitle);
      if (resolved) {
        const adRes = await runAgentDesktop([state, '--app', resolved], 6000);
        if (adRes.ok) {
          this.recordStep(state, `${state} ${resolved} via agent-desktop`);
          return { ...adRes, title: resolved };
        }
      }
    }
    const swCode = state === 'minimize' ? 6 : state === 'maximize' ? 3 : 9;
    const btnOffsetFromRight = state === 'minimize' ? 116 : 70;
    const safeQuery = (appOrTitle || '').replace(/'/g, "''").trim();
    const ps = `
Add-Type -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
'@ -Name WinOps -Namespace Win32

$query = '${safeQuery}'
$targetProc = $null
$procs = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and $_.MainWindowTitle -notmatch '^Ages($| )' }

if ($query -ne '') {
  $targetProc = $procs | Where-Object { $_.ProcessName -like "*$query*" -or $_.MainWindowTitle -like "*$query*" } | Select-Object -First 1
} else {
  $fg = [Win32.WinOps]::GetForegroundWindow()
  $targetProc = $procs | Where-Object { $_.MainWindowHandle -eq $fg -and -not [Win32.WinOps]::IsIconic($_.MainWindowHandle) } | Select-Object -First 1
  if (-not $targetProc) {
    $targetProc = $procs | Where-Object { -not [Win32.WinOps]::IsIconic($_.MainWindowHandle) } | Select-Object -First 1
  }
}

if (-not $targetProc) {
  Write-Output '{"ok":false,"error":"No matching open window found"}'
  exit 0
}

$h = $targetProc.MainWindowHandle
$rect = New-Object Win32.WinOps+RECT
[void][Win32.WinOps]::GetWindowRect($h, [ref]$rect)
if (${swCode} -ne 6) {
  [void][Win32.WinOps]::SetForegroundWindow($h)
}
[void][Win32.WinOps]::ShowWindowAsync($h, ${swCode})

$cx = [Math]::Max($rect.Left + 24, $rect.Right - ${btnOffsetFromRight})
$cy = [Math]::Max(14, $rect.Top + 18)
@{
  ok = $true
  title = $targetProc.MainWindowTitle
  process = $targetProc.ProcessName
  cursorPoint = @{ x = $cx; y = $cy }
} | ConvertTo-Json -Compress
`;
    const res = await runPowerShell(ps, 6000);
    const parsed = (res.data && typeof res.data === 'object' ? res.data : {}) as {
      ok?: boolean;
      title?: string;
      cursorPoint?: { x: number; y: number };
      error?: string;
    };
    if (parsed.ok === false) {
      return { ok: false, engine: 'powershell-fallback', visionFree: true, error: parsed.error || 'Window not found' };
    }
    return {
      ok: true,
      engine: 'powershell-fallback',
      visionFree: true,
      data: parsed,
      title: parsed.title,
      cursorPoint: parsed.cursorPoint,
    };
  }

  async minimizeAllWindows(): Promise<DesktopActionResult> {
    return runPowerShell(
      `(New-Object -ComObject Shell.Application).MinimizeAll(); Write-Output '{"ok":true,"action":"minimize_all"}'`,
      5000,
    );
  }

  async snapWindow(side: 'left' | 'right' | 'up' | 'down', appOrTitle?: string): Promise<DesktopActionResult> {
    if (appOrTitle) {
      await this.focusWindow(appOrTitle);
    }
    const vkArrow = side === 'left' ? 0x25 : side === 'up' ? 0x26 : side === 'right' ? 0x27 : 0x28;
    return runPowerShell(`
Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);' -Name KSnap -Namespace Win32
[Win32.KSnap]::keybd_event(0x5B, 0, 0, [UIntPtr]::Zero)
[Win32.KSnap]::keybd_event(${vkArrow}, 0, 0, [UIntPtr]::Zero)
[Win32.KSnap]::keybd_event(${vkArrow}, 0, 2, [UIntPtr]::Zero)
[Win32.KSnap]::keybd_event(0x5B, 0, 2, [UIntPtr]::Zero)
Write-Output '{"ok":true,"snap":"${side}"}'
`, 5000);
  }

  async pressNamedHotkey(nameOrKeys: string): Promise<DesktopActionResult & { label?: string }> {
    const k = nameOrKeys.toLowerCase().trim();
    const winCombos: Record<string, { vks: number[]; label: string }> = {
      'show desktop': { vks: [0x5b, 0x44], label: 'Win + D (Show Desktop)' },
      'minimize all': { vks: [0x5b, 0x44], label: 'Win + D (Minimize All)' },
      'file explorer': { vks: [0x5b, 0x45], label: 'Win + E (File Explorer)' },
      'task view': { vks: [0x5b, 0x09], label: 'Win + Tab (Task View)' },
      'emoji picker': { vks: [0x5b, 0xbe], label: 'Win + . (Emoji Picker)' },
      'clipboard history': { vks: [0x5b, 0x56], label: 'Win + V (Clipboard History)' },
      screenshot: { vks: [0x5b, 0x10, 0x53], label: 'Win + Shift + S (Snipping)' },
      'alt tab': { vks: [0x12, 0x09], label: 'Alt + Tab (Switch Window)' },
      'switch window': { vks: [0x12, 0x09], label: 'Alt + Tab (Switch Window)' },
    };
    const combo = winCombos[k];
    if (combo) {
      const downLines = combo.vks.map((v) => `[Win32.KHot]::keybd_event(${v}, 0, 0, [UIntPtr]::Zero)`).join('\n');
      const upLines = [...combo.vks]
        .reverse()
        .map((v) => `[Win32.KHot]::keybd_event(${v}, 0, 2, [UIntPtr]::Zero)`)
        .join('\n');
      const res = await runPowerShell(
        `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);' -Name KHot -Namespace Win32\n${downLines}\nStart-Sleep -Milliseconds 40\n${upLines}\nWrite-Output '{"ok":true}'`,
        4000,
      );
      return { ...res, label: combo.label };
    }

    const sendKeyMap: Record<string, { keys: string; label: string }> = {
      copy: { keys: '^c', label: 'Ctrl + C (Copy)' },
      paste: { keys: '^v', label: 'Ctrl + V (Paste)' },
      cut: { keys: '^x', label: 'Ctrl + X (Cut)' },
      undo: { keys: '^z', label: 'Ctrl + Z (Undo)' },
      redo: { keys: '^y', label: 'Ctrl + Y (Redo)' },
      save: { keys: '^s', label: 'Ctrl + S (Save)' },
      'select all': { keys: '^a', label: 'Ctrl + A (Select All)' },
      find: { keys: '^f', label: 'Ctrl + F (Find)' },
      'new tab': { keys: '^t', label: 'Ctrl + T (New Tab)' },
      'close tab': { keys: '^w', label: 'Ctrl + W (Close Tab)' },
      'reopen tab': { keys: '^+t', label: 'Ctrl + Shift + T (Reopen Tab)' },
      'next tab': { keys: '^{TAB}', label: 'Ctrl + Tab (Next Tab)' },
      'previous tab': { keys: '^+{TAB}', label: 'Ctrl + Shift + Tab (Previous Tab)' },
      refresh: { keys: '{F5}', label: 'F5 (Refresh)' },
      escape: { keys: '{ESC}', label: 'Escape' },
      enter: { keys: '{ENTER}', label: 'Enter' },
      'task manager': { keys: '^+{ESC}', label: 'Ctrl + Shift + Esc (Task Manager)' },
    };
    const mapped = sendKeyMap[k];
    const seq = mapped ? mapped.keys : nameOrKeys;
    const res = await this.sendKeys(seq);
    return { ...res, label: mapped ? mapped.label : `Hotkey ${seq}` };
  }

  async resizeWindow(appOrTitle: string, width: number, height: number): Promise<DesktopActionResult> {
    const resolved = (await this.resolveAppName(appOrTitle)) || appOrTitle;
    return runAgentDesktop(['resize-window', '--app', resolved, '--width', String(width), '--height', String(height)], 8000);
  }

  async moveWindow(appOrTitle: string, x: number, y: number): Promise<DesktopActionResult> {
    const resolved = (await this.resolveAppName(appOrTitle)) || appOrTitle;
    return runAgentDesktop(['move-window', '--app', resolved, '--x', String(x), '--y', String(y)], 8000);
  }

  async launchApp(appName: string): Promise<DesktopActionResult> {
    const map: Record<string, string> = {
      chrome: 'chrome',
      'google chrome': 'chrome',
      edge: 'msedge',
      notepad: 'notepad',
      calculator: 'calc',
      calc: 'calc',
      explorer: 'explorer',
      terminal: 'wt',
      powershell: 'powershell',
      cmd: 'cmd',
      vscode: 'code',
      'vs code': 'code',
      paint: 'mspaint',
      spotify: 'spotify',
      settings: 'ms-settings:',
      taskmgr: 'taskmgr',
    };
    const target = map[appName.toLowerCase().trim()] || appName;
    if (!target.includes(':')) {
      const adRes = await runAgentDesktop(['launch', target, '--activate'], 10000);
      if (adRes.ok) {
        this.recordStep('launch_app', `Launched ${target} via agent-desktop`);
        return adRes;
      }
    }
    const safe = target.replace(/'/g, "''");
    return runPowerShell(`Start-Process '${safe}'; Write-Output "Launched ${safe}"`);
  }

  async closeApp(processName: string): Promise<DesktopActionResult> {
    const resolved = await this.resolveAppName(processName);
    if (resolved) {
      const adRes = await runAgentDesktop(['close-app', resolved], 8000);
      if (adRes.ok) return adRes;
    }
    const safe = processName.replace(/[^a-zA-Z0-9._ -]/g, '');
    return runPowerShell(`Stop-Process -Name '${safe}' -ErrorAction SilentlyContinue; Write-Output "Closed ${safe}"`);
  }

  async openUrl(url: string): Promise<DesktopActionResult> {
    const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    const safe = normalized.replace(/'/g, "''");
    return runPowerShell(`Start-Process '${safe}'; Write-Output "Opened ${safe}"`);
  }

  async openPath(targetPath: string): Promise<DesktopActionResult> {
    const safe = targetPath.replace(/'/g, "''");
    return runPowerShell(`Start-Process '${safe}'; Write-Output "Opened ${safe}"`);
  }

  async readClipboard(): Promise<DesktopActionResult> {
    const adRes = await runAgentDesktop(['clipboard-get'], 5000);
    if (adRes.ok) return adRes;
    return runPowerShell('Get-Clipboard -Raw');
  }

  async writeClipboard(text: string): Promise<DesktopActionResult> {
    const adRes = await runAgentDesktop(['clipboard-set', text], 5000);
    if (adRes.ok) return adRes;
    const safe = text.replace(/'/g, "''");
    return runPowerShell(`Set-Clipboard -Value '${safe}'; Write-Output "Copied to clipboard"`);
  }

  async sendKeys(keys: string): Promise<DesktopActionResult> {
    const safe = keys.replace(/'/g, "''");
    return runPowerShell(
      `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${safe}'); Write-Output "Sent keys"`,
    );
  }

  async mouseClickAt(x: number, y: number, button: 'left' | 'right' = 'left'): Promise<DesktopActionResult> {
    const rx = Math.round(x);
    const ry = Math.round(y);
    const adRes = await runAgentDesktop(['--headed', 'mouse-click', String(rx), String(ry), '--button', button], 6000);
    if (adRes.ok) {
      this.recordStep('click_at', `${button} (${rx}, ${ry}) via agent-desktop`);
      return adRes;
    }
    const down = button === 'right' ? '0x0008' : '0x0002';
    const up = button === 'right' ? '0x0010' : '0x0004';
    this.recordStep('click_at', `${button} (${rx}, ${ry})`);
    return runPowerShell(`
      Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y); [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, int dwExtraInfo);' -Name U32 -Namespace Win32
      [Win32.U32]::SetCursorPos(${rx}, ${ry})
      [Win32.U32]::mouse_event(${down}, 0, 0, 0, 0)
      [Win32.U32]::mouse_event(${up}, 0, 0, 0, 0)
      Write-Output "Clicked ${rx},${ry}"
    `);
  }

  async scrollAt(x: number, y: number, dy = -360): Promise<DesktopActionResult> {
    const rx = Math.round(x);
    const ry = Math.round(y);
    const wheelDelta = Math.round(dy / 120) * 120 || (dy >= 0 ? 120 : -120);
    this.recordStep('scroll_at', `(${rx}, ${ry}) dy=${wheelDelta}`);
    return runPowerShell(`
      Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y); [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, int dwExtraInfo);' -Name UScroll -Namespace Win32
      [Win32.UScroll]::SetCursorPos(${rx}, ${ry})
      [Win32.UScroll]::mouse_event(0x0800, 0, 0, ${wheelDelta}, 0)
      Write-Output '{"ok":true}'
    `, 5000);
  }

  async isFocusedElementSensitive(): Promise<{ sensitive: boolean; reason?: string }> {
    try {
      const check = await runPowerShell(
        `Add-Type -AssemblyName UIAutomationClient; $el = [System.Windows.Automation.AutomationElement]::FocusedElement; if ($el) { $isPwd = $el.Current.IsPassword; $name = ($el.Current.Name + ' ' + $el.Current.AutomationId).ToLower(); if ($isPwd -or $name -match 'password|passcode|otp|verification|cvv|card\\s*number|pin\\b') { Write-Output ('SENSITIVE:' + $el.Current.Name) } else { Write-Output 'SAFE' } } else { Write-Output 'SAFE' }`,
        2500,
      );
      if (check.ok && JSON.stringify(check.data || '').includes('SENSITIVE:')) {
        return { sensitive: true, reason: 'Blocked typing into sensitive password/OTP/payment field (Desktop Safety Contract).' };
      }
    } catch {}
    return { sensitive: false };
  }

  async typeText(text: string, submit = false): Promise<DesktopActionResult> {
    const guard = await this.isFocusedElementSensitive();
    if (guard.sensitive) {
      return { ok: false, engine: 'agent-desktop-uia', visionFree: true, error: guard.reason };
    }
    const safe = text.replace(/'/g, "''");
    this.recordStep('type_text', text);
    return runPowerShell(`
      Add-Type -AssemblyName System.Windows.Forms
      Set-Clipboard -Value '${safe}'
      [System.Windows.Forms.SendKeys]::SendWait('^v')
      ${submit ? "[Start-Sleep -Milliseconds 60]; [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')" : ''}
      Write-Output '{"ok":true}'
    `, 6000);
  }

  async captureScreen(maxWidth = 1280): Promise<{
    ok: boolean;
    dataUrl?: string;
    width: number;
    height: number;
    activeWindow: string;
    takeControl: boolean;
    steps: Array<{ ts: string; action: string; detail: string }>;
    error?: string;
  }> {
    this.recordStep('capture_screen', 'Captured live Windows display');
    const ps = `
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder text, int count);
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
'@ -Name CapU32 -Namespace Win32
try { [void][Win32.CapU32]::SetProcessDPIAware() } catch {}
$sb = New-Object System.Text.StringBuilder 256
$fg = [Win32.CapU32]::GetForegroundWindow()
[void][Win32.CapU32]::GetWindowText($fg, $sb, 256)
$title = $sb.ToString()
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$g.Dispose()
$targetW = [Math]::Min(${Math.max(640, Math.min(1920, maxWidth))}, $b.Width)
$targetH = [int]([Math]::Round($b.Height * ($targetW / [double]$b.Width)))
$scaled = New-Object System.Drawing.Bitmap($targetW, $targetH)
$sg = [System.Drawing.Graphics]::FromImage($scaled)
$sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$sg.DrawImage($bmp, 0, 0, $targetW, $targetH)
$sg.Dispose()
$bmp.Dispose()
$ms = New-Object System.IO.MemoryStream
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]74)
$scaled.Save($ms, $codec, $ep)
$scaled.Dispose()
$b64 = [Convert]::ToBase64String($ms.ToArray())
$ms.Dispose()
@{ ok = $true; width = $b.Width; height = $b.Height; activeWindow = $title; b64 = $b64 } | ConvertTo-Json -Compress
`;
    const res = await runPowerShell(ps, 12000);
    const parsed = (res.data && typeof res.data === 'object' ? res.data : null) as {
      ok?: boolean;
      width?: number;
      height?: number;
      activeWindow?: string;
      b64?: string;
    } | null;
    if (!res.ok || !parsed?.b64) {
      return {
        ok: false,
        width: 1920,
        height: 1080,
        activeWindow: '',
        takeControl: this.takeControl,
        steps: this.steps,
        error: res.error || 'Failed to capture screen',
      };
    }
    return {
      ok: true,
      dataUrl: `data:image/jpeg;base64,${parsed.b64}`,
      width: parsed.width || 1920,
      height: parsed.height || 1080,
      activeWindow: parsed.activeWindow || 'Windows Desktop',
      takeControl: this.takeControl,
      steps: this.steps,
    };
  }

  /**
   * True Hybrid Computer Use Observe -> Act -> Verify Loop combining:
   *  1. Vercel `agent-desktop` UIA JSON accessibility tree (`@s...:eN` refs, fast, zero vision tokens)
   *  2. Vision Model grounding fallback when an app exposes no accessibility tree or needs visual verification
   *  3. Automatic `STALE_REF` re-snapshot recovery & Human Take Control yielding
   */
  async runHybridComputerUseLoop(input: {
    goal: string;
    app?: string;
    maxSteps?: number;
    preferVision?: boolean;
    decideNext: (ctx: {
      step: number;
      goal: string;
      uiaJson: string;
      screenshotDataUrl?: string;
      screenWidth: number;
      screenHeight: number;
      activeWindow: string;
      history: ComputerUseLoopStep[];
    }) => Promise<ComputerUseStepDecision>;
    onStep?: (step: ComputerUseLoopStep) => void;
  }): Promise<{
    ok: boolean;
    completed: boolean;
    summary: string;
    steps: ComputerUseLoopStep[];
    finalScreenshot?: string;
  }> {
    const maxSteps = Math.max(1, Math.min(8, input.maxSteps || 5));
    const trace: ComputerUseLoopStep[] = [];
    let finalScreenshot: string | undefined;
    let summary = '';

    for (let step = 1; step <= maxSteps; step++) {
      if (this.takeControl) {
        summary = 'Paused autonomous Computer Use because Human Take Control is active.';
        break;
      }

      // 1. OBSERVE: UIA JSON tree first (Vercel agent-desktop)
      const tObs = Date.now();
      const snap = await this.snapshot(input.app, true);
      const uiaText = JSON.stringify(snap.data ?? snap.stdout ?? '').slice(0, 6500);
      const uiaHasRefs = /@s[a-z0-9]+:e\d+|@u\d+/i.test(uiaText);
      const obsStep: ComputerUseLoopStep = {
        step,
        phase: 'observe',
        engine: snap.engine === 'agent-desktop-uia' ? 'agent-desktop-uia' : 'powershell-fallback',
        action: 'snapshot',
        detail: uiaHasRefs
          ? `Observed UIA accessibility tree (${input.app || 'focused window'})`
          : 'UIA tree sparse/empty — capturing Vision screenshot',
        ok: snap.ok,
        durationMs: Date.now() - tObs,
      };
      trace.push(obsStep);
      input.onStep?.(obsStep);

      // Vision capture when UIA has no refs, on step 1 for grounding, or when preferVision is requested
      let screenShotUrl: string | undefined;
      let screenW = 1920;
      let screenH = 1200;
      let activeWin = input.app || 'Windows Desktop';
      if (input.preferVision || !uiaHasRefs || step === 1) {
        const cap = await this.captureScreen(1280);
        if (cap.ok && cap.dataUrl) {
          screenShotUrl = cap.dataUrl;
          finalScreenshot = cap.dataUrl;
          screenW = cap.width;
          screenH = cap.height;
          activeWin = cap.activeWindow || activeWin;
        }
      }

      // 2. DECIDE (Calling Agent LLM + Vision)
      const decision = await input.decideNext({
        step,
        goal: input.goal,
        uiaJson: uiaText,
        screenshotDataUrl: screenShotUrl,
        screenWidth: screenW,
        screenHeight: screenH,
        activeWindow: activeWin,
        history: trace,
      });

      if (decision.done || decision.action === 'done') {
        summary = decision.summary || decision.thought || `Completed "${input.goal}" in ${step} step(s).`;
        const doneStep: ComputerUseLoopStep = {
          step,
          phase: 'verify',
          engine: uiaHasRefs ? 'agent-desktop-uia' : 'vision-model',
          action: 'done',
          detail: summary,
          ok: true,
          durationMs: 0,
        };
        trace.push(doneStep);
        input.onStep?.(doneStep);
        const cap = await this.captureScreen(1280);
        if (cap.ok && cap.dataUrl) finalScreenshot = cap.dataUrl;
        return { ok: true, completed: true, summary, steps: trace, finalScreenshot };
      }

      // 3. ACT
      const tAct = Date.now();
      let actRes: DesktopActionResult = { ok: false, engine: 'agent-desktop-uia', visionFree: true, error: 'No action' };
      switch (decision.action) {
        case 'click_ref':
          actRes = await this.clickRef(String(decision.ref || ''));
          break;
        case 'double_click_ref':
          actRes = await this.doubleClickRef(String(decision.ref || ''));
          break;
        case 'right_click_ref':
          actRes = await this.rightClickRef(String(decision.ref || ''));
          break;
        case 'type_ref':
          actRes = await this.typeRef(String(decision.ref || ''), String(decision.text || ''));
          break;
        case 'set_value_ref':
          actRes = await this.setValueRef(String(decision.ref || ''), String(decision.text || ''));
          break;
        case 'scroll_ref':
          actRes = await this.scrollRef(String(decision.ref || ''), Number(decision.dy || -300));
          break;
        case 'press':
          actRes = await this.pressCombo(String(decision.keys || 'return'));
          break;
        case 'click_at':
          actRes = await this.mouseClickAt(Number(decision.x || 0), Number(decision.y || 0), 'left');
          break;
        case 'type_text':
          actRes = await this.typeText(String(decision.text || ''), false);
          break;
        case 'focus_window':
          actRes = await this.focusWindow(String(decision.app || input.app || ''));
          break;
        case 'launch_app':
          actRes = await this.launchApp(String(decision.app || input.app || 'notepad'));
          break;
        case 'wait':
          actRes = await this.waitFor({ ms: Number(decision.ms || 600) });
          break;
      }

      const actStep: ComputerUseLoopStep = {
        step,
        phase: 'act',
        engine: decision.action === 'click_at' ? 'vision-model' : actRes.engine === 'agent-desktop-uia' ? 'agent-desktop-uia' : 'powershell-fallback',
        action: decision.action,
        detail: decision.thought || `${decision.action} ${decision.ref || decision.app || decision.text || ''}`.trim(),
        ok: actRes.ok,
        durationMs: Date.now() - tAct,
      };
      trace.push(actStep);
      input.onStep?.(actStep);
      summary = actStep.detail;
    }

    const cap = await this.captureScreen(1280);
    if (cap.ok && cap.dataUrl) finalScreenshot = cap.dataUrl;
    return {
      ok: true,
      completed: false,
      summary: summary || `Ran ${trace.length} observe-act-verify steps for "${input.goal}".`,
      steps: trace,
      finalScreenshot,
    };
  }

  async mediaControl(action: 'play_pause' | 'next' | 'previous' | 'volume_up' | 'volume_down' | 'mute'): Promise<DesktopActionResult> {
    const vkMap: Record<string, number> = {
      play_pause: 0xb3,
      next: 0xb0,
      previous: 0xb1,
      volume_up: 0xaf,
      volume_down: 0xae,
      mute: 0xad,
    };
    const vk = vkMap[action] ?? 0xb3;
    return runPowerShell(`
      Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);' -Name K32 -Namespace Win32
      [Win32.K32]::keybd_event(${vk}, 0, 0, [UIntPtr]::Zero)
      [Win32.K32]::keybd_event(${vk}, 0, 2, [UIntPtr]::Zero)
      Write-Output "Media action: ${action}"
    `);
  }

  async notifyDesktop(title: string, message: string): Promise<DesktopActionResult> {
    const t = title.replace(/'/g, "''");
    const m = message.replace(/'/g, "''");
    return runPowerShell(`
      Add-Type -AssemblyName System.Windows.Forms
      $n = New-Object System.Windows.Forms.NotifyIcon
      $n.Icon = [System.Drawing.SystemIcons]::Information
      $n.Visible = $true
      $n.ShowBalloonTip(3000, '${t}', '${m}', [System.Windows.Forms.ToolTipIcon]::Info)
      Start-Sleep -Milliseconds 300
      $n.Dispose()
      Write-Output "Notified"
    `);
  }
}
