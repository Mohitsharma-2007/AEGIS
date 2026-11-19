import { useCallback, useEffect, useRef, useState } from 'react';
import { Crosshair, Mic, RotateCcw, Square } from 'lucide-react';
import {
  fetchWakeStatus,
  previewWakeSample,
  resetWakeModel,
  retrainWakeModel,
  sendWakeSample,
  setWakeEnabled,
  type WakeStatus,
} from './wakeWordTraining.js';
import { useWakeRecorder } from './useWakeRecorder.js';

// Trainer for the "Hey Aegis" wake word.
//
// The daemon runs the listener and owns the model, so everything here is
// measured: how many clips of the phrase it has, how many "not the phrase"
// clips, held-out accuracy, and the score of the clip you just recorded. The
// card only claims the word works once the model has both classes and the last
// preview actually crossed the threshold.

type Capture = 'phrase' | 'other';

export function WakeWordTrainer({
  enabled,
  onEnabledChange,
}: {
  enabled: boolean;
  onEnabledChange: (next: boolean) => void;
}) {
  const [status, setStatus] = useState<WakeStatus | null>(null);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [lastScore, setLastScore] = useState<number | null>(null);
  const recorder = useWakeRecorder();
  const pollRef = useRef<number | undefined>(undefined);

  const refresh = useCallback(async () => {
    try {
      setStatus(await fetchWakeStatus());
    } catch {
      // The daemon may not be up yet; the panel simply stays quiet.
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!enabled) return;
    pollRef.current = window.setInterval(() => void refresh(), 2000);
    return () => window.clearInterval(pollRef.current);
  }, [enabled, refresh]);

  const model = status?.model;
  const phraseClips = model?.positives ?? 0;
  const otherClips = model?.negatives ?? 0;
  const ready = model?.ready === true;

  const teach = useCallback(
    async (capture: Capture) => {
      setError('');
      setNotice('');
      setBusy(capture);
      const pcm = await recorder.record(1600);
      if (!pcm) {
        setBusy('');
        return;
      }
      try {
        const result = await sendWakeSample(pcm, capture === 'phrase' ? 1 : 0);
        if (!result.ok) {
          setError(result.reason ?? 'The clip could not be used.');
        } else {
          setNotice(
            capture === 'phrase'
              ? 'Learned that as the phrase.'
              : 'Learned that as "not the phrase".',
          );
          setLastScore(null);
        }
        await refresh();
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : 'Could not reach the daemon.');
      } finally {
        setBusy('');
      }
    },
    [recorder, refresh],
  );

  const check = useCallback(async () => {
    setError('');
    setNotice('');
    setBusy('check');
    const pcm = await recorder.record(1600);
    if (!pcm) {
      setBusy('');
      return;
    }
    try {
      const result = await previewWakeSample(pcm);
      if (!result.ok) {
        setError(result.reason ?? 'The clip could not be scored.');
      } else if (!result.ready) {
        setError('Teach a few clips of each kind first — there is no model yet.');
      } else {
        setLastScore(result.score ?? 0);
        setNotice(
          result.matched
            ? 'That crossed the threshold — the wake word would have fired.'
            : 'That stayed under the threshold — the wake word would not have fired.',
        );
      }
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not reach the daemon.');
    } finally {
      setBusy('');
    }
  }, [recorder, refresh]);

  const toggle = useCallback(
    async (next: boolean) => {
      onEnabledChange(next);
      setError('');
      try {
        setStatus(await setWakeEnabled(next));
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : 'Could not change the listener.');
      }
    },
    [onEnabledChange],
  );

  const retrain = useCallback(async () => {
    setBusy('train');
    setError('');
    try {
      const result = await retrainWakeModel();
      if (!result.ok) setError(result.reason ?? 'Training needs more clips.');
      else setNotice('Model retrained from the stored clips.');
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not retrain.');
    } finally {
      setBusy('');
    }
  }, [refresh]);

  const reset = useCallback(async () => {
    setBusy('reset');
    setError('');
    setNotice('');
    try {
      await resetWakeModel();
      setLastScore(null);
      onEnabledChange(false);
      setNotice('Cleared every clip and the trained weights.');
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not reset.');
    } finally {
      setBusy('');
    }
  }, [onEnabledChange, refresh]);

  const recording = recorder.phase === 'recording';

  return (
    <div className="wake-trainer">
      <div className="wake-trainer-head">
        <div>
          <strong>“Hey Aegis” wake word</strong>
          <small>
            A small model trained on this machine from your own voice. It listens in
            the background and never records to disk.
          </small>
        </div>
        <label className="wake-switch" htmlFor="settings-wake">
          <input
            type="checkbox"
            id="settings-wake"
            checked={enabled}
            onChange={(event) => void toggle(event.target.checked)}
          />
          <span>{enabled ? 'Listening' : 'Off'}</span>
        </label>
      </div>

      <div className="wake-meters">
        <div className={`wake-meter${ready ? ' is-ready' : ''}`}>
          <span>Phrase clips</span>
          <strong>
            {phraseClips}
            <em>/{model?.min_positives ?? 3}</em>
          </strong>
        </div>
        <div className={`wake-meter${otherClips >= (model?.min_negatives ?? 3) ? ' is-ready' : ''}`}>
          <span>Other clips</span>
          <strong>
            {otherClips}
            <em>/{model?.min_negatives ?? 3}</em>
          </strong>
        </div>
        <div className="wake-meter">
          <span>Held-out accuracy</span>
          <strong>
            {model?.holdout_accuracy == null
              ? '—'
              : `${Math.round(model.holdout_accuracy * 100)}%`}
          </strong>
        </div>
        <div className="wake-meter">
          <span>Threshold</span>
          <strong>{model && ready ? model.threshold.toFixed(2) : '—'}</strong>
        </div>
      </div>

      {enabled && (
        <div className="wake-live">
          <span className={`wake-dot${status?.running ? ' is-live' : ''}`} />
          {status?.running
            ? `Listening${status.device ? ` on ${status.device}` : ''} · ${status.hits} trigger${
                status.hits === 1 ? '' : 's'
              } · ${status.windows_scored} windows, ${status.voiced_windows} with sound`
            : status?.error || 'Listener stopped.'}
        </div>
      )}

      <div className="wake-actions">
        <button
          type="button"
          className="wake-btn is-primary"
          disabled={recording || busy !== ''}
          onClick={() => void teach('phrase')}
        >
          <Mic size={14} />
          {busy === 'phrase' ? 'Recording…' : 'Teach the phrase'}
        </button>
        <button
          type="button"
          className="wake-btn"
          disabled={recording || busy !== ''}
          onClick={() => void teach('other')}
        >
          {busy === 'other' ? 'Recording…' : 'Teach “not the phrase”'}
        </button>
        <button
          type="button"
          className="wake-btn"
          disabled={recording || busy !== '' || !ready}
          onClick={() => void check()}
        >
          <Crosshair size={14} />
          {busy === 'check' ? 'Scoring…' : 'Test it'}
        </button>
        <button
          type="button"
          className="wake-btn"
          disabled={recording || busy !== ''}
          onClick={() => void retrain()}
        >
          {busy === 'train' ? 'Training…' : 'Retrain'}
        </button>
        <button
          type="button"
          className="wake-btn is-quiet"
          disabled={busy !== ''}
          onClick={() => void reset()}
        >
          <RotateCcw size={13} />
          Reset
        </button>
      </div>

      {recording && (
        <div className="wake-capture">
          <div className="wake-capture-bar" style={{ width: `${recorder.level * 100}%` }} />
          <span>
            <Square size={11} /> Say it now — {(recorder.remaining / 1000).toFixed(1)}s
          </span>
        </div>
      )}

      {lastScore !== null && (
        <div className="wake-score">
          Score {lastScore.toFixed(2)} against threshold{' '}
          {model ? model.threshold.toFixed(2) : '—'}
        </div>
      )}
      {notice && <p className="wake-notice">{notice}</p>}
      {(error || recorder.error) && <p className="wake-error">{error || recorder.error}</p>}
      {!ready && (
        <p className="wake-hint">
          Teach at least {model?.min_positives ?? 3} recordings of “Hey Aegis” and{' '}
          {model?.min_negatives ?? 3} of something else. It retrains after every clip, so
          it starts working as you teach it.
        </p>
      )}
    </div>
  );
}
