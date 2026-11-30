/**
 * Hardware Acoustic Echo Cancellation (AEC) + Voice-Band DSP Isolation
 * - Enables WebRTC & Chromium/DA AEC + Noise Suppression + AGC at capture time.
 * - Filters out low-frequency speaker/music rumble (<105Hz) and ultrasonic hiss (>7200Hz)
 *   while emphasizing human vocal formants (1000-3400Hz) through a Web Audio graph.
 */

export interface IsolatedMicSession {
  rawStream: MediaStream;
  processedStream: MediaStream;
  audioCtx: AudioContext | null;
  analyser: AnalyserNode | null;
  getSpeechMetrics: () => { rms: number; speechRatio: number };
  cleanup: () => void;
}

export async function acquireEchoCancelledMic(): Promise<IsolatedMicSession> {
  const constraints: MediaStreamConstraints = {
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
      sampleRate: 16000,
      ...({
        googEchoCancellation: true,
        googEchoCancellation2: true,
        googDAEchoCancellation: true,
        googNoiseSuppression: true,
        googNoiseSuppression2: true,
        googAutoGainControl: true,
        googAutoGainControl2: true,
        googHighpassFilter: true,
      } as Record<string, unknown>),
    },
  };

  const rawStream = await navigator.mediaDevices.getUserMedia(constraints);
  let audioCtx: AudioContext | null = null;
  let processedStream = rawStream;
  let analyser: AnalyserNode | null = null;

  try {
    audioCtx = new AudioContext({ sampleRate: 16000 });
    const src = audioCtx.createMediaStreamSource(rawStream);

    // 1. Cut deep bass/speaker music rumble below 105Hz
    const hp = audioCtx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 105;
    hp.Q.value = 0.85;

    // 2. Mild clarity presence boost at 1.9kHz (human voice formants)
    const presence = audioCtx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 1900;
    presence.Q.value = 1.0;
    presence.gain.value = 2.5;

    // 3. Cut high-frequency speaker hiss / instrument shimmer above 7.2kHz
    const lp = audioCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 7200;
    lp.Q.value = 0.7;

    // 4. Stabilize vocal dynamics without blasting sudden speaker transients
    const comp = audioCtx.createDynamicsCompressor();
    comp.threshold.value = -24;
    comp.knee.value = 18;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.14;

    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;

    const dest = audioCtx.createMediaStreamDestination();
    src.connect(hp);
    hp.connect(presence);
    presence.connect(lp);
    lp.connect(comp);
    comp.connect(analyser);
    comp.connect(dest);

    processedStream = dest.stream;
  } catch {
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    processedStream = rawStream;
  }

  const timeBuf = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
  const freqBuf = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;

  const getSpeechMetrics = () => {
    if (!analyser || !timeBuf || !freqBuf) return { rms: 0.02, speechRatio: 1 };
    analyser.getByteTimeDomainData(timeBuf);
    let sum = 0;
    for (let i = 0; i < timeBuf.length; i++) {
      const v = (timeBuf[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / timeBuf.length);

    // Measure ratio of energy inside primary speech formants (~300Hz-3400Hz) vs total band
    analyser.getByteFrequencyData(freqBuf);
    let speechE = 0;
    let totalE = 1;
    const nyquist = (audioCtx?.sampleRate || 16000) / 2;
    const hzPerBin = nyquist / freqBuf.length;
    for (let i = 0; i < freqBuf.length; i++) {
      const hz = i * hzPerBin;
      const e = freqBuf[i];
      totalE += e;
      if (hz >= 280 && hz <= 3500) speechE += e;
    }
    return { rms, speechRatio: speechE / totalE };
  };

  const cleanup = () => {
    for (const st of [rawStream, processedStream]) {
      st.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
    }
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  };

  return { rawStream, processedStream, audioCtx, analyser, getSpeechMetrics, cleanup };
}
