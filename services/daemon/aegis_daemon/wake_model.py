"""A small, genuinely trainable wake-word model.

The phrase is fixed and the speaker is the machine's owner, so the honest way
to recognise "Hey Aegis" locally is a linear classifier over MFCC statistics
rather than a large pre-trained network.  It trains in milliseconds on the
machine it runs on and improves every time the user teaches it a sample.

Two classes are learned:

* **positive** — recordings the user made of themselves saying the phrase.
* **negative** — everything else: other speech, room noise, and the hard cases
  ("aegis" alone, "hey" alone) which the user can also label.

Training is closed-form (regularised least squares / ridge regression), so
there is no random seed, no epoch budget, and no way for a "training run" to
silently do nothing.  Every number the UI shows — sample counts, held-out
accuracy, the decision threshold — comes from this arithmetic.

Weights live in ``<AEGIS_HOME>/wake/`` as plain JSON next to the samples, so
they survive restarts and can be inspected.
"""

from __future__ import annotations

import json
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from . import wake_audio
from .db import aegis_home

# Ridge penalty.  Small enough to fit a handful of utterances, large enough
# that a session with two samples does not produce a wild boundary.
RIDGE = 0.35
# Below this many labelled samples on either side the model refuses to claim it
# is ready; a one-class model would fire on everything.
MIN_POSITIVES = 3
MIN_NEGATIVES = 3
# Frames below this RMS are treated as silence and never fed to the model.
SILENCE_RMS = 0.004
_LOCK = threading.Lock()


def wake_dir() -> Path:
    path = aegis_home() / "wake"
    path.mkdir(parents=True, exist_ok=True)
    return path


def model_path() -> Path:
    return wake_dir() / "model.json"


def samples_path() -> Path:
    return wake_dir() / "samples.jsonl"


def _append_sample(vector: np.ndarray, label: int, note: str) -> None:
    record = {
        "t": time.time(),
        "label": int(label),
        "note": note,
        "v": [round(float(x), 5) for x in vector.tolist()],
    }
    with samples_path().open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(record, separators=(",", ":")) + "\n")


def load_samples() -> list[dict]:
    path = samples_path()
    if not path.exists():
        return []
    rows: list[dict] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            row = json.loads(line)
            rows.append({"label": int(row["label"]), "v": np.asarray(row["v"], dtype=np.float64)})
        except (ValueError, KeyError, TypeError):
            continue
    return rows


def clear_samples() -> None:
    with _LOCK:
        for path in (samples_path(), model_path()):
            try:
                path.unlink()
            except FileNotFoundError:
                pass


@dataclass
class WakeModel:
    weights: np.ndarray | None = None
    bias: float = 0.0
    threshold: float = 0.5
    positives: int = 0
    negatives: int = 0
    trained_at: float = 0.0
    train_accuracy: float = 0.0
    holdout_accuracy: float | None = None

    @property
    def ready(self) -> bool:
        return (
            self.weights is not None
            and self.positives >= MIN_POSITIVES
            and self.negatives >= MIN_NEGATIVES
        )

    def score(self, vector: np.ndarray) -> float:
        if self.weights is None:
            return 0.0
        return float(vector @ self.weights + self.bias)

    def status(self) -> dict:
        return {
            "ready": self.ready,
            "positives": self.positives,
            "negatives": self.negatives,
            "min_positives": MIN_POSITIVES,
            "min_negatives": MIN_NEGATIVES,
            "threshold": round(self.threshold, 4),
            "train_accuracy": round(self.train_accuracy, 4),
            "holdout_accuracy": (
                round(self.holdout_accuracy, 4)
                if self.holdout_accuracy is not None
                else None
            ),
            "trained_at": self.trained_at,
            "dimensions": 0 if self.weights is None else int(self.weights.shape[0]),
        }


_CACHE: dict[str, WakeModel | None] = {"model": None}


def _zero() -> WakeModel:
    return WakeModel()


def load_model() -> WakeModel:
    """Read trained weights from disk, caching until the file changes."""
    if _CACHE["model"] is not None and _CACHE["model"].trained_at:
        return _CACHE["model"]
    path = model_path()
    model = _zero()
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            weights = np.asarray(data.get("weights", []), dtype=np.float64)
            model = WakeModel(
                weights=weights if weights.size else None,
                bias=float(data.get("bias", 0.0)),
                threshold=float(data.get("threshold", 0.5)),
                positives=int(data.get("positives", 0)),
                negatives=int(data.get("negatives", 0)),
                trained_at=float(data.get("trained_at", 0.0)),
                train_accuracy=float(data.get("train_accuracy", 0.0)),
                holdout_accuracy=(
                    None
                    if data.get("holdout_accuracy") is None
                    else float(data["holdout_accuracy"])
                ),
            )
        except (OSError, ValueError, TypeError):
            model = _zero()
    _CACHE["model"] = model
    return model


def _fit(features: np.ndarray, labels: np.ndarray) -> tuple[np.ndarray, float]:
    """Ridge regression to +/-1 targets, solved in closed form."""
    design = np.hstack([features, np.ones((features.shape[0], 1))])
    targets = np.where(labels > 0, 1.0, -1.0)
    gram = design.T @ design
    penalty = RIDGE * np.eye(gram.shape[0])
    penalty[-1, -1] = 0.0  # never penalise the bias
    solution = np.linalg.solve(gram + penalty, design.T @ targets)
    return solution[:-1], float(solution[-1])


