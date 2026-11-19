"""Always-on listener for the trained wake word.

The listener owns a microphone stream and scores short sliding windows against
the trained model.  It exists only while the user has the setting on, and it
never records to disk: audio lives in memory for a couple of seconds, is scored,
and is discarded.

Two guards keep it usable rather than annoying:

* a minimum score (the model's own tuned threshold) — no guessing;
* a refractory window after a hit, so one utterance cannot fire twice.

If the model is not trained yet, the listener still runs and reports that it is
waiting for samples, so the settings page can explain what to do instead of
showing a dead toggle.
"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from typing import Callable

import numpy as np

from . import wake_audio, wake_model

CHUNK_SECONDS = 0.5
WINDOW_SECONDS = 1.6
STRIDE_SECONDS = 0.4
REFRACTORY_SECONDS = 2.5


@dataclass
class ListenerState:
    running: bool = False
    ready: bool = False
    error: str = ""
    device: str = ""
    hits: int = 0
    windows_scored: int = 0
    voiced_windows: int = 0
    last_score: float = 0.0
    last_hit_at: float = 0.0
    started_at: float = 0.0
    threshold: float = 0.5
    peaks: list[float] = field(default_factory=list)


class WakeListener:
    def __init__(self, on_wake: Callable[[float], None] | None = None) -> None:
        self._on_wake = on_wake
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self.state = ListenerState()

    # -- lifecycle ---------------------------------------------------------
    def start(self) -> dict:
        with self._lock:
            if self.state.running:
                return self.status()
            self._stop.clear()
            self.state = ListenerState(running=True, started_at=time.time())
            self._thread = threading.Thread(
                target=self._loop, name="aegis-wake-word", daemon=True
            )
            self._thread.start()
        # Give the capture thread a moment to fail fast on a missing device.
        time.sleep(0.15)
        return self.status()

    def stop(self) -> dict:
        with self._lock:
            self._stop.set()
            self.state.running = False
            self._thread = None
        return self.status()

    def status(self) -> dict:
        model = wake_model.load_model()
        with self._lock:
            self.state.ready = model.ready
            self.state.threshold = model.threshold
            return {
                "running": self.state.running,
                "ready": self.state.ready,
                "error": self.state.error,
                "device": self.state.device,
                "hits": self.state.hits,
                "windows_scored": self.state.windows_scored,
                "voiced_windows": self.state.voiced_windows,
                "last_score": round(self.state.last_score, 4),
                "last_hit_at": self.state.last_hit_at,
                "started_at": self.state.started_at,
                "threshold": round(self.state.threshold, 4),
                "recent_peaks": [round(p, 3) for p in self.state.peaks[-20:]],
                "model": model.status(),
            }

    # -- capture -----------------------------------------------------------
    def _open_stream(self):
        import pyaudio

        audio = pyaudio.PyAudio()
        try:
            info = audio.get_default_input_device_info()
            self.state.device = str(info.get("name", ""))[:60]
        except Exception:  # noqa: BLE001 - device name is cosmetic
            self.state.device = ""
        stream = audio.open(
            format=pyaudio.paInt16,
            channels=1,
            rate=wake_audio.SAMPLE_RATE,
            input=True,
            frames_per_buffer=int(wake_audio.SAMPLE_RATE * CHUNK_SECONDS),
        )
        return audio, stream

    def _loop(self) -> None:
        try:
            audio, stream = self._open_stream()
        except Exception as error:  # noqa: BLE001 - surfaced to the UI
            self.state.error = f"microphone unavailable: {error}"
            self.state.running = False
            return

        buffer = np.zeros(0, dtype=np.float32)
        window = int(WINDOW_SECONDS * wake_audio.SAMPLE_RATE)
        stride = int(STRIDE_SECONDS * wake_audio.SAMPLE_RATE)

        try:
            while not self._stop.is_set():
                try:
                    raw = stream.read(int(wake_audio.SAMPLE_RATE * CHUNK_SECONDS),
                                      exception_on_overflow=False)
                except Exception as error:  # noqa: BLE001
                    self.state.error = f"capture failed: {error}"
                    break
                buffer = np.concatenate(
                    [buffer, wake_audio.to_float(np.frombuffer(raw, dtype="<i2"),
                                                 dtype=np.int16)]
                )
                if buffer.size < window:
                    continue

                while buffer.size >= window:
                    chunk = buffer[:window]
                    buffer = buffer[stride:]
                    self._score(chunk)
        finally:
            try:
                stream.stop_stream()
                stream.close()
                audio.terminate()
            except Exception:  # noqa: BLE001 - best-effort teardown
                pass
            self.state.running = False

    def _score(self, chunk: np.ndarray) -> None:
        # Every window that reaches the model counts as processed work; the UI
        # needs that to tell "listening and quiet" from "not running at all".
        self.state.windows_scored += 1
        rms = float(np.sqrt(np.mean(chunk ** 2)))
        if rms < wake_model.SILENCE_RMS:
            return
        self.state.voiced_windows += 1
        model = wake_model.load_model()
        if not model.ready:
            return

        score = model.score(wake_audio.pool(wake_audio.mfcc(chunk)))
        self.state.last_score = score
        self.state.peaks.append(score)
        if score < model.threshold:
            return
        if time.time() - self.state.last_hit_at < REFRACTORY_SECONDS:
            return

        self.state.last_hit_at = time.time()
        self.state.hits += 1
        if self._on_wake:
            try:
                self._on_wake(score)
            except Exception:  # noqa: BLE001 - a bad callback must not stop capture
                pass


LISTENER = WakeListener()


def set_wake_handler(handler: Callable[[float], None]) -> None:
    LISTENER._on_wake = handler  # noqa: SLF001 - single owner, set once at wiring
