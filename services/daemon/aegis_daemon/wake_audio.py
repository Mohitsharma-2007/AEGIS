"""Wake-word audio capture and feature extraction.

A wake word does not need a large model: the vocabulary is one phrase, the
speaker is the machine's owner, and the decision is binary.  This module turns
microphone audio into a compact acoustic fingerprint (mel-filterbank energies
reduced by a DCT, i.e. MFCCs) with numpy only — no scipy, no torch.

The fingerprint is what the classifier in ``wake_model`` learns from, and what
the always-on listener scores against.  Everything here is deterministic, so a
recording made while training is scored exactly the same way at run time.

Audio is captured mono at 16 kHz, which is the rate the existing
faster-whisper pipeline uses.
"""

from __future__ import annotations

import io
import wave
from typing import Iterator

import numpy as np

SAMPLE_RATE = 16_000
FRAME_MS = 25
HOP_MS = 10
N_FFT = 512
N_MELS = 26
N_MFCC = 13
PRE_EMPHASIS = 0.97


def frame_length(sample_rate: int = SAMPLE_RATE) -> int:
    return int(sample_rate * FRAME_MS / 1000)


def hop_length(sample_rate: int = SAMPLE_RATE) -> int:
    return int(sample_rate * HOP_MS / 1000)


def _hz_to_mel(hz: np.ndarray | float) -> np.ndarray:
    return 2595.0 * np.log10(1.0 + np.asarray(hz, dtype=np.float64) / 700.0)


def _mel_to_hz(mel: np.ndarray) -> np.ndarray:
    return 700.0 * (10.0 ** (mel / 2595.0) - 1.0)


