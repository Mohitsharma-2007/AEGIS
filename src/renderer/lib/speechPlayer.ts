/**
 * Global Single-Channel Speech Player (Cross-Window Zero-Overlap Guarantee)
 * - Enforces ONE active speech channel across ALL Electron windows (Main App, Notch, Overlay, Meeting)
 *   via BroadcastChannel('aegis-speech-exclusive') so two windows NEVER speak over each other.
 * - Uses monotonic request IDs + AbortController + 900ms duplicate-text suppression so repeated
 *   IPC/SSE events never produce double audio.
 * - Streams unified local Kokoro-82M / Edge Neural TTS via /api/voice/tts with automatic
 *   Hindi, Hinglish, and English language support.
 */

import { sanitizeSpeechText } from './wakeWord.js';

const WINDOW_ID = `win-${Math.random().toString(36).slice(2, 10)}`;
const ECHO_GUARD_KEY = 'aegis.speech.echo_guard';
let activeRequestId = 0;
let activeAbort: AbortController | null = null;
let activeAudio: HTMLAudioElement | null = null;
let activeObjectUrl: string | null = null;
let lastSpokenKey = '';
let lastSpokenAt = 0;

function writeEchoGuardState(speaking: boolean, spokenText = ''): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    const existingRaw = localStorage.getItem(ECHO_GUARD_KEY);
    const existing = existingRaw ? (JSON.parse(existingRaw) as { history?: Array<{ t: number; s: string }> }) : {};
    const now = Date.now();
    const prevHist = Array.isArray(existing.history)
      ? existing.history.filter((h) => now - h.t < 15000).slice(-3)
      : [];
    const nextHist = spokenText.trim() ? [...prevHist, { t: now, s: spokenText.toLowerCase() }].slice(-4) : prevHist;
    localStorage.setItem(
      ECHO_GUARD_KEY,
      JSON.stringify({ speaking, updatedAt: now, history: nextHist }),
    );
  } catch {}
}

export function isAegisSpeakingOrCooldown(cooldownMs = 750): boolean {
  if (activeAudio && !activeAudio.paused) return true;
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(ECHO_GUARD_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { speaking?: boolean; updatedAt?: number };
        if (parsed.speaking) return true;
        if (parsed.updatedAt && Date.now() - parsed.updatedAt < cooldownMs) return true;
      }
    } catch {}
  }
  return false;
}

/**
 * Checks whether a freshly transcribed mic phrase is actually Aegis's own speaker output
 * echoed back into the microphone (>= 48% word overlap with what Aegis spoke in the past 15s).
 */
export function isLikelySelfEcho(transcript: string): boolean {
  const words = transcript
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  if (words.length < 2) return false;
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return false;
  try {
    const raw = localStorage.getItem(ECHO_GUARD_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { speaking?: boolean; updatedAt?: number; history?: Array<{ t: number; s: string }> };
    const now = Date.now();
    if (!parsed.speaking && (!parsed.updatedAt || now - parsed.updatedAt > 12000)) return false;
    const spokenBag = new Set(
      (parsed.history || [])
        .filter((h) => now - h.t <= 15000)
        .flatMap((h) => h.s.replace(/[^a-z0-9\u0900-\u097f\s]/g, ' ').split(/\s+/))
        .filter((w) => w.length >= 3),
    );
    if (spokenBag.size === 0) return false;
    let hits = 0;
    for (const w of words) {
      if (spokenBag.has(w)) hits += 1;
    }
    return hits / words.length >= 0.48;
  } catch {
    return false;
  }
}

export function createStreamingSpeechQueue(language = 'auto-in', onDrain?: () => void) {
  let cancelled = false;
  let queue: Array<Promise<PreparedSpeech>> = [];
  let draining = false;

  const drain = async () => {
    if (draining || cancelled) return;
    draining = true;
    try {
      while (!cancelled && queue.length > 0) {
        const nextPromise = queue.shift()!;
        const prepared = await nextPromise;
        if (cancelled || !prepared.clean) {
          prepared.revoke();
          continue;
        }
        writeEchoGuardState(true, prepared.clean);
        await new Promise<void>((resolve) => {
          void playPreparedSpeech({
            prepared,
            onEnd: () => resolve(),
          });
        });
      }
    } finally {
      draining = false;
      writeEchoGuardState(false);
      if (!cancelled && queue.length === 0) onDrain?.();
    }
  };

  return {
    enqueue(text: string) {
      if (cancelled) return;
      const clean = sanitizeSpeechText(text);
      if (!clean) return;
      // Synthesize immediately in parallel while previous sentence plays!
      queue.push(prepareSpeechAudio({ text: clean, language }));
      void drain();
    },
    cancel() {
      cancelled = true;
      queue = [];
      stopAllSpeech();
      writeEchoGuardState(false);
    },
  };
}

let speechBus: BroadcastChannel | null = null;
if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
  try {
    speechBus = new BroadcastChannel('aegis-speech-exclusive');
    speechBus.onmessage = (ev) => {
      const msg = ev.data as { type?: string; sender?: string } | undefined;
      if (msg?.type === 'STOP_SPEECH' && msg.sender && msg.sender !== WINDOW_ID) {
        stopLocalSpeechOnly();
      }
    };
  } catch {
    speechBus = null;
  }
}

