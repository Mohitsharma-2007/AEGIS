import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface Win32ActionResult {
  ok: boolean;
  action: string;
  reply: string;
  data?: unknown;
  cursorPoint?: { x: number; y: number };
  error?: string;
}

async function runPs(script: string, timeout = 12000): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout, windowsHide: true, maxBuffer: 6 * 1024 * 1024 },
    );
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    return {
      ok: false,
      stdout: '',
      stderr: err instanceof Error ? err.message : String(err),
    };
  }
}

function parseJsonSafe<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Comprehensive Windows Native Tools, 32-bit (SysWOW64) Utilities, MMC Snap-ins,
 * Control Panel Applets, and ms-settings: Deep Links Catalog.
 */
export interface NativeToolEntry {
  key: string;
  label: string;
  command: string;
  is32Bit?: boolean;
  requiresApproval?: boolean;
  category: 'native_app' | 'win32_tool' | 'sys_admin' | 'settings_uri';
}

const SYSWOW64 = 'C:\\Windows\\SysWOW64';

export const WINDOWS_NATIVE_TOOLS: NativeToolEntry[] = [
  // Native Windows Applications
  { key: 'notepad', label: 'Notepad', command: 'notepad.exe', category: 'native_app' },
  { key: 'calculator', label: 'Calculator', command: 'calc.exe', category: 'native_app' },
  { key: 'calc', label: 'Calculator', command: 'calc.exe', category: 'native_app' },
  { key: 'paint', label: 'Paint', command: 'mspaint.exe', category: 'native_app' },
  { key: 'mspaint', label: 'Paint', command: 'mspaint.exe', category: 'native_app' },
  { key: 'snipping tool', label: 'Snipping Tool', command: 'ms-screenclip:', category: 'native_app' },
  { key: 'screenshot tool', label: 'Snipping Tool', command: 'ms-screenclip:', category: 'native_app' },
  { key: 'file explorer', label: 'File Explorer', command: 'explorer.exe', category: 'native_app' },
  { key: 'explorer', label: 'File Explorer', command: 'explorer.exe', category: 'native_app' },
  { key: 'terminal', label: 'Windows Terminal', command: 'wt.exe', category: 'native_app' },
  { key: 'windows terminal', label: 'Windows Terminal', command: 'wt.exe', category: 'native_app' },
  { key: 'powershell', label: 'Windows PowerShell', command: 'powershell.exe', category: 'native_app' },
  { key: 'command prompt', label: 'Command Prompt', command: 'cmd.exe', category: 'native_app' },
  { key: 'cmd', label: 'Command Prompt', command: 'cmd.exe', category: 'native_app' },
  { key: 'clock', label: 'Windows Clock & Alarms', command: 'ms-clock:', category: 'native_app' },
  { key: 'alarms', label: 'Windows Clock & Alarms', command: 'ms-clock:', category: 'native_app' },
  { key: 'camera', label: 'Windows Camera', command: 'microsoft.windows.camera:', category: 'native_app' },
  { key: 'photos', label: 'Microsoft Photos', command: 'ms-photos:', category: 'native_app' },
  { key: 'microsoft store', label: 'Microsoft Store', command: 'ms-windows-store:', category: 'native_app' },
  { key: 'store', label: 'Microsoft Store', command: 'ms-windows-store:', category: 'native_app' },
  { key: 'windows security', label: 'Windows Security', command: 'windowsdefender:', category: 'native_app' },
  { key: 'defender', label: 'Windows Security', command: 'windowsdefender:', category: 'native_app' },
  { key: 'voice recorder', label: 'Sound Recorder', command: 'ms-callrecording:', category: 'native_app' },
  { key: 'wordpad', label: 'WordPad', command: 'write.exe', category: 'native_app' },

  // Windows System & Admin Tools (MMC / Control Panel / Diagnostics)
  { key: 'task manager', label: 'Task Manager', command: 'taskmgr.exe', category: 'sys_admin' },
  { key: 'taskmgr', label: 'Task Manager', command: 'taskmgr.exe', category: 'sys_admin' },
  { key: 'resource monitor', label: 'Resource Monitor', command: 'resmon.exe', category: 'sys_admin' },
  { key: 'resmon', label: 'Resource Monitor', command: 'resmon.exe', category: 'sys_admin' },
  { key: 'performance monitor', label: 'Performance Monitor', command: 'perfmon.exe', category: 'sys_admin' },
  { key: 'perfmon', label: 'Performance Monitor', command: 'perfmon.exe', category: 'sys_admin' },
  { key: 'system information', label: 'System Information (msinfo32)', command: 'msinfo32.exe', category: 'sys_admin' },
  { key: 'msinfo32', label: 'System Information (msinfo32)', command: 'msinfo32.exe', category: 'sys_admin' },
  { key: 'dxdiag', label: 'DirectX Diagnostic Tool', command: 'dxdiag.exe', category: 'sys_admin' },
  { key: 'directx diagnostic', label: 'DirectX Diagnostic Tool', command: 'dxdiag.exe', category: 'sys_admin' },
  { key: 'device manager', label: 'Device Manager', command: 'devmgmt.msc', category: 'sys_admin' },
  { key: 'disk management', label: 'Disk Management', command: 'diskmgmt.msc', category: 'sys_admin' },
  { key: 'event viewer', label: 'Event Viewer', command: 'eventvwr.msc', category: 'sys_admin' },
  { key: 'services', label: 'Windows Services', command: 'services.msc', category: 'sys_admin' },
  { key: 'computer management', label: 'Computer Management', command: 'compmgmt.msc', category: 'sys_admin' },
  { key: 'group policy', label: 'Local Group Policy Editor', command: 'gpedit.msc', category: 'sys_admin' },
  { key: 'security policy', label: 'Local Security Policy', command: 'secpol.msc', category: 'sys_admin' },
  { key: 'certificates', label: 'Certificate Manager', command: 'certmgr.msc', category: 'sys_admin' },
  { key: 'registry editor', label: 'Registry Editor', command: 'regedit.exe', requiresApproval: true, category: 'sys_admin' },
  { key: 'regedit', label: 'Registry Editor', command: 'regedit.exe', requiresApproval: true, category: 'sys_admin' },
  { key: 'system configuration', label: 'System Configuration (msconfig)', command: 'msconfig.exe', category: 'sys_admin' },
  { key: 'msconfig', label: 'System Configuration (msconfig)', command: 'msconfig.exe', category: 'sys_admin' },
  { key: 'control panel', label: 'Control Panel', command: 'control.exe', category: 'sys_admin' },
  { key: 'programs and features', label: 'Programs & Features', command: 'appwiz.cpl', category: 'sys_admin' },
  { key: 'network connections', label: 'Network Connections', command: 'ncpa.cpl', category: 'sys_admin' },
  { key: 'sound settings', label: 'Classic Sound Panel', command: 'mmsys.cpl', category: 'sys_admin' },
  { key: 'power options', label: 'Power Options', command: 'powercfg.cpl', category: 'sys_admin' },
  { key: 'system properties', label: 'System Properties', command: 'sysdm.cpl', category: 'sys_admin' },
  { key: 'firewall', label: 'Windows Defender Firewall', command: 'firewall.cpl', category: 'sys_admin' },
  { key: 'disk cleanup', label: 'Disk Cleanup', command: 'cleanmgr.exe', category: 'sys_admin' },
  { key: 'defragment', label: 'Optimize Drives', command: 'dfrgui.exe', category: 'sys_admin' },
  { key: 'character map', label: 'Character Map', command: 'charmap.exe', category: 'sys_admin' },
  { key: 'on screen keyboard', label: 'On-Screen Keyboard', command: 'osk.exe', category: 'sys_admin' },
  { key: 'magnifier', label: 'Windows Magnifier', command: 'magnify.exe', category: 'sys_admin' },
  { key: 'narrator', label: 'Windows Narrator', command: 'narrator.exe', category: 'sys_admin' },
  { key: 'remote desktop', label: 'Remote Desktop Connection', command: 'mstsc.exe', category: 'sys_admin' },
  { key: 'steps recorder', label: 'Problem Steps Recorder', command: 'psr.exe', category: 'sys_admin' },

  // Explicit Windows Native 32-Bit (SysWOW64) Tools
  { key: '32 bit cmd', label: '32-bit Command Prompt (SysWOW64)', command: `${SYSWOW64}\\cmd.exe`, is32Bit: true, category: 'win32_tool' },
  { key: '32-bit cmd', label: '32-bit Command Prompt (SysWOW64)', command: `${SYSWOW64}\\cmd.exe`, is32Bit: true, category: 'win32_tool' },
  { key: '32 bit powershell', label: '32-bit PowerShell (SysWOW64)', command: `${SYSWOW64}\\WindowsPowerShell\\v1.0\\powershell.exe`, is32Bit: true, category: 'win32_tool' },
  { key: '32-bit powershell', label: '32-bit PowerShell (SysWOW64)', command: `${SYSWOW64}\\WindowsPowerShell\\v1.0\\powershell.exe`, is32Bit: true, category: 'win32_tool' },
  { key: '32 bit odbc', label: '32-bit ODBC Data Source Administrator', command: `${SYSWOW64}\\odbcad32.exe`, is32Bit: true, category: 'win32_tool' },
  { key: '32-bit odbc', label: '32-bit ODBC Data Source Administrator', command: `${SYSWOW64}\\odbcad32.exe`, is32Bit: true, category: 'win32_tool' },
  { key: 'odbc', label: 'ODBC Data Source Administrator', command: 'odbcad32.exe', category: 'win32_tool' },
  { key: '32 bit registry', label: '32-bit Registry Editor (SysWOW64)', command: `${SYSWOW64}\\regedit.exe`, is32Bit: true, requiresApproval: true, category: 'win32_tool' },
  { key: '32 bit notepad', label: '32-bit Notepad (SysWOW64)', command: `${SYSWOW64}\\notepad.exe`, is32Bit: true, category: 'win32_tool' },
  { key: '32 bit task manager', label: '32-bit Task Manager (SysWOW64)', command: `${SYSWOW64}\\taskmgr.exe`, is32Bit: true, category: 'win32_tool' },

  // Windows 11 ms-settings: Deep Links
  { key: 'settings', label: 'Windows Settings', command: 'ms-settings:', category: 'settings_uri' },
  { key: 'wifi settings', label: 'Wi-Fi Settings', command: 'ms-settings:network-wifi', category: 'settings_uri' },
  { key: 'bluetooth settings', label: 'Bluetooth Settings', command: 'ms-settings:bluetooth', category: 'settings_uri' },
  { key: 'display settings', label: 'Display Settings', command: 'ms-settings:display', category: 'settings_uri' },
  { key: 'audio settings', label: 'Sound Settings', command: 'ms-settings:sound', category: 'settings_uri' },
  { key: 'battery settings', label: 'Power & Battery Settings', command: 'ms-settings:powersleep', category: 'settings_uri' },
  { key: 'storage settings', label: 'Storage Settings', command: 'ms-settings:storagesense', category: 'settings_uri' },
  { key: 'windows update', label: 'Windows Update', command: 'ms-settings:windowsupdate', category: 'settings_uri' },
  { key: 'installed apps', label: 'Installed Apps', command: 'ms-settings:appsfeatures', category: 'settings_uri' },
  { key: 'startup apps', label: 'Startup Apps', command: 'ms-settings:startupapps', category: 'settings_uri' },
  { key: 'developer settings', label: 'For Developers Settings', command: 'ms-settings:developers', category: 'settings_uri' },
];