def mel_filterbank(sample_rate: int = SAMPLE_RATE, n_fft: int = N_FFT,
                   n_mels: int = N_MELS) -> np.ndarray:
    """Triangular mel filters, shape ``(n_mels, n_fft // 2 + 1)``."""
    low, high = _hz_to_mel(0.0), _hz_to_mel(sample_rate / 2.0)
    edges = _mel_to_hz(np.linspace(low, high, n_mels + 2))
    bins = np.floor((n_fft + 1) * edges / sample_rate).astype(int)
    bins = np.clip(bins, 0, n_fft // 2)
    bank = np.zeros((n_mels, n_fft // 2 + 1), dtype=np.float64)
    for i in range(n_mels):
        left, centre, right = bins[i], bins[i + 1], bins[i + 2]
        if centre == left:
            centre = min(left + 1, n_fft // 2)
        if right == centre:
            right = min(centre + 1, n_fft // 2)
        for k in range(left, centre):
            bank[i, k] = (k - left) / max(1, centre - left)
        for k in range(centre, right):
            bank[i, k] = (right - k) / max(1, right - centre)
    return bank


_BANK = mel_filterbank()


def to_float(samples: np.ndarray, dtype: np.dtype | None = None) -> np.ndarray:
    """Normalise any PCM representation to float32 in [-1, 1]."""
    audio = np.asarray(samples)
    if dtype is None:
        dtype = audio.dtype
    if np.issubdtype(dtype, np.floating):
        return audio.astype(np.float32, copy=False)
    if dtype == np.uint8:
        return ((audio.astype(np.float32) - 128.0) / 128.0)
    if dtype == np.int16:
        return audio.astype(np.float32) / 32768.0
    if dtype == np.int32:
        return audio.astype(np.float32) / 2147483648.0
    peak = float(np.max(np.abs(audio))) or 1.0
    return (audio.astype(np.float32) / peak)


def mfcc(audio: np.ndarray, sample_rate: int = SAMPLE_RATE) -> np.ndarray:
    """MFCC sequence for a mono float signal, shape ``(frames, N_MFCC)``.

    Silence is not special-cased: the caller decides what to do with a flat
    frame.  Returning the true frames keeps training and scoring identical.
    """
    signal = to_float(audio).astype(np.float64)
    if signal.size == 0:
        return np.zeros((0, N_MFCC), dtype=np.float32)

    # Pre-emphasis lifts the consonant energy that distinguishes "aegis".
    signal = np.append(signal[0], signal[1:] - PRE_EMPHASIS * signal[:-1])

    flen, hop = frame_length(sample_rate), hop_length(sample_rate)
    if signal.size < flen:
        signal = np.pad(signal, (0, flen - signal.size))
    count = 1 + (signal.size - flen) // hop
    idx = np.arange(flen)[None, :] + hop * np.arange(count)[:, None]
    frames = signal[idx] * np.hamming(flen)[None, :]

    spectrum = np.abs(np.fft.rfft(frames, n=N_FFT)) ** 2
    mel = spectrum @ _BANK.T
    log_mel = np.log(np.maximum(mel, 1e-10))

    # Orthonormal DCT-II keeps the coefficients comparable across recordings.
    k = np.arange(N_MFCC)[:, None]
    n = np.arange(N_MELS)[None, :]
    basis = np.cos(np.pi * k * (2 * n + 1) / (2 * N_MELS))
    basis *= np.sqrt(2.0 / N_MELS)
    basis[0] /= np.sqrt(2.0)
    return (log_mel @ basis.T).astype(np.float32)


def pool(coeffs: np.ndarray) -> np.ndarray:
    """Reduce an MFCC sequence to one fixed-length vector.

    Mean carries the vowel colour of the phrase, standard deviation carries how
    much it moves, and the mean of the first differences carries the syllable
    rhythm.  Together they are enough for a linear classifier on one phrase.
    """
    if coeffs.shape[0] == 0:
        return np.zeros(N_MFCC * 3, dtype=np.float32)
    mean = coeffs.mean(axis=0)
    std = coeffs.std(axis=0)
    if coeffs.shape[0] > 1:
        delta = np.diff(coeffs, axis=0).mean(axis=0)
    else:
        delta = np.zeros(N_MFCC, dtype=np.float32)
    return np.concatenate([mean, std, delta]).astype(np.float32)


def wav_bytes(audio: np.ndarray, sample_rate: int = SAMPLE_RATE) -> bytes:
    """Serialise float [-1, 1] audio to a 16-bit mono WAV payload."""
    pcm = np.clip(to_float(audio), -1.0, 1.0)
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(sample_rate)
        handle.writeframes((pcm * 32767.0).astype("<i2").tobytes())
    return buffer.getvalue()


def read_wav(data: bytes) -> tuple[np.ndarray, int]:
    """Decode a WAV payload to ``(float32 mono audio, sample rate)``."""
    with wave.open(io.BytesIO(data), "rb") as handle:
        channels = handle.getnchannels()
        width = handle.getsampwidth()
        rate = handle.getframerate()
        raw = handle.readframes(handle.getnframes())
    if width == 1:
        audio = to_float(np.frombuffer(raw, dtype=np.uint8), dtype=np.uint8)
    elif width == 2:
        audio = to_float(np.frombuffer(raw, dtype="<i2"), dtype=np.int16)
    elif width == 4:
        audio = to_float(np.frombuffer(raw, dtype="<i4"), dtype=np.int32)
    else:
        raise ValueError(f"Unsupported WAV sample width: {width} bytes")
    if channels > 1:
        audio = audio.reshape(-1, channels).mean(axis=1)
    return audio.astype(np.float32), rate


def resample(audio: np.ndarray, rate: int, target: int = SAMPLE_RATE) -> np.ndarray:
    """Linear resample; adequate for the 16 kHz fingerprints used here."""
    if rate == target or audio.size == 0:
        return audio.astype(np.float32)
    length = max(1, int(round(audio.size * target / rate)))
    src = np.linspace(0.0, 1.0, audio.size, dtype=np.float64)
    dst = np.linspace(0.0, 1.0, length, dtype=np.float64)
    return np.interp(dst, src, audio).astype(np.float32)


def windows(audio: np.ndarray, seconds: float = 1.6,
            stride: float = 0.4) -> Iterator[np.ndarray]:
    """Sliding windows over a stream, used by the listener."""
    size = int(seconds * SAMPLE_RATE)
    step = max(1, int(stride * SAMPLE_RATE))
    if audio.size < size:
        return iter(())
    starts = range(0, audio.size - size + 1, step)
    return (audio[start:start + size] for start in starts)