function stopLocalSpeechOnly(): void {
  activeRequestId += 1;
  if (activeAbort) {
    try {
      activeAbort.abort();
    } catch {}
    activeAbort = null;
  }
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
      activeAudio.onplaying = null;
      activeAudio.onended = null;
      activeAudio.onerror = null;
      activeAudio.src = '';
    } catch {}
    activeAudio = null;
  }
  if (activeObjectUrl) {
    try {
      URL.revokeObjectURL(activeObjectUrl);
    } catch {}
    activeObjectUrl = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }
}

export function stopAllSpeech(): void {
  stopLocalSpeechOnly();
  try {
    speechBus?.postMessage({ type: 'STOP_SPEECH', sender: WINDOW_ID, ts: Date.now() });
  } catch {}
}

export interface PreparedSpeech {
  url: string | null;
  clean: string;
  language: string;
  revoke: () => void;
}

export async function prepareSpeechAudio(params: {
  text: string;
  language?: string;
  voiceId?: string;
  rate?: number;
  signal?: AbortSignal;
}): Promise<PreparedSpeech> {
  const clean = sanitizeSpeechText(params.text);
  const language = params.language || 'auto-in';
  if (!clean) {
    return { url: null, clean: '', language, revoke: () => {} };
  }
  try {
    const res = await fetch('/api/voice/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: clean,
        language,
        voiceId: params.voiceId,
        rate: params.rate,
      }),
      signal: params.signal,
    });
    if (res.ok && (res.headers.get('content-type') || '').includes('audio')) {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      return {
        url,
        clean,
        language,
        revoke: () => {
          try {
            URL.revokeObjectURL(url);
          } catch {}
        },
      };
    }
  } catch {}
  return { url: null, clean, language, revoke: () => {} };
}

export async function playPreparedSpeech(params: {
  prepared: PreparedSpeech;
  onStart?: () => void;
  onEnd?: () => void;
}): Promise<void> {
  const { prepared } = params;
  if (!prepared.clean) {
    params.onEnd?.();
    return;
  }
  stopAllSpeech();
  const reqId = activeRequestId;
  let started = false;
  let finished = false;
  const fireStart = () => {
    if (started || reqId !== activeRequestId) return;
    started = true;
    params.onStart?.();
  };
  const finish = () => {
    if (finished || reqId !== activeRequestId) return;
    finished = true;
    if (activeObjectUrl) {
      try {
        URL.revokeObjectURL(activeObjectUrl);
      } catch {}
      activeObjectUrl = null;
    }
    prepared.revoke();
    activeAudio = null;
    params.onEnd?.();
  };

  if (prepared.url) {
    activeObjectUrl = prepared.url;
    const audio = new Audio(prepared.url);
    activeAudio = audio;
    audio.volume = 1;
    audio.muted = false;
    audio.onplaying = fireStart;
    audio.onended = finish;
    audio.onerror = () => {
      fireStart();
      finish();
    };
    try {
      await audio.play();
      fireStart();
      return;
    } catch {
      stopLocalSpeechOnly();
      if (reqId !== activeRequestId) return;
    }
  }

  if (reqId !== activeRequestId) return;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(prepared.clean);
    u.lang = /[\u0900-\u097F]/.test(prepared.clean) ? 'hi-IN' : prepared.language === 'auto' || prepared.language === 'auto-in' ? 'en-IN' : prepared.language || 'en-IN';
    u.rate = 1.06;
    u.onstart = fireStart;
    u.onend = finish;
    u.onerror = () => {
      fireStart();
      finish();
    };
    window.speechSynthesis.speak(u);
  } else {
    fireStart();
    finish();
  }
}