export function matchWindowsNativeTool(query: string): NativeToolEntry | undefined {
  const norm = query
    .toLowerCase()
    .replace(/^(?:open|launch|start|run)\s+/i, '')
    .replace(/[.!?]+$/, '')
    .trim();
  return WINDOWS_NATIVE_TOOLS.find((t) => t.key === norm) ||
    WINDOWS_NATIVE_TOOLS.find((t) => norm.includes(t.key) && t.key.length >= 5);
}

export async function launchWindowsNativeTool(entry: NativeToolEntry): Promise<Win32ActionResult> {
  const safe = entry.command.replace(/'/g, "''");
  const res = await runPs(`Start-Process '${safe}'; Write-Output "OK"`, 6000);
  if (!res.ok) {
    return { ok: false, action: `Failed ${entry.label}`, reply: `Could not open ${entry.label}: ${res.stderr}`, error: res.stderr };
  }
  return {
    ok: true,
    action: `Opened ${entry.label}`,
    reply: `Opened ${entry.label}.`,
    data: entry,
    cursorPoint: { x: 960, y: 520 },
  };
}

/**
 * Full Win32 user32.dll Window Management & Geometry Suite:
 * - list_detailed: enumerates all visible windows with HWND, PID, Process, Title, Bounds, IsMinimized, IsMaximized
 * - topmost_on / topmost_off: pins/unpins any window Always-On-Top via SetWindowPos(HWND_TOPMOST)
 * - opacity: sets window transparency (20..100%) via SetWindowLong + SetLayeredWindowAttributes
 * - move_resize: repositions/resizes any window via SetWindowPos
 * - tile_side_by_side: snaps two windows side-by-side (left 50% / right 50% of workArea)
 * - close: sends graceful WM_CLOSE (0x0010) to window
 */
export async function executeWin32WindowOp(params: {
  op: 'list_detailed' | 'topmost_on' | 'topmost_off' | 'opacity' | 'move_resize' | 'tile_side_by_side' | 'close';
  app?: string;
  secondApp?: string;
  opacityPercent?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}): Promise<Win32ActionResult> {
  const safeApp = (params.app || '').replace(/'/g, "''").trim();
  const safeApp2 = (params.secondApp || '').replace(/'/g, "''").trim();

  if (params.op === 'list_detailed') {
    const ps = `
Add-Type -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
'@ -Name WinEnum -Namespace Win32
$list = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and $_.MainWindowTitle -notmatch '^Ages($| )' } | ForEach-Object {
  $r = New-Object Win32.WinEnum+RECT
  [void][Win32.WinEnum]::GetWindowRect($_.MainWindowHandle, [ref]$r)
  [PSCustomObject]@{
    pid = $_.Id
    process = $_.ProcessName
    title = $_.MainWindowTitle
    minimized = [Win32.WinEnum]::IsIconic($_.MainWindowHandle)
    maximized = [Win32.WinEnum]::IsZoomed($_.MainWindowHandle)
    bounds = @{ x = $r.Left; y = $r.Top; w = ($r.Right - $r.Left); h = ($r.Bottom - $r.Top) }
  }
}
@($list) | ConvertTo-Json -Compress
`;
    const res = await runPs(ps, 6000);
    const items = parseJsonSafe<Array<{ process: string; title: string; minimized: boolean }>>(res.stdout, []);
    const summary = items.length
      ? items.slice(0, 6).map((w) => `${w.process} (${w.title})`).join(', ')
      : 'No open user windows found.';
    return {
      ok: true,
      action: `Listed ${items.length} Windows`,
      reply: items.length ? `You have ${items.length} open windows: ${summary}.` : 'No open windows found.',
      data: items,
    };
  }

  if (params.op === 'tile_side_by_side') {
    const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
'@ -Name WinTile -Namespace Win32
$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$procs = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and $_.MainWindowTitle -notmatch '^Ages($| )' -and -not [Win32.WinTile]::IsIconic($_.MainWindowHandle) })
$w1 = $null; $w2 = $null
if ('${safeApp}' -ne '') { $w1 = $procs | Where-Object { $_.ProcessName -like '*${safeApp}*' -or $_.MainWindowTitle -like '*${safeApp}*' } | Select-Object -First 1 }
if ('${safeApp2}' -ne '') { $w2 = $procs | Where-Object { $_.ProcessName -like '*${safeApp2}*' -or $_.MainWindowTitle -like '*${safeApp2}*' } | Select-Object -First 1 }
if (-not $w1) { $w1 = $procs | Select-Object -First 1 }
if (-not $w2) { $w2 = $procs | Where-Object { $_.Id -ne $w1.Id } | Select-Object -First 1 }
if (-not $w1 -or -not $w2) { Write-Output '{"ok":false,"error":"Need at least two open windows to tile side-by-side"}'; exit 0 }
$halfW = [int]($wa.Width / 2)
[void][Win32.WinTile]::ShowWindowAsync($w1.MainWindowHandle, 9)
[void][Win32.WinTile]::ShowWindowAsync($w2.MainWindowHandle, 9)
[void][Win32.WinTile]::SetWindowPos($w1.MainWindowHandle, [IntPtr]::Zero, $wa.X, $wa.Y, $halfW, $wa.Height, 0x0040)
[void][Win32.WinTile]::SetWindowPos($w2.MainWindowHandle, [IntPtr]::Zero, $wa.X + $halfW, $wa.Y, $halfW, $wa.Height, 0x0040)
@{ ok = $true; left = $w1.MainWindowTitle; right = $w2.MainWindowTitle } | ConvertTo-Json -Compress
`;
    const res = await runPs(ps, 6000);
    const parsed = parseJsonSafe<{ ok?: boolean; left?: string; right?: string; error?: string }>(res.stdout, {});
    if (!parsed.ok) {
      return { ok: false, action: 'Tile Failed', reply: parsed.error || 'Need two open windows to tile side by side.' };
    }
    return {
      ok: true,
      action: 'Tiled Windows Side-by-Side',
      reply: `Tiled ${parsed.left} on the left and ${parsed.right} on the right.`,
      data: parsed,
      cursorPoint: { x: 960, y: 420 },
    };
  }

  const alpha = Math.max(50, Math.min(255, Math.round(((params.opacityPercent ?? 85) / 100) * 255)));
  const ps = `
Add-Type -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
[DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
[DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
[DllImport("user32.dll")] public static extern bool SetLayeredWindowAttributes(IntPtr hwnd, uint crKey, byte bAlpha, uint dwFlags);
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
'@ -Name WinAdv -Namespace Win32

$procs = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and $_.MainWindowTitle -notmatch '^Ages($| )' }
$t = $null
if ('${safeApp}' -ne '') {
  $t = $procs | Where-Object { $_.ProcessName -like '*${safeApp}*' -or $_.MainWindowTitle -like '*${safeApp}*' } | Select-Object -First 1
} else {
  $fg = [Win32.WinAdv]::GetForegroundWindow()
  $t = $procs | Where-Object { $_.MainWindowHandle -eq $fg } | Select-Object -First 1
  if (-not $t) { $t = $procs | Select-Object -First 1 }
}
if (-not $t) { Write-Output '{"ok":false,"error":"Target window not found"}'; exit 0 }
$h = $t.MainWindowHandle
$r = New-Object Win32.WinAdv+RECT
[void][Win32.WinAdv]::GetWindowRect($h, [ref]$r)

switch ('${params.op}') {
  'topmost_on'  { [void][Win32.WinAdv]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 0x0003) }
  'topmost_off' { [void][Win32.WinAdv]::SetWindowPos($h, [IntPtr](-2), 0, 0, 0, 0, 0x0003) }
  'opacity' {
    $ex = [Win32.WinAdv]::GetWindowLong($h, -20)
    [void][Win32.WinAdv]::SetWindowLong($h, -20, ($ex -bor 0x80000))
    [void][Win32.WinAdv]::SetLayeredWindowAttributes($h, 0, ${alpha}, 0x2)
  }
  'move_resize' {
    $nx = ${Math.round(params.x ?? 100)}; $ny = ${Math.round(params.y ?? 80)}
    $nw = ${Math.round(params.width ?? 1100)}; $nh = ${Math.round(params.height ?? 740)}
    [void][Win32.WinAdv]::SetWindowPos($h, [IntPtr]::Zero, $nx, $ny, $nw, $nh, 0x0040)
  }
  'close' {
    [void][Win32.WinAdv]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
  }
}
@{ ok = $true; title = $t.MainWindowTitle; cx = [int](($r.Left + $r.Right)/2); cy = [int]($r.Top + 18) } | ConvertTo-Json -Compress
`;
  const res = await runPs(ps, 6000);
  const parsed = parseJsonSafe<{ ok?: boolean; title?: string; cx?: number; cy?: number; error?: string }>(res.stdout, {});
  if (!parsed.ok) {
    return { ok: false, action: 'Window Op Failed', reply: parsed.error || 'Window not found.' };
  }
  const labels: Record<string, string> = {
    topmost_on: `Pinned ${parsed.title} always on top`,
    topmost_off: `Unpinned ${parsed.title} from always on top`,
    opacity: `Set ${parsed.title} opacity to ${params.opacityPercent ?? 85}%`,
    move_resize: `Moved and resized ${parsed.title}`,
    close: `Closed ${parsed.title}`,
  };
  return {
    ok: true,
    action: labels[params.op] || params.op,
    reply: `${labels[params.op] || 'Updated window'}.`,
    data: parsed,
    cursorPoint: parsed.cx && parsed.cy ? { x: parsed.cx, y: parsed.cy } : undefined,
  };
}

/**
 * Windows System Controls via Native Win32 / WMI / Registry APIs:
 * - set_volume_percent (exact 0..100% via Core Audio COM IAudioEndpointVolume)
 * - set_brightness (0..100% via WmiMonitorBrightnessMethods)
 * - set_theme ('dark' | 'light' via Windows Personalize Registry)
 * - lock_screen (user32.dll LockWorkStation)
 * - sleep_pc (powrprof.dll SetSuspendState)
 * - pixel_under_cursor (user32.dll GetCursorPos + GetPixel)
 * - gpu_cpu_telemetry (RTX 5050 nvidia-smi + CIM CPU/RAM/Battery)
 * - wifi_status (netsh wlan show interfaces)
 */
export async function executeWindowsSystemApi(params: {
  action:
    | 'set_volume_percent'
    | 'set_brightness'
    | 'set_theme'
    | 'lock_screen'
    | 'sleep_pc'
    | 'pixel_under_cursor'
    | 'gpu_cpu_telemetry'
    | 'wifi_status';
  value?: number | string;
}): Promise<Win32ActionResult> {
  if (params.action === 'set_volume_percent') {
    const pct = Math.max(0, Math.min(100, Math.round(Number(params.value ?? 50))));
    const scalar = (pct / 100).toFixed(2);
    const ps = `
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int f(); int g(); int h(); int i();
  int SetMasterVolumeLevelScalar(float fLevel, System.Guid pguidEventContext);
  int j();
  int GetMasterVolumeLevelScalar(out float pfLevel);
  int k(); int l(); int m(); int n();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, System.Guid pguidEventContext);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref System.Guid id, int clsCtx, int activationParams, out IAudioEndpointVolume aev); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int f(); int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorComObject { }
public class AudioVol {
  public static void SetVol(float level) {
    var enumerator = new MMDeviceEnumeratorComObject() as IMMDeviceEnumerator;
    IMMDevice dev; enumerator.GetDefaultAudioEndpoint(0, 1, out dev);
    var iid = typeof(IAudioEndpointVolume).GUID;
    IAudioEndpointVolume epv; dev.Activate(ref iid, 23, 0, out epv);
    epv.SetMute(false, System.Guid.Empty);
    epv.SetMasterVolumeLevelScalar(level, System.Guid.Empty);
  }
}
'@
[AudioVol]::SetVol(${scalar}f)
Write-Output "OK"
`;
    const res = await runPs(ps, 6000);
    return {
      ok: res.ok,
      action: `Volume ${pct}%`,
      reply: res.ok ? `Set system volume to ${pct} percent.` : `Could not change volume: ${res.stderr}`,
    };
  }

  if (params.action === 'set_brightness') {
    const pct = Math.max(5, Math.min(100, Math.round(Number(params.value ?? 70))));
    const res = await runPs(
      `(Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1, ${pct}); Write-Output "OK"`,
      5000,
    );
    return {
      ok: res.ok,
      action: `Brightness ${pct}%`,
      reply: res.ok ? `Set display brightness to ${pct} percent.` : 'Display brightness control is not supported on this external monitor.',
    };
  }

  if (params.action === 'set_theme') {
    const mode = String(params.value || 'dark').toLowerCase() === 'light' ? 1 : 0;
    const label = mode === 1 ? 'Light Mode' : 'Dark Mode';
    const res = await runPs(
      `Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize' -Name AppsUseLightTheme -Value ${mode}; Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize' -Name SystemUsesLightTheme -Value ${mode}; Write-Output "OK"`,
      5000,
    );
    return {
      ok: res.ok,
      action: `Switched to ${label}`,
      reply: `Switched Windows 11 to ${label}.`,
    };
  }

  if (params.action === 'lock_screen') {
    await runPs(
      `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool LockWorkStation();' -Name WinLock -Namespace Win32; [Win32.WinLock]::LockWorkStation()`,
      4000,
    );
    return { ok: true, action: 'Locked Windows', reply: 'Locked your Windows workstation.' };
  }

  if (params.action === 'sleep_pc') {
    await runPs(
      `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::Suspend, $false, $false)`,
      4000,
    );
    return { ok: true, action: 'Entering Sleep Mode', reply: 'Putting your PC to sleep.' };
  }

  if (params.action === 'pixel_under_cursor') {
    const ps = `
Add-Type -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
[DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
[DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr hwnd);
[DllImport("user32.dll")] public static extern uint GetPixel(IntPtr hdc, int nXPos, int nYPos);
[DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr hwnd, IntPtr hdc);
'@ -Name WinPix -Namespace Win32
$pt = New-Object Win32.WinPix+POINT
[void][Win32.WinPix]::GetCursorPos([ref]$pt)
$dc = [Win32.WinPix]::GetDC([IntPtr]::Zero)
$c = [Win32.WinPix]::GetPixel($dc, $pt.X, $pt.Y)
[void][Win32.WinPix]::ReleaseDC([IntPtr]::Zero, $dc)
$r = $c -band 0xFF; $g = ($c -shr 8) -band 0xFF; $b = ($c -shr 16) -band 0xFF
$hex = ('#{0:X2}{1:X2}{2:X2}' -f $r, $g, $b)
@{ x = $pt.X; y = $pt.Y; hex = $hex; rgb = @($r, $g, $b) } | ConvertTo-Json -Compress
`;
    const res = await runPs(ps, 5000);
    const d = parseJsonSafe<{ x: number; y: number; hex: string }>(res.stdout, { x: 0, y: 0, hex: '#000000' });
    return {
      ok: true,
      action: `Pixel ${d.hex} at (${d.x}, ${d.y})`,
      reply: `Cursor is at ${d.x}, ${d.y} with color ${d.hex}.`,
      data: d,
      cursorPoint: { x: d.x, y: d.y },
    };
  }

  if (params.action === 'wifi_status') {
    const res = await runPs(`netsh wlan show interfaces | Select-String 'SSID|Signal|State|Receive rate'`, 5000);
    const lines = res.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    return {
      ok: true,
      action: 'Checked Wi-Fi Status',
      reply: lines.length ? lines.slice(0, 4).join(', ') : 'No active Wi-Fi interface reported.',
      data: lines,
    };
  }

  // gpu_cpu_telemetry (RTX 5050 + Ryzen 7 + RAM + Battery)
  const ps = `
$os = Get-CimInstance Win32_OperatingSystem
$cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
$bat = Get-CimInstance Win32_Battery | Select-Object -First 1 EstimatedChargeRemaining, BatteryStatus
$gpu = ''
try { $gpu = (& nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader 2>$null) } catch {}
@{
  cpuPct = [math]::Round($cpu, 1)
  freeRamGB = [math]::Round($os.FreePhysicalMemory / 1MB, 1)
  totalRamGB = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
  batteryPct = $bat.EstimatedChargeRemaining
  gpu = ($gpu -join '; ').Trim()
} | ConvertTo-Json -Compress
`;
  const res = await runPs(ps, 6000);
  const t = parseJsonSafe<{ cpuPct?: number; freeRamGB?: number; totalRamGB?: number; batteryPct?: number; gpu?: string }>(
    res.stdout,
    {},
  );
  const parts = [
    `CPU is at ${t.cpuPct ?? 0}%`,
    `${t.freeRamGB ?? '?'} GB free of ${t.totalRamGB ?? '?'} GB RAM`,
    t.batteryPct != null ? `battery ${t.batteryPct}%` : '',
    t.gpu ? `GPU ${t.gpu}` : '',
  ].filter(Boolean);
  return {
    ok: true,
    action: 'System & GPU Telemetry',
    reply: `${parts.join(', ')}.`,
    data: t,
  };
}

