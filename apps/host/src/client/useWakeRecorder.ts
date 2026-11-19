import { useCallback, useEffect, useRef, useState } from 'react';
import { downsample, floatToPcm16, rms, VOICE_RATE } from './pcm.js';

// Records a short, fixed-length clip and hands back 16 kHz mono PCM — the exact
// format the daemon's trainer expects. A fixed length matches how the listener
// scores audio at run time, so a clip taught here is scored the same way later.

export type RecorderPhase = 'idle' | 'recording' | 'error';

export function useWakeRecorder() {
  const [phase, setPhase] = useState<RecorderPhase>('idle');
  const [level, setLevel] = useState(0);
  const [error, setError] = useState('');
  const [remaining, setRemaining] = useState(0);

  const contextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cancelRef = useRef(false);

  const teardown = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    void contextRef.current?.close().catch(() => undefined);
    contextRef.current = null;
    setLevel(0);
    setRemaining(0);
  }, []);

  useEffect(() => teardown, [teardown]);

  const record = useCallback(
    async (milliseconds = 1600): Promise<Int16Array | null> => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setPhase('error');
        setError('This build has no microphone access.');
        return null;
      }
      setError('');
      setPhase('recording');
      cancelRef.current = false;

      try {
        const media = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        streamRef.current = media;

        // Let the browser resample to the target rate where it can; otherwise
        // downsample ourselves. Either way the daemon gets 16 kHz.
        const context = new AudioContext({ sampleRate: VOICE_RATE });
        contextRef.current = context;
        const source = context.createMediaStreamSource(media);
        const processor = context.createScriptProcessor(4096, 1, 1);
        const silent = context.createGain();
        silent.gain.value = 0;
        source.connect(processor);
        processor.connect(silent);
        silent.connect(context.destination);

        const collected: Float32Array[] = [];
        const deadline = Date.now() + milliseconds;
        setRemaining(milliseconds);

        await new Promise<void>((resolve) => {
          processor.onaudioprocess = (event) => {
            const samples = event.inputBuffer.getChannelData(0);
            collected.push(new Float32Array(samples));
            setLevel(Math.min(1, rms(samples) * 8));
            const left = Math.max(0, deadline - Date.now());
            setRemaining(left);
            if (left <= 0 || cancelRef.current) resolve();
          };
          const ticker = window.setTimeout(() => resolve(), milliseconds + 250);
          void ticker;
        });

        processor.onaudioprocess = null;
        source.disconnect();
        processor.disconnect();
        silent.disconnect();

        const total = collected.reduce((sum, part) => sum + part.length, 0);
        if (total === 0) {
          setPhase('error');
          setError('Nothing was captured.');
          return null;
        }
        const merged = new Float32Array(total);
        let offset = 0;
        for (const part of collected) {
          merged.set(part, offset);
          offset += part.length;
        }
        const pcm = floatToPcm16(downsample(merged, context.sampleRate, VOICE_RATE));
        setPhase('idle');
        return pcm;
      } catch (failure) {
        setPhase('error');
        setError(
          failure instanceof Error ? failure.message : 'Could not open the microphone.',
        );
        return null;
      } finally {
        teardown();
      }
    },
    [teardown],
  );

  const cancel = useCallback(() => {
    cancelRef.current = true;
  }, []);

  return { phase, level, error, remaining, record, cancel };
}