export async function speakNeuralExclusive(params: {
  text: string;
  language?: string;
  voiceId?: string;
  rate?: number;
  onStart?: () => void;
  onEnd?: () => void;
}): Promise<void> {
  const clean = sanitizeSpeechText(params.text);
  if (!clean) {
    params.onEnd?.();
    return;
  }

  // Deduplicate identical speech triggered twice within 900ms (e.g. IPC + SSE race)
  const dedupeKey = clean.toLowerCase().slice(0, 140);
  const now = Date.now();
  if (dedupeKey === lastSpokenKey && now - lastSpokenAt < 900 && activeAudio && !activeAudio.paused) {
    return;
  }
  lastSpokenKey = dedupeKey;
  lastSpokenAt = now;

  // Strictly stop speech across ALL windows (Main, Notch, Overlay, Meeting) before fetching new audio!
  stopAllSpeech();
  const reqId = activeRequestId;
  const ctrl = new AbortController();
  activeAbort = ctrl;
  let started = false;
  let finished = false;
  const fireStart = () => {
    if (started || reqId !== activeRequestId) return;
    started = true;
    writeEchoGuardState(true, clean);
    params.onStart?.();
  };
  const finish = () => {
    if (finished || reqId !== activeRequestId) return;
    finished = true;
    if (activeObjectUrl) {
      try {
        URL.revokeObjectURL(activeObjectUrl);
      } catch {}
      activeObjectUrl = null;
    }
    activeAudio = null;
    writeEchoGuardState(false);
    params.onEnd?.();
  };

  try {
    const res = await fetch('/api/voice/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: clean,
        language: params.language || 'auto-in',
        voiceId: params.voiceId,
        rate: params.rate,
      }),
      signal: ctrl.signal,
    });

    if (reqId !== activeRequestId) return;

    if (res.ok && (res.headers.get('content-type') || '').includes('audio')) {
      const blob = await res.blob();
      if (reqId !== activeRequestId) return;
      const url = URL.createObjectURL(blob);
      activeObjectUrl = url;
      const audio = new Audio(url);
      activeAudio = audio;
      audio.volume = 1;
      audio.muted = false;
      audio.onplaying = fireStart;
      audio.onended = finish;
      audio.onerror = () => {
        fireStart();
        finish();
      };
      try {
        await audio.play();
        fireStart();
        return;
      } catch {
        // Fall through cleanly to Web Speech fallback if HTMLAudioElement playback is blocked
        if (activeAudio === audio) {
          audio.pause();
          activeAudio = null;
        }
      }
    }
  } catch {
    if (reqId !== activeRequestId) return;
  }

  if (reqId !== activeRequestId) return;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = /[\u0900-\u097F]/.test(clean)
      ? 'hi-IN'
      : params.language && params.language !== 'auto' && params.language !== 'auto-in'
        ? params.language
        : 'en-IN';
    u.rate = 1.06;
    u.onstart = fireStart;
    u.onend = finish;
    u.onerror = () => {
      fireStart();
      finish();
    };
    window.speechSynthesis.speak(u);
  } else {
    fireStart();
    finish();
  }
}

// --- HeyClicky NDJSON Beat Pipeline + Prefetch-Ahead TTS + Monotonic Latency Profiler ---