/**
 * Smart File Finder, Latest Download Opener, and Downloads Organizer
 */
export async function executeWindowsFileTask(params: {
  op: 'find_file' | 'open_latest_download' | 'organize_downloads';
  query?: string;
}): Promise<Win32ActionResult> {
  if (params.op === 'open_latest_download') {
    const ps = `
$dl = Join-Path $env:USERPROFILE 'Downloads'
$f = Get-ChildItem $dl -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $f) { Write-Output '{"ok":false}'; exit 0 }
Start-Process $f.FullName
@{ ok = $true; name = $f.Name; path = $f.FullName } | ConvertTo-Json -Compress
`;
    const res = await runPs(ps, 6000);
    const d = parseJsonSafe<{ ok?: boolean; name?: string }>(res.stdout, {});
    return d.ok
      ? { ok: true, action: `Opened ${d.name}`, reply: `Opened your latest download, ${d.name}.`, data: d }
      : { ok: false, action: 'No Downloads', reply: 'Your Downloads folder is empty.' };
  }

  if (params.op === 'organize_downloads') {
    const ps = `
$dl = Join-Path $env:USERPROFILE 'Downloads'
$map = @{
  '.pdf'='Documents'; '.docx'='Documents'; '.doc'='Documents'; '.xlsx'='Documents'; '.csv'='Documents'; '.txt'='Documents'; '.pptx'='Documents';
  '.png'='Images'; '.jpg'='Images'; '.jpeg'='Images'; '.webp'='Images'; '.svg'='Images'; '.gif'='Images';
  '.zip'='Archives'; '.rar'='Archives'; '.7z'='Archives'; '.tar'='Archives'; '.gz'='Archives';
  '.exe'='Installers'; '.msi'='Installers';
  '.mp4'='Media'; '.mkv'='Media'; '.mp3'='Media'; '.wav'='Media'
}
$moved = 0
Get-ChildItem $dl -File -ErrorAction SilentlyContinue | ForEach-Object {
  $ext = $_.Extension.ToLower()
  if ($map.ContainsKey($ext)) {
    $destDir = Join-Path $dl $map[$ext]
    if (-not (Test-Path $destDir)) { New-Item -ItemType Directory -Path $destDir -Force | Out-Null }
    Move-Item $_.FullName -Destination (Join-Path $destDir $_.Name) -Force -ErrorAction SilentlyContinue
    $moved++
  }
}
@{ ok = $true; moved = $moved } | ConvertTo-Json -Compress
`;
    const res = await runPs(ps, 10000);
    const d = parseJsonSafe<{ moved?: number }>(res.stdout, { moved: 0 });
    return {
      ok: true,
      action: `Organized ${d.moved ?? 0} Downloads`,
      reply: `Organized ${d.moved ?? 0} files in Downloads into Documents, Images, Archives, Installers, and Media.`,
      data: d,
    };
  }

  const safeQ = (params.query || '').replace(/[^a-zA-Z0-9._ -]/g, '').trim();
  const ps = `
$roots = @((Join-Path $env:USERPROFILE 'Downloads'), (Join-Path $env:USERPROFILE 'Documents'), (Join-Path $env:USERPROFILE 'Desktop'), 'D:\\')
$hits = @()
foreach ($r in $roots) {
  if (Test-Path $r) {
    $hits += Get-ChildItem $r -Recurse -Depth 3 -File -Filter "*${safeQ}*" -ErrorAction SilentlyContinue | Select-Object -First 4 Name, FullName, Length
  }
}
@($hits | Select-Object -First 5) | ConvertTo-Json -Compress
`;
  const res = await runPs(ps, 8000);
  const hits = parseJsonSafe<Array<{ name?: string; Name?: string; FullName?: string }>>(res.stdout, []);
  if (!hits.length) {
    return { ok: false, action: 'File Not Found', reply: `I could not find any file matching "${safeQ}".` };
  }
  const first = hits[0];
  const filePath = first.FullName || '';
  const fileName = first.Name || first.name || safeQ;
  if (filePath && existsSync(filePath)) {
    await runPs(`Start-Process '${filePath.replace(/'/g, "''")}'`, 5000);
  }
  return {
    ok: true,
    action: `Found & Opened ${fileName}`,
    reply: `Found and opened ${fileName}.`,
    data: hits,
  };
}