def _pick_threshold(scores: np.ndarray, labels: np.ndarray) -> float:
    """Cut placed *between* the classes, not at the edge of the score range.

    Candidate cuts are the midpoints between adjacent distinct scores.  A cut
    at the extreme low end would score 100% on this data and fire on every
    sound, so the winning cut is chosen by balanced accuracy first and by
    separated margin second.
    """
    unique = np.unique(np.round(scores, 6))
    if unique.size == 0:
        return 0.0
    if unique.size == 1:
        return float(unique[0])

    candidates = (unique[:-1] + unique[1:]) / 2.0
    positives = labels > 0
    total_pos, total_neg = int(positives.sum()), int((~positives).sum())

    best_cut, best_key = float(candidates[0]), (-1.0, -1.0)
    for cut in candidates:
        hit = ((scores >= cut) & positives).sum() / max(1, total_pos)
        miss = ((scores < cut) & ~positives).sum() / max(1, total_neg)
        balanced = float(hit + miss)
        # Margin: distance from the cut to the nearest sample on either side.
        margin = float(np.min(np.abs(scores - cut)))
        key = (balanced, margin)
        if key > best_key:
            best_cut, best_key = float(cut), key
    return best_cut


def train() -> dict:
    """Retrain from stored samples. Returns the fresh model status."""
    rows = load_samples()
    if not rows:
        return {"ok": False, "reason": "no samples recorded yet", **load_model().status()}

    features = np.vstack([row["v"] for row in rows])
    labels = np.asarray([row["label"] for row in rows], dtype=np.int64)

    positives = int((labels > 0).sum())
    negatives = int((labels <= 0).sum())
    if positives < MIN_POSITIVES or negatives < MIN_NEGATIVES:
        return {
            "ok": False,
            "reason": (
                f"need at least {MIN_POSITIVES} phrase samples and "
                f"{MIN_NEGATIVES} other samples"
            ),
            **load_model().status(),
        }

    weights, bias = _fit(features, labels)
    scores = features @ weights + bias
    threshold = _pick_threshold(scores, labels)
    predicted = scores >= threshold
    actual = labels > 0
    train_accuracy = float((predicted == actual).mean())

    # Honest held-out estimate: leave-one-out over the same closed form.
    holdout: float | None = None
    if features.shape[0] >= 8:
        correct = 0
        for i in range(features.shape[0]):
            mask = np.ones(features.shape[0], dtype=bool)
            mask[i] = False
            if len(set(labels[mask].tolist())) < 2:
                continue
            w, b = _fit(features[mask], labels[mask])
            cut = _pick_threshold(features[mask] @ w + b, labels[mask])
            guess = (features[i] @ w + b) >= cut
            correct += int(guess == (labels[i] > 0))
        holdout = correct / features.shape[0]

    model = WakeModel(
        weights=weights,
        bias=bias,
        threshold=threshold,
        positives=positives,
        negatives=negatives,
        trained_at=time.time(),
        train_accuracy=train_accuracy,
        holdout_accuracy=holdout,
    )

    payload = {
        "weights": [round(float(w), 6) for w in weights.tolist()],
        "bias": round(bias, 6),
        "threshold": round(threshold, 6),
        "positives": positives,
        "negatives": negatives,
        "trained_at": model.trained_at,
        "train_accuracy": train_accuracy,
        "holdout_accuracy": holdout,
    }
    with _LOCK:
        model_path().write_text(json.dumps(payload, indent=2), encoding="utf-8")
        _CACHE["model"] = model
    return {"ok": True, **model.status()}


def add_sample(audio: np.ndarray, label: int, note: str = "") -> dict:
    """Learn from one recording and retrain immediately.

    Retraining on every sample is cheap here (a few hundred floats) and means
    the user sees the model improve as they teach it, instead of after an
    unexplained "train" step.
    """
    signal = wake_audio.to_float(audio)
    if signal.size == 0:
        return {"ok": False, "reason": "empty recording"}
    rms = float(np.sqrt(np.mean(signal ** 2)))
    if rms < SILENCE_RMS:
        return {"ok": False, "reason": "recording was silent"}

    vector = wake_audio.pool(wake_audio.mfcc(signal))
    _append_sample(vector, label, note)
    result = train()
    return {**result, "rms": round(rms, 5)}


def score_recording(audio: np.ndarray) -> dict:
    """Score one recording against the current model."""
    model = load_model()
    signal = wake_audio.to_float(audio)
    if signal.size == 0:
        return {"ok": False, "reason": "empty recording"}
    rms = float(np.sqrt(np.mean(signal ** 2)))
    if rms < SILENCE_RMS:
        # Silence carries no phrase; report it instead of scoring noise floors.
        return {
            "ok": True,
            "score": 0.0,
            "threshold": round(model.threshold, 4),
            "matched": False,
            "ready": model.ready,
            "reason": "silent",
        }
    vector = wake_audio.pool(wake_audio.mfcc(signal))
    score = model.score(vector)
    return {
        "ok": True,
        "score": round(score, 4),
        "threshold": round(model.threshold, 4),
        "matched": bool(model.ready and score >= model.threshold),
        "ready": model.ready,
        "rms": round(rms, 5),
    }