export interface BeatOp {
  op: 'ring' | 'box' | 'arrow' | 'highlight' | 'label' | 'clear' | 'figure' | 'mesh' | 'pipe' | 'dna' | 'spin' | 'label3d' | 'camera';
  id?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  from?: [number, number];
  to?: [number, number];
  label?: string;
  role?: 'focus' | 'accent' | 'muted' | 'warning' | 'backboneBlue' | 'backboneOrange';
  degPerSec?: number;
  [key: string]: unknown;
}

export interface VoiceBeat {
  type: 'beat';
  turnId: string;
  screenshotId?: string;
  say: string;
  ops: BeatOp[];
}

export interface LatencyTurnRecord {
  turnId: string;
  coldStart?: boolean;
  t_release: number;
  t_stt_final?: number;
  t_beat1_recv?: number;
  t_audio1_start?: number;
  t_mark1_drawn?: number;
  releaseToAudioMs?: number;
  audioToMarkMs?: number;
}

const LATENCY_RING: LatencyTurnRecord[] = [];
const MAX_LATENCY_SAMPLES = 40;

export function recordLatencySample(sample: LatencyTurnRecord) {
  if (typeof sample.t_audio1_start === 'number' && typeof sample.t_release === 'number') {
    sample.releaseToAudioMs = Math.max(0, Math.round(sample.t_audio1_start - sample.t_release));
  }
  if (typeof sample.t_mark1_drawn === 'number' && typeof sample.t_audio1_start === 'number') {
    sample.audioToMarkMs = Math.max(0, Math.round(sample.t_mark1_drawn - sample.t_audio1_start));
  }
  LATENCY_RING.push(sample);
  if (LATENCY_RING.length > MAX_LATENCY_SAMPLES) LATENCY_RING.shift();
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

export function getLatencyStats() {
  const r2a = LATENCY_RING.map((r) => r.releaseToAudioMs).filter((v): v is number => typeof v === 'number');
  const a2m = LATENCY_RING.map((r) => r.audioToMarkMs).filter((v): v is number => typeof v === 'number');
  return {
    count: LATENCY_RING.length,
    releaseToAudioMedianMs: percentile(r2a, 50),
    releaseToAudioP95Ms: percentile(r2a, 95),
    audioToMarkMedianMs: percentile(a2m, 50),
    audioToMarkP95Ms: percentile(a2m, 95),
    recent: LATENCY_RING.slice(-8),
  };
}

const VALID_ID_RE = /^[a-z][a-z0-9_-]{0,23}$/i;

export function validateBeat(
  raw: unknown,
  bounds?: { x: number; y: number; width: number; height: number },
): VoiceBeat | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Partial<VoiceBeat>;
  if (b.type !== 'beat' || typeof b.turnId !== 'string' || !b.turnId.trim()) return null;
  const say = typeof b.say === 'string' ? b.say.trim() : '';
  if (!say || say.length > 240) return null;
  const ops = Array.isArray(b.ops) ? b.ops.slice(0, 12) : [];
  for (const op of ops) {
    if (!op || typeof op !== 'object') return null;
    if (op.id !== undefined && !VALID_ID_RE.test(String(op.id))) return null;
    if (typeof op.degPerSec === 'number' && (!Number.isFinite(op.degPerSec) || Math.abs(op.degPerSec) > 180)) {
      return null;
    }
    for (const num of [op.x, op.y, op.w, op.h]) {
      if (num !== undefined && !Number.isFinite(num)) return null;
    }
    if (bounds && typeof op.x === 'number' && typeof op.y === 'number') {
      if (op.x < -64 || op.y < -64 || op.x > bounds.width + 64 || op.y > bounds.height + 64) {
        return null;
      }
    }
  }
  return { type: 'beat', turnId: b.turnId, screenshotId: b.screenshotId, say, ops };
}

