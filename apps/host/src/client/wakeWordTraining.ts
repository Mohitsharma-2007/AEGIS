// Client side of the trainable "Hey Aegis" wake word.
//
// The daemon owns the model and the microphone listener, because a wake word
// has to work while the window is minimised and Chromium's SpeechRecognition
// does not. This module is the thin bridge: record a clip here, send PCM to the
// daemon, and read back measured training state.

export interface WakeModelStatus {
  ready: boolean;
  positives: number;
  negatives: number;
  min_positives: number;
  min_negatives: number;
  threshold: number;
  train_accuracy: number;
  holdout_accuracy: number | null;
  trained_at: number;
  dimensions: number;
}

export interface WakeStatus {
  running: boolean;
  ready: boolean;
  error: string;
  device: string;
  hits: number;
  windows_scored: number;
  voiced_windows: number;
  last_score: number;
  last_hit_at: number;
  started_at: number;
  threshold: number;
  recent_peaks: number[];
  model: WakeModelStatus;
}

export interface WakeSampleResult extends Partial<WakeModelStatus> {
  ok: boolean;
  reason?: string;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const text = await response.text();
  const data = text ? (JSON.parse(text) as T & { reason?: string }) : ({} as T);
  if (!response.ok) {
    const reason = (data as { reason?: string }).reason ?? `HTTP ${response.status}`;
    throw new Error(reason);
  }
  return data as T;
}

export function fetchWakeStatus() {
  return call<WakeStatus>('/api/wake/status');
}

export function setWakeEnabled(enabled: boolean) {
  return call<WakeStatus>('/api/wake/enable', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
}

/** Raw PCM goes up as bytes; the copy keeps the buffer type non-shared. */
function pcmBody(pcm: Int16Array): Blob {
  const bytes = new Uint8Array(pcm.byteLength);
  bytes.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
  return new Blob([bytes]);
}

/** Teach the daemon's model one clip. `label` 1 = the phrase, 0 = something else. */
export function sendWakeSample(pcm: Int16Array, label: 0 | 1) {
  return call<WakeSampleResult>(`/api/wake/sample?label=${label}`, {
    method: 'POST',
    headers: { 'content-type': 'audio/pcm' },
    body: pcmBody(pcm),
  });
}

/** Score a clip without teaching it — the honest "does it hear me?" check. */
export function previewWakeSample(pcm: Int16Array) {
  return call<{
    ok: boolean;
    score?: number;
    threshold?: number;
    matched?: boolean;
    ready?: boolean;
    reason?: string;
  }>('/api/wake/preview', {
    method: 'POST',
    headers: { 'content-type': 'audio/pcm' },
    body: pcmBody(pcm),
  });
}

export function retrainWakeModel() {
  return call<WakeSampleResult>('/api/wake/train', { method: 'POST' });
}

export function resetWakeModel() {
  return call<WakeSampleResult>('/api/wake/reset', { method: 'POST' });
}
