$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function AwaitOp($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(3000) | Out-Null
  return $netTask.Result
}

[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.DataReader,Windows.Storage.Streams,ContentType=WindowsRuntime] | Out-Null

$mgr = AwaitOp ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
if (-not $mgr) {
  Write-Output '{"available":false}'
  exit 0
}

# Prefer Spotify session if present, else current active session
$sessions = $mgr.GetSessions()
$session = $null
foreach ($s in $sessions) {
  if ($s.SourceAppUserModelId -match 'Spotify') {
    $session = $s
    break
  }
}
if (-not $session) {
  $session = $mgr.GetCurrentSession()
}

if (-not $session) {
  Write-Output '{"available":false}'
  exit 0
}

$props = AwaitOp ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
$info = $session.GetPlaybackInfo()
$tl = $session.GetTimelineProperties()

$thumbBase64 = ''
try {
  if ($props.Thumbnail) {
    $stream = AwaitOp ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    if ($stream -and $stream.Size -gt 0 -and $stream.Size -lt 2097152) {
      $size = [uint32]$stream.Size
      $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
      $loadOp = $reader.LoadAsync($size)
      $netLoad = [System.WindowsRuntimeSystemExtensions]::AsTask($loadOp)
      $netLoad.Wait(2000) | Out-Null
      $bytes = New-Object byte[] $size
      $reader.ReadBytes($bytes)
      $mime = if ($stream.ContentType) { $stream.ContentType } else { 'image/jpeg' }
      $thumbBase64 = "data:$mime;base64,$([Convert]::ToBase64String($bytes))"
      $reader.Dispose()
      $stream.Dispose()
    }
  }
} catch {}

$appId = [string]$session.SourceAppUserModelId
$appName = if ($appId -match 'Spotify') { 'Spotify' }
  elseif ($appId -match 'Chrome') { 'Chrome' }
  elseif ($appId -match 'Edge') { 'Edge' }
  elseif ($appId -match 'VLC') { 'VLC' }
  else { ($appId -split '[!\\.]')[-1] }

$out = @{
  available = $true
  playing = ($info.PlaybackStatus.ToString() -eq 'Playing')
  status = $info.PlaybackStatus.ToString()
  sourceApp = $appName
  title = [string]$props.Title
  artist = [string]$props.Artist
  album = [string]$props.AlbumTitle
  positionSec = [math]::Round($tl.Position.TotalSeconds, 1)
  durationSec = [math]::Round($tl.EndTime.TotalSeconds, 1)
  thumbnailUrl = $thumbBase64
}
$out | ConvertTo-Json -Compress