async function fetchBeatTtsBlobUrl(text: string, voiceId?: string, language?: string, signal?: AbortSignal): Promise<string | null> {
  const clean = sanitizeSpeechText(text);
  if (!clean) return null;
  try {
    const res = await fetch('/api/voice/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: clean, voiceId, language: language || 'auto', rate: 1.06 }),
      signal,
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size < 64) return null;
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export async function playBeats(params: {
  response: Response;
  turnId: string;
  tRelease?: number;
  tSttFinal?: number;
  voiceId?: string;
  language?: string;
  bounds?: { x: number; y: number; width: number; height: number };
  onBeatOps: (ops: BeatOp[], beat: VoiceBeat) => void;
  abortSignal?: AbortSignal;
}): Promise<void> {
  stopAllSpeech();
  const reqId = activeRequestId;
  const ctrl = new AbortController();
  activeAbort = ctrl;
  const onAbort = () => ctrl.abort();
  params.abortSignal?.addEventListener('abort', onAbort, { once: true });

  const reader = params.response.body?.getReader();
  if (!reader) return;

  const decoder = new TextDecoder();
  let buf = '';
  const queue: Array<{ beat: VoiceBeat; ttsPromise: Promise<string | null> }> = [];
  let streamDone = false;
  let beat1RecvAt: number | undefined;
  let audio1StartAt: number | undefined;
  let mark1DrawnAt: number | undefined;

  const pumpReader = (async () => {
    try {
      while (!ctrl.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl = buf.indexOf('\n');
        while (nl !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line && line.length <= 4096 && queue.length < 64) {
            try {
              const parsed = validateBeat(JSON.parse(line), params.bounds);
              if (parsed) {
                if (beat1RecvAt === undefined) beat1RecvAt = performance.now();
                const ttsPromise = fetchBeatTtsBlobUrl(parsed.say, params.voiceId, params.language, ctrl.signal);
                ttsPromise.catch(() => {});
                queue.push({ beat: parsed, ttsPromise });
              }
            } catch {}
          }
          nl = buf.indexOf('\n');
        }
      }
    } finally {
      streamDone = true;
    }
  })();

  let idx = 0;
  while ((!streamDone || idx < queue.length) && !ctrl.signal.aborted && reqId === activeRequestId) {
    if (idx >= queue.length) {
      await new Promise((r) => setTimeout(r, 25));
      continue;
    }
    const { beat, ttsPromise } = queue[idx++];
    const url = await ttsPromise;
    if (ctrl.signal.aborted || reqId !== activeRequestId) {
      if (url) URL.revokeObjectURL(url);
      break;
    }
    await new Promise<void>((resolve) => {
      if (url) {
        const audio = new Audio(url);
        activeAudio = audio;
        activeObjectUrl = url;
        let opsApplied = false;
        const applyOpsSync = () => {
          if (opsApplied || ctrl.signal.aborted || reqId !== activeRequestId) return;
          opsApplied = true;
          if (audio1StartAt === undefined) audio1StartAt = performance.now();
          requestAnimationFrame(() => {
            params.onBeatOps(beat.ops, beat);
            if (mark1DrawnAt === undefined) mark1DrawnAt = performance.now();
          });
        };
        audio.onplaying = applyOpsSync;
        audio.onended = () => {
          if (activeObjectUrl === url) {
            URL.revokeObjectURL(url);
            activeObjectUrl = null;
          }
          if (activeAudio === audio) activeAudio = null;
          resolve();
        };
        audio.onerror = () => {
          applyOpsSync();
          resolve();
        };
        audio.play().catch(() => {
          applyOpsSync();
          resolve();
        });
      } else {
        if (audio1StartAt === undefined) audio1StartAt = performance.now();
        requestAnimationFrame(() => {
          params.onBeatOps(beat.ops, beat);
          if (mark1DrawnAt === undefined) mark1DrawnAt = performance.now();
        });
        resolve();
      }
    });
  }

  await pumpReader.catch(() => {});
  params.abortSignal?.removeEventListener('abort', onAbort);
  if (typeof params.tRelease === 'number') {
    recordLatencySample({
      turnId: params.turnId,
      t_release: params.tRelease,
      t_stt_final: params.tSttFinal,
      t_beat1_recv: beat1RecvAt,
      t_audio1_start: audio1StartAt,
      t_mark1_drawn: mark1DrawnAt,
    });
  }
}