/**
 * Human-Like Multi-Window Workspace Scenes ("Coding Mode", "Study Mode", "Focus Mode", "Meeting Mode")
 */
export async function activateWorkspaceScene(sceneName: string): Promise<Win32ActionResult> {
  const s = sceneName.toLowerCase();
  if (s.includes('coding') || s.includes('dev')) {
    await runPs(
      `Start-Process 'code'; Start-Process 'wt.exe'; Start-Sleep -Milliseconds 900`,
      6000,
    );
    await executeWindowsSystemApi({ action: 'set_theme', value: 'dark' });
    return {
      ok: true,
      action: 'Activated Coding Mode',
      reply: 'Coding Mode ready: launched VS Code and Windows Terminal in Dark Mode.',
      cursorPoint: { x: 960, y: 420 },
    };
  }
  if (s.includes('study') || s.includes('focus')) {
    await executeWindowsSystemApi({ action: 'set_volume_percent', value: 25 });
    await executeWin32WindowOp({ op: 'tile_side_by_side' });
    return {
      ok: true,
      action: 'Activated Study & Focus Mode',
      reply: 'Study Mode active: tiled your windows side-by-side and set volume to 25 percent.',
      cursorPoint: { x: 960, y: 420 },
    };
  }
  if (s.includes('meeting')) {
    await executeWindowsSystemApi({ action: 'set_volume_percent', value: 65 });
    await runPs(`Start-Process 'ms-settings:sound'`, 4000);
    return {
      ok: true,
      action: 'Activated Meeting Mode',
      reply: 'Meeting Mode ready: set volume to 65 percent and opened audio check.',
    };
  }
  return {
    ok: true,
    action: 'Activated Workspace Scene',
    reply: `Arranged your workspace for ${sceneName}.`,
  };
}

export function resolveSysWow64Path(exeName: string): string {
  return join(SYSWOW64, exeName);
}
