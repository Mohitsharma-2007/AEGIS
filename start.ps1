param(
  [switch]$Foreground
)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

if (-not (Test-Path "node_modules")) {
  Write-Host "[Ages] Installing Node dependencies..." -ForegroundColor Cyan
  npm install
}

if (-not (Test-Path "dist\web\index.html") -or -not (Test-Path "dist\server\server\index.js")) {
  Write-Host "[Ages] Building Ages desktop workstation..." -ForegroundColor Cyan
  npm run build
}

# Already resident? Focus the existing instance instead of spawning a duplicate.
$existing = Get-CimInstance Win32_Process -Filter "Name = 'electron.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine -match 'Ages' }
if ($existing) {
  Write-Host "[Ages] Desktop app is already running (pid $($existing[0].ProcessId)) — focusing window." -ForegroundColor Yellow
  & $electronExe .
  exit 0
}

$electronExe = Join-Path $PSScriptRoot "node_modules\electron\dist\electron.exe"
if (-not (Test-Path $electronExe)) {
  throw "Electron binary not found at $electronExe. Run: npm install"
}

if ($Foreground) {
  Write-Host "[Ages] Launching Ages Desktop App (foreground)..." -ForegroundColor Green
  & $electronExe .
  exit $LASTEXITCODE
}

# Detached launch through WMI: the app is owned by the OS, not this terminal/job.
# Closing this shell can never shut Ages down.
Write-Host "[Ages] Launching Ages Desktop App (detached)..." -ForegroundColor Green
$result = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
  CommandLine      = "`"$electronExe`" ."
  CurrentDirectory = "$PSScriptRoot"
}
if ($result.ReturnValue -ne 0) {
  throw "Failed to launch Ages (WMI returnValue=$($result.ReturnValue))"
}
Write-Host "[Ages] Started detached. PID $($result.ProcessId). The app stays resident in the system tray." -ForegroundColor Green
