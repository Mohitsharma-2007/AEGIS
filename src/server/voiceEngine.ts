import { execFile } from 'node:child_process';
import { readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { resolveEnvApiKey } from './providers.js';
import { cleanAndFormatTranscript } from './speechCleanup.js';

const execFileAsync = promisify(execFile);

export interface VoicePreset {
  id: string;
  label: string;
  language: string;
  edgeVoice: string;
  sapiMatch: string;
  rate: number;
}

export const COMFORTABLE_VOICES: VoicePreset[] = [
  { id: 'auto', label: 'Auto · All Languages (Smart Detect)', language: 'auto', edgeVoice: 'en-IN-NeerjaExpressiveNeural', sapiMatch: 'Heera|Neerja|Zira', rate: 1 },
  { id: 'en-IN-neerja', label: 'Neerja Expressive · English (India)', language: 'en-IN', edgeVoice: 'en-IN-NeerjaExpressiveNeural', sapiMatch: 'Heera|Neerja|Zira', rate: 1 },
  { id: 'en-IN-prabhat', label: 'Prabhat · English (India)', language: 'en-IN', edgeVoice: 'en-IN-PrabhatNeural', sapiMatch: 'Ravi|Prabhat|David', rate: 1 },
  { id: 'hi-IN-swara', label: 'Swara · Hindi (हिन्दी)', language: 'hi-IN', edgeVoice: 'hi-IN-SwaraNeural', sapiMatch: 'Kalpana|Swara|Hemant|Heera', rate: 0 },
  { id: 'hi-IN-madhur', label: 'Madhur · Hindi Male (हिन्दी)', language: 'hi-IN', edgeVoice: 'hi-IN-MadhurNeural', sapiMatch: 'Hemant|Ravi', rate: 0 },
  { id: 'en-US-emma', label: 'Emma Multilingual · Global', language: 'en-US', edgeVoice: 'en-US-EmmaMultilingualNeural', sapiMatch: 'Zira|Aria|Jenny', rate: 1 },
  { id: 'en-GB-sonia', label: 'Sonia · English (UK)', language: 'en-GB', edgeVoice: 'en-GB-SoniaNeural', sapiMatch: 'Hazel|George|Zira', rate: 1 },
  { id: 'ta-IN-pallavi', label: 'Pallavi · Tamil (தமிழ்)', language: 'ta-IN', edgeVoice: 'ta-IN-PallaviNeural', sapiMatch: 'Heera', rate: 0 },
  { id: 'te-IN-shruti', label: 'Shruti · Telugu (తెలుగు)', language: 'te-IN', edgeVoice: 'te-IN-ShrutiNeural', sapiMatch: 'Heera', rate: 0 },
  { id: 'bn-IN-tanishaa', label: 'Tanishaa · Bengali (বাংলা)', language: 'bn-IN', edgeVoice: 'bn-IN-TanishaaNeural', sapiMatch: 'Heera', rate: 0 },
  { id: 'mr-IN-aarohi', label: 'Aarohi · Marathi (मराठी)', language: 'mr-IN', edgeVoice: 'mr-IN-AarohiNeural', sapiMatch: 'Heera', rate: 0 },
  { id: 'gu-IN-dhwani', label: 'Dhwani · Gujarati (ગુજરાતી)', language: 'gu-IN', edgeVoice: 'gu-IN-DhwaniNeural', sapiMatch: 'Heera', rate: 0 },
  { id: 'kn-IN-sapna', label: 'Sapna · Kannada (ಕನ್ನಡ)', language: 'kn-IN', edgeVoice: 'kn-IN-SapnaNeural', sapiMatch: 'Heera', rate: 0 },
  { id: 'ml-IN-sobhana', label: 'Sobhana · Malayalam (മലയാളം)', language: 'ml-IN', edgeVoice: 'ml-IN-SobhanaNeural', sapiMatch: 'Heera', rate: 0 },
  { id: 'es-ES-elvira', label: 'Elvira · Spanish (Español)', language: 'es-ES', edgeVoice: 'es-ES-ElviraNeural', sapiMatch: 'Helena|Zira', rate: 0 },
  { id: 'fr-FR-denise', label: 'Denise · French (Français)', language: 'fr-FR', edgeVoice: 'fr-FR-DeniseNeural', sapiMatch: 'Hortense|Zira', rate: 0 },
  { id: 'de-DE-katja', label: 'Katja · German (Deutsch)', language: 'de-DE', edgeVoice: 'de-DE-KatjaNeural', sapiMatch: 'Hedda|Zira', rate: 0 },
  { id: 'ja-JP-nanami', label: 'Nanami · Japanese (日本語)', language: 'ja-JP', edgeVoice: 'ja-JP-NanamiNeural', sapiMatch: 'Haruka|Zira', rate: 0 },
  { id: 'ko-KR-sunhi', label: 'SunHi · Korean (한국어)', language: 'ko-KR', edgeVoice: 'ko-KR-SunHiNeural', sapiMatch: 'Heami|Zira', rate: 0 },
  { id: 'zh-CN-xiaoxiao', label: 'Xiaoxiao · Chinese (中文)', language: 'zh-CN', edgeVoice: 'zh-CN-XiaoxiaoNeural', sapiMatch: 'Huihui|Zira', rate: 0 },
  { id: 'ar-SA-zariyah', label: 'Zariyah · Arabic (العربية)', language: 'ar-SA', edgeVoice: 'ar-SA-ZariyahNeural', sapiMatch: 'Naayf|Zira', rate: 0 },
];

/**
 * Automatically selects the best native Microsoft Edge Neural Voice for ANY language/script
 * (Hindi, Tamil, Telugu, Bengali, Gujarati, Kannada, Malayalam, Punjabi, Arabic, Japanese, Korean,
 * Chinese, Russian, Spanish, French, German, Hinglish, and English-India).
 */
function resolveNeuralVoiceForText(text: string, language?: string, voiceId?: string): VoicePreset {
  if (voiceId && voiceId !== 'auto') {
    const exact = COMFORTABLE_VOICES.find((v) => v.id === voiceId);
    if (exact) return exact;
  }

  // 1. Script-based + Romanized Hinglish detection (never uses ambiguous English words like "the")
  if (/[\u0900-\u097F]/.test(text)) {
    if (language?.toLowerCase().startsWith('mr')) {
      return COMFORTABLE_VOICES.find((v) => v.id === 'mr-IN-aarohi')!;
    }
    return COMFORTABLE_VOICES.find((v) => v.id === 'hi-IN-swara')!;
  }
  const hinglishHits = (text.toLowerCase().match(/\b(?:hai|hain|hoon|karo|kholo|dikhao|batao|dekho|suno|mera|meri|aap|kya|kaise|nahi|haan|abhi|theek|achha|bhai|yaar|chalo|ruko|namaste|shukriya)\b/g) || []).length;
  if (hinglishHits >= 2) {
    return COMFORTABLE_VOICES.find((v) => v.id === 'hi-IN-swara')!;
  }
  if (/[\u0B80-\u0BFF]/.test(text)) return COMFORTABLE_VOICES.find((v) => v.id === 'ta-IN-pallavi')!;
  if (/[\u0C00-\u0C7F]/.test(text)) return COMFORTABLE_VOICES.find((v) => v.id === 'te-IN-shruti')!;
  if (/[\u0980-\u09FF]/.test(text)) return COMFORTABLE_VOICES.find((v) => v.id === 'bn-IN-tanishaa')!;
  if (/[\u0A80-\u0AFF]/.test(text)) return COMFORTABLE_VOICES.find((v) => v.id === 'gu-IN-dhwani')!;
  if (/[\u0C80-\u0CFF]/.test(text)) return COMFORTABLE_VOICES.find((v) => v.id === 'kn-IN-sapna')!;
  if (/[\u0D00-\u0D7F]/.test(text)) return COMFORTABLE_VOICES.find((v) => v.id === 'ml-IN-sobhana')!;
  if (/[\u0600-\u06FF]/.test(text)) return COMFORTABLE_VOICES.find((v) => v.id === 'ar-SA-zariyah')!;
  if (/[\u3040-\u30FF]/.test(text)) return COMFORTABLE_VOICES.find((v) => v.id === 'ja-JP-nanami')!;
  if (/[\uAC00-\uD7AF]/.test(text)) return COMFORTABLE_VOICES.find((v) => v.id === 'ko-KR-sunhi')!;
  if (/[\u4E00-\u9FFF]/.test(text)) return COMFORTABLE_VOICES.find((v) => v.id === 'zh-CN-xiaoxiao')!;

  if (language && language !== 'auto' && language !== 'auto-in') {
    const byLang = COMFORTABLE_VOICES.find((v) => v.language.toLowerCase() === language.toLowerCase());
    if (byLang) return byLang;
  }

  // Keep consistent primary voice identity across Chat, Notch, and Browser modes
  return COMFORTABLE_VOICES.find((v) => v.id === 'en-IN-neerja')!;
}

export function sanitizeSpeechForTts(text: string): string {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' code snippet omitted ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_~#>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 800);
}

const ttsAudioCache = new Map<string, { mime: string; audio: Buffer; engine: string }>();

function cacheTtsResult(key: string, val: { mime: string; audio: Buffer; engine: string }) {
  if (ttsAudioCache.size >= 40) {
    const oldest = ttsAudioCache.keys().next().value;
    if (oldest) ttsAudioCache.delete(oldest);
  }
  ttsAudioCache.set(key, val);
}

/**
 * Synthesizes natural multilingual speech audio with in-memory LRU caching for instant playback:
 * 1) Optional local Python voice sidecar (Edge-TTS / Kokoro-82M) if AGES_VOICE_SIDECAR_URL is set.
 * 2) Zero-dependency offline Windows System.Speech WAV synthesis matching the user's comfortable language/voice.
 */
export async function synthesizeMultilingualSpeech(params: {
  text: string;
  language?: string;
  voiceId?: string;
  rate?: number;
  /** Preferred TTS backend. 'auto' walks the local → Edge → Windows SAPI chain. */
  engine?: 'auto' | 'local-neural' | 'edge-neural' | 'windows-sapi';
}): Promise<{ ok: boolean; mime: string; audio?: Buffer; engine: string; error?: string }> {
  const clean = sanitizeSpeechForTts(params.text);
  if (!clean) return { ok: false, mime: 'audio/wav', engine: 'none', error: 'Empty text' };

  const desiredEngine = params.engine || 'auto';

  const preset = resolveNeuralVoiceForText(clean, params.language, params.voiceId);

  const cacheKey = `${preset.id}:${params.rate ?? preset.rate}:${clean}`;
  const cached = ttsAudioCache.get(cacheKey);
  if (cached) {
    return { ok: true, mime: cached.mime, audio: cached.audio, engine: `${cached.engine}:cached` };
  }

  // 1. Primary 100% LOCAL Neural TTS (Kokoro-82M ONNX / Piper ONNX on 127.0.0.1:4325) for English, Hindi & Hinglish!
  const hasNonLatinNonDevanagari = /[\u0B80-\u0DFF\u0600-\u06FF\u3040-\u30FF\uAC00-\uD7AF\u4E00-\u9FFF]/.test(clean);
  const sidecarUrl = (process.env.AGES_VOICE_SIDECAR_URL || 'http://127.0.0.1:4325').trim();
  const speedMultiplier =
    typeof params.rate === 'number' && Number.isFinite(params.rate)
      ? Math.max(0.88, Math.min(1.3, params.rate > 0.5 && params.rate < 2 ? params.rate : 1 + params.rate * 0.08))
      : 1.08;
  if (
    sidecarUrl &&
    !hasNonLatinNonDevanagari &&
    desiredEngine !== 'edge-neural' &&
    desiredEngine !== 'windows-sapi' &&
    !process.env.VITEST &&
    process.env.NODE_ENV !== 'test'
  ) {
    try {
      const res = await fetch(`${sidecarUrl}/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: clean,
          voice: preset.edgeVoice,
          language: params.language || 'auto',
          speed: speedMultiplier,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok && (res.headers.get('content-type') || '').includes('audio')) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 256) {
          const eng = res.headers.get('x-ages-tts-engine') || 'local-kokoro-82m';
          const mime = res.headers.get('content-type') || 'audio/wav';
          cacheTtsResult(cacheKey, { mime, audio: buf, engine: eng });
          return { ok: true, mime, audio: buf, engine: eng };
        }
      }
    } catch {}
  }

  // 2. Fallback high-naturalness Neural TTS (Microsoft Edge Expressive Neural Voices — covers ALL 20+ world scripts!)
  if (desiredEngine !== 'windows-sapi' && !process.env.VITEST && process.env.NODE_ENV !== 'test') {
    try {
      const tts = new MsEdgeTTS();
      await tts.setMetadata(preset.edgeVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(clean);
      const chunks: Buffer[] = [];
      await Promise.race([
        (async () => {
          for await (const chunk of audioStream) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
        })(),
        new Promise<void>((_resolve, reject) => setTimeout(() => reject(new Error('Neural TTS timeout')), 7000)),
      ]);
      const buf = Buffer.concat(chunks);
      if (buf.length > 256) {
        cacheTtsResult(cacheKey, { mime: 'audio/mpeg', audio: buf, engine: `msedge-neural:${preset.edgeVoice}` });
        return { ok: true, mime: 'audio/mpeg', audio: buf, engine: `msedge-neural:${preset.edgeVoice}` };
      }
    } catch {}
  }

  if (process.platform === 'win32') {
    const outPath = join(tmpdir(), `ages-tts-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.wav`);
    const rateNum = Math.max(-5, Math.min(5, Math.round(params.rate ?? preset.rate)));
    const psScript = `
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voices = $synth.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo }
$preferred = $voices | Where-Object { $_.Name -match '${preset.sapiMatch}' -or $_.Culture.Name -eq '${preset.language}' } | Select-Object -First 1
if ($preferred) { $synth.SelectVoice($preferred.Name) }
$synth.Rate = ${rateNum}
$synth.Volume = 100
$synth.SetOutputToWaveFile('${outPath.replace(/'/g, "''")}')
$synth.Speak('${clean.replace(/'/g, "''")}')
$synth.Dispose()
`;
    try {
      await execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript], {
        timeout: 12000,
        windowsHide: true,
      });
      const buf = await readFile(outPath);
      await unlink(outPath).catch(() => {});
      if (buf.length > 44) {
        cacheTtsResult(cacheKey, { mime: 'audio/wav', audio: buf, engine: 'windows-sapi-local' });
        return { ok: true, mime: 'audio/wav', audio: buf, engine: 'windows-sapi-local' };
      }
    } catch (err) {
      await unlink(outPath).catch(() => {});
      return {
        ok: false,
        mime: 'audio/wav',
        engine: 'windows-sapi-local',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return { ok: false, mime: 'audio/wav', engine: 'none', error: 'No local TTS backend available' };
}

/**
 * Transcribes multilingual audio (English, Hindi, Hinglish) via:
 * 1) Optional local faster-whisper sidecar if AGES_VOICE_SIDECAR_URL is set.
 * 2) Groq Whisper large-v3-turbo (ultra-fast multilingual STT) if GROQ_API_KEY is configured.
 */
// Whisper-family models hallucinate stock phrases on silence/noise. Whisper outputs often
// include trailing punctuation, so allow punctuation and compare the normalized core.
const WHISPER_HALLUCINATION_RE =
  /^(?:thank\s+you(?:\s+very\s+much)?(?:\s+for\s+watching)?|thanks(?:\s+for\s+watching)?|please\s+subscribe|subscribe(?:\s+to\s+my\s+channel)?|subtitles?\s+by\s+.*|mbc\s+news|amara\.org|\[(?:music|applause|laughter|silence|blank_audio|inaudible|noise)\]|♪+|you|bye|okay|ok|hmm+|uh+|um+|ah+|\.{2,}|\?+|!+)[\s.!?,…]*$/i;

/** Normalize a raw STT string just enough to detect stock hallucinations reliably. */
function normalizeForHallucinationCheck(text: string): string {
  return text
    .replace(/^[\s"'“”‘’(]+|[\s"'“”‘’)]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function transcribeMultilingualAudio(params: {
  audioBuffer: Buffer;
  filename?: string;
  mimeType?: string;
  language?: string;
  groqApiKey?: string;
  partial?: boolean;
}): Promise<{
  ok: boolean;
  text: string;
  silent?: boolean;
  rawText?: string;
  selfCorrected?: boolean;
  appliedDictionary?: string[];
  language?: string;
  engine: string;
  error?: string;
}> {
  const filename = params.filename || 'recording.webm';
  const mimeType = params.mimeType || 'audio/webm';

  const finalize = async (raw: string, lang: string | undefined, engine: string) => {
    const trimmed = raw.trim();
    const normalized = normalizeForHallucinationCheck(trimmed);
    if (
      !trimmed ||
      !normalized ||
      WHISPER_HALLUCINATION_RE.test(normalized) ||
      /^[\s.,!?♪🎵🎶-]+$/.test(trimmed)
    ) {
      return { ok: false, text: '', silent: true, engine, error: 'Background audio / silence filtered' };
    }
    if (params.partial) {
      return { ok: true, rawText: trimmed, text: trimmed, language: lang, engine };
    }
    // Fast zero-cloud-latency cleanup on hot STT path so commands execute immediately without multi-provider stalls
    const cleaned = await cleanAndFormatTranscript(trimmed, { useLlmGrammar: false });
    return {
      ok: true,
      rawText: trimmed,
      text: cleaned.text || trimmed,
      selfCorrected: cleaned.selfCorrected,
      appliedDictionary: cleaned.appliedDictionary,
      language: lang,
      engine,
    };
  };

  // 1. Primary ULTRA-FAST Groq Whisper v3 Turbo (~160ms latency, free tier 2,000 req/day)
  const groqKey = params.groqApiKey?.trim() || resolveEnvApiKey('groq');
  if (groqKey && !process.env.VITEST && process.env.NODE_ENV !== 'test') {
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(params.audioBuffer)], { type: mimeType }), filename);
      form.append('model', 'whisper-large-v3-turbo');
      form.append('temperature', '0');
      form.append('prompt', 'Hey Ages, Hey Aegis, open Spotify, play a song, pause music, clone this website, export Blender 3D, English, Hindi and Hinglish.');
      const rawLang = (params.language || '').trim().toLowerCase();
      const isoLang = rawLang.split('-')[0];
      if (isoLang && isoLang.length === 2 && !['auto', 'in'].includes(isoLang) && rawLang !== 'auto-in' && rawLang !== 'hinglish') {
        form.append('language', isoLang);
      }
      const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${groqKey}` },
        body: form,
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const data = (await res.json()) as { text?: string };
        if (data.text && data.text.trim()) {
          return finalize(data.text.trim(), params.language || 'auto', 'groq-whisper-v3-turbo');
        }
      }
    } catch {
      // Fall through cleanly to local CUDA faster-whisper sidecar
    }
  }

  // 2. Fallback LOCAL CUDA Faster-Whisper STT (127.0.0.1:4325 — zero cloud dependency when offline or Groq key missing)
  const sidecarUrl = (process.env.AGES_VOICE_SIDECAR_URL || 'http://127.0.0.1:4325').trim();
  if (sidecarUrl && !process.env.VITEST && process.env.NODE_ENV !== 'test') {
    try {
      const form = new FormData();
      form.append('audio', new Blob([new Uint8Array(params.audioBuffer)], { type: mimeType }), filename);
      if (params.language) form.append('language', params.language);
      const res = await fetch(`${sidecarUrl}/stt`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          text?: string;
          silent?: boolean;
          error?: string;
          language?: string;
          engine?: string;
        };
        if (data.silent) {
          return {
            ok: false,
            text: '',
            silent: true,
            engine: data.engine || 'local-faster-whisper',
            error: data.error || 'No speech detected (silence)',
          };
        }
        if (data.ok && data.text && data.text.trim()) {
          return finalize(data.text.trim(), data.language, data.engine || 'local-faster-whisper');
        }
      }
    } catch {}
  }

  return { ok: false, text: '', engine: 'none', error: 'GROQ_API_KEY not found and local Whisper sidecar unavailable.' };
}
