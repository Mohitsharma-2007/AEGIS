$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Speech

$recInfo = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() | Select-Object -First 1
if (-not $recInfo) {
  Write-Output '{"wakeDaemonReady":false,"error":"No Windows Speech Recognizer installed"}'
  exit 1
}

$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($recInfo)
$engine.InitialSilenceTimeout = [TimeSpan]::Zero
$engine.BabbleTimeout = [TimeSpan]::FromSeconds(1.5)
$engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(450)
$engine.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(650)

# STRICT Wake-Word Grammar + Competitive Dictation Rejection Grammar:
# Loading DictationGrammar as a background rejection model prevents SAPI from
# forcing random conversation, keyboard noise, or YouTube audio to match the small
# wake-word choice list with artificially inflated confidence.
$instant = New-Object System.Speech.Recognition.Choices @(
  'Hey Aegis', 'Hey Ejis', 'Hey Ejiz', 'Hey Ages',
  'ok aegis', 'okay aegis', 'ok ages', 'okay ages',
  'Hey Aegis stop', 'Hey Ejis stop', 'Hey Ejiz stop', 'Hey Ages stop',
  'Hey Aegis disappear', 'Hey Ages disappear', 'Hey Aegis dismiss',
  'Hey Aegis just wait', 'Hey Ages just wait'
)
$gbInstant = New-Object System.Speech.Recognition.GrammarBuilder
$gbInstant.Culture = $recInfo.Culture
$gbInstant.Append($instant)
$instantGrammar = New-Object System.Speech.Recognition.Grammar($gbInstant)
$instantGrammar.Name = 'AgesStrictWake'
$instantGrammar.Priority = 20
$engine.LoadGrammar($instantGrammar)

# Background dictation / garbage absorption grammar so non-wake speech loses to dictation
try {
  $rejectGrammar = New-Object System.Speech.Recognition.DictationGrammar
  $rejectGrammar.Name = 'NoiseRejection'
  $rejectGrammar.Priority = 10
  $engine.LoadGrammar($rejectGrammar)
} catch {}

$engine.SetInputToDefaultAudioDevice()

Register-ObjectEvent -InputObject $engine -EventName SpeechRecognized -SourceIdentifier AgesSpeechEvent | Out-Null
$engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)

Write-Output '{"wakeDaemonReady":true,"mode":"strict-wake-gate-0.91-with-rejection"}'
[Console]::Out.Flush()

$lastEmitTime = [DateTime]::MinValue
while ($true) {
  $evt = Wait-Event -SourceIdentifier AgesSpeechEvent -Timeout 5
  if ($evt) {
    $res = $evt.SourceEventArgs.Result
    Remove-Event -EventIdentifier $evt.EventIdentifier
    if ($res -and $res.Grammar -and $res.Grammar.Name -eq 'AgesStrictWake') {
      $text = $res.Text.Trim()
      $now = Get-Date
      $cooldownOk = ($now - $lastEmitTime).TotalMilliseconds -ge 3000
      $audioMs = if ($res.Audio) { $res.Audio.Duration.TotalMilliseconds } else { 800 }
      $durationOk = ($audioMs -ge 420) -and ($audioMs -le 2600)
      $wordsOk = ($res.Words -and $res.Words.Count -ge 2)
      if ($cooldownOk -and $durationOk -and $wordsOk -and $res.Confidence -ge 0.91 -and $text.Length -ge 8 -and ($text -match '^(hey\s+(aegis|ejis|ejiz|ages)|ok(ay)?\s+(aegis|ages))(\s+(stop|disappear|dismiss|just\s+wait))?$')) {
        $lastEmitTime = $now
        $out = @{
          event = 'wake_command'
          text = $text
          grammar = $res.Grammar.Name
          confidence = [math]::Round($res.Confidence, 2)
          audioMs = [math]::Round($audioMs)
          timestamp = $now.ToString('o')
        } | ConvertTo-Json -Compress
        Write-Output $out
        [Console]::Out.Flush()
      }
    }
  }
}
