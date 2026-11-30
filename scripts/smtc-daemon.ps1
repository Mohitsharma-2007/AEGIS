$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -MemberDefinition @'
[DllImport("user32.dll")]
public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
'@ -Name K32 -Namespace Win32

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function AwaitOp($WinRtTask, $ResultType) {
  if (-not $WinRtTask) { return $null }
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(2500) | Out-Null
  return $netTask.Result
}

[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
$mgr = AwaitOp ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])

function Is-IgnoredSession($s) {
  if (-not $s) { return $true }
  $aid = [string]$s.SourceAppUserModelId
  if ($aid -match 'electron|ages|aegis') { return $true }
  try {
    $p = AwaitOp ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    $t = [string]$p.Title
    if ($t -match '127\.0\.0\.1|localhost|notch\.html|overlay\.html|screen-glow\.html') { return $true }
  } catch {}
  return $false
}

function Get-BestSession([string]$preferApp = '') {
  if (-not $mgr) { return $null }
  $sessions = $mgr.GetSessions()
  if ($preferApp -ne '') {
    foreach ($s in $sessions) {
      if ((Is-IgnoredSession $s)) { continue }
      if ($s.SourceAppUserModelId -match $preferApp) { return $s }
    }
  }
  foreach ($s in $sessions) {
    if ((Is-IgnoredSession $s)) { continue }
    if ($s.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Playing') { return $s }
  }
  $cur = $mgr.GetCurrentSession()
  if ($cur -and -not (Is-IgnoredSession $cur)) { return $cur }
  foreach ($s in $sessions) {
    if ((Is-IgnoredSession $s)) { continue }
    if ($s.SourceAppUserModelId -match 'Spotify') { return $s }
  }
  foreach ($s in $sessions) {
    if (-not (Is-IgnoredSession $s)) { return $s }
  }
  return $null
}

function Send-Vk([byte]$vk) {
  [Win32.K32]::keybd_event($vk, 0, 0, [UIntPtr]::Zero)
  [Win32.K32]::keybd_event($vk, 0, 2, [UIntPtr]::Zero)
}

Write-Output '{"ready":true}'

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $cmd = $line.Trim()
  if (-not $cmd) { continue }

  $parts = $cmd -split ':', 2
  $op = $parts[0]
  $preferApp = if ($parts.Count -gt 1) { $parts[1] } else { '' }

  try {
    if ($op -eq 'poll') {
      $session = Get-BestSession $preferApp
      if (-not $session) {
        Write-Output '{"available":false}'
        continue
      }
      $props = AwaitOp ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      $info = $session.GetPlaybackInfo()
      $tl = $session.GetTimelineProperties()
      $isPlaying = ($info.PlaybackStatus.ToString() -eq 'Playing')
      $posSec = $tl.Position.TotalSeconds
      $durSec = $tl.EndTime.TotalSeconds
      # Compensate for SMTC stale Position using LastUpdatedTime when Playing for accurate lyric sync
      if ($isPlaying -and $tl.LastUpdatedTime.Year -gt 2000) {
        $elapsed = ([DateTimeOffset]::UtcNow - $tl.LastUpdatedTime).TotalSeconds
        if ($elapsed -gt 0 -and $elapsed -lt 300) {
          $posSec = [math]::Min([math]::Max($durSec, 300), $posSec + $elapsed)
        }
      }
      $appId = [string]$session.SourceAppUserModelId
      $appName = if ($appId -match 'Spotify') { 'Spotify' }
        elseif ($appId -match 'Chrome') { 'Chrome' }
        elseif ($appId -match 'Edge') { 'Edge' }
        elseif ($appId -match 'VLC') { 'VLC' }
        else { ($appId -split '[!\\.]')[-1] }
      $out = @{
        available = $true
        playing = $isPlaying
        status = $info.PlaybackStatus.ToString()
        sourceApp = $appName
        title = [string]$props.Title
        artist = [string]$props.Artist
        album = [string]$props.AlbumTitle
        positionSec = [math]::Round($posSec, 2)
        durationSec = [math]::Round($durSec, 2)
      }
      Write-Output ($out | ConvertTo-Json -Compress)
    }
    elseif ($op -eq 'play_pause') {
      $session = Get-BestSession $preferApp
      if ($session) { [void]$session.TryTogglePlayPauseAsync() } else { Send-Vk 0xB3 }
      Write-Output '{"ok":true,"action":"play_pause"}'
    }
    elseif ($op -eq 'play') {
      $session = Get-BestSession $preferApp
      if ($session) {
        $info = $session.GetPlaybackInfo()
        if ($info.PlaybackStatus.ToString() -ne 'Playing') {
          [void]$session.TryPlayAsync()
        }
      } else {
        Send-Vk 0xB3
      }
      Write-Output '{"ok":true,"action":"play"}'
    }
    elseif ($op -eq 'pause') {
      $session = Get-BestSession $preferApp
      if ($session) {
        $info = $session.GetPlaybackInfo()
        if ($info.PlaybackStatus.ToString() -eq 'Playing') {
          [void]$session.TryPauseAsync()
        }
      }
      Write-Output '{"ok":true,"action":"pause"}'
    }
    elseif ($op -eq 'next') {
      $session = Get-BestSession $preferApp
      if ($session) { [void]$session.TrySkipNextAsync() } else { Send-Vk 0xB0 }
      Write-Output '{"ok":true,"action":"next"}'
    }
    elseif ($cmd -eq 'previous') {
      $session = Get-BestSession
      if ($session) { [void]$session.TrySkipPreviousAsync() } else { Send-Vk 0xB1 }
      Write-Output '{"ok":true,"action":"previous"}'
    }
    elseif ($cmd -eq 'volume_up') {
      Send-Vk 0xAF
      Write-Output '{"ok":true,"action":"volume_up"}'
    }
    elseif ($cmd -eq 'volume_down') {
      Send-Vk 0xAE
      Write-Output '{"ok":true,"action":"volume_down"}'
    }
    elseif ($cmd -eq 'mute') {
      Send-Vk 0xAD
      Write-Output '{"ok":true,"action":"mute"}'
    }
    else {
      Write-Output '{"ok":false,"error":"unknown_cmd"}'
    }
  } catch {
    Write-Output '{"ok":false,"error":"exception"}'
  }
}
