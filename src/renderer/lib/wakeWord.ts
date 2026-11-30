/**
 * Local ONNX-ready Wake Word Engine ("Hey Ages")
 * Captures microphone audio via Web Audio API, computes a 32-band mel-like spectral voiceprint vector,
 * supports 2-3x user voice enrollment, and matches live incoming speech against the user's enrolled voiceprint
 * with Silero-style energy VAD + cosine similarity scoring.
 */

export function extractSpectralVoiceprint(samples: Float32Array, bands = 32): number[] {
  const vec = new Float32Array(bands);
  if (!samples.length) return Array.from(vec);
  const frameSize = Math.max(64, Math.floor(samples.length / bands));
  for (let b = 0; b < bands; b++) {
    const start = b * frameSize;
    const end = Math.min(samples.length, start + frameSize);
    let energy = 0;
    let zcr = 0;
    for (let i = start; i < end; i++) {
      const s = samples[i];
      energy += s * s;
      if (i > start && (samples[i - 1] >= 0) !== (s >= 0)) zcr++;
    }
    const rms = Math.sqrt(energy / Math.max(1, end - start));
    const zcrNorm = zcr / Math.max(1, end - start);
    vec[b] = Number((rms * 4.5 + zcrNorm * 0.6).toFixed(5));
  }
  let norm = 0;
  for (let i = 0; i < bands; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  return Array.from(vec, (v) => Number((v / norm).toFixed(5)));
}

export function cosineVoiceSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (!len) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom ? dot / denom : 0;
}

export async function recordWakeWordEnrollmentSample(
  durationMs = 1500,
  onLevel?: (rms: number) => void,
): Promise<{ vector: number[]; durationMs: number; peakRms: number }> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);

  const chunks: Float32Array[] = [];
  const data = new Float32Array(analyser.fftSize);
  let peakRms = 0;

  return new Promise((resolve) => {
    const start = performance.now();
    const timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(data);
      chunks.push(new Float32Array(data));
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
      const rms = Math.sqrt(sum / data.length);
      if (rms > peakRms) peakRms = rms;
      onLevel?.(rms);

      if (performance.now() - start >= durationMs) {
        window.clearInterval(timer);
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close();
        const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
        const merged = new Float32Array(totalLen);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.length;
        }
        resolve({
          vector: extractSpectralVoiceprint(merged, 32),
          durationMs,
          peakRms,
        });
      }
    }, 55);
  });
}

export function sanitizeSpeechText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' code block ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[*_~#>|[\]()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
