"""
Ages 100% Local GPU Voice Sidecar (RTX 5050 CUDA — Zero Cloud Dependency)
- STT: Local faster-whisper (large-v3-turbo on CUDA / small int8 fallback) for English, Hindi & Hinglish.
- TTS: Unified Local Kokoro-82M int8 ONNX (warm af_bella/af_heart English + hf_alpha/hf_beta Hindi with
       natural Hinglish code-switching and cosine crossfade) + single-voice Piper fallback.
"""
import asyncio
import inspect
import io
import os
import re
import site
import sys
import tempfile
import wave
from pathlib import Path
from typing import Optional

# Register NVIDIA cuBLAS / cuDNN DLL directories from the Python venv BEFORE importing ctranslate2/faster_whisper
if sys.platform == "win32":
    _dll_dirs = []
    for _sp in list(site.getsitepackages()) + [sys.prefix]:
        _nv_root = Path(_sp) / "nvidia"
        if _nv_root.exists():
            for _sub in _nv_root.iterdir():
                _bin = _sub / "bin"
                if _bin.exists():
                    _dll_dirs.append(str(_bin))
        _ct2 = Path(_sp) / "ctranslate2"
        if _ct2.exists():
            _dll_dirs.append(str(_ct2))
    if _dll_dirs:
        os.environ["PATH"] = os.pathsep.join(_dll_dirs) + os.pathsep + os.environ.get("PATH", "")
        for _d in _dll_dirs:
            try:
                os.add_dll_directory(_d)
            except Exception:
                pass

from fastapi import FastAPI, File, Form, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel

AEGIS2_DAEMON = Path(r"D:\Aegis 2\aegis\services\daemon")
if AEGIS2_DAEMON.exists() and str(AEGIS2_DAEMON) not in sys.path:
    sys.path.insert(0, str(AEGIS2_DAEMON))

VOICES_DIR = Path(os.environ.get("VOICES_DIR", str(AEGIS2_DAEMON / "voices")))
if VOICES_DIR.exists():
    os.environ.setdefault("VOICES_DIR", str(VOICES_DIR))

app = FastAPI(title="Ages Local CUDA Voice Sidecar", version="3.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

_whisper_model = None
_whisper_info = {"device": "unloaded", "model": "unloaded"}
_kokoro_engine = None
_piper_voices = {}
_native_kokoro = None
_native_kokoro_failed = False
_kokoro_voice_cache = {}
_tts_mem_cache = {}

# Strictly UNAMBIGUOUS Romanized Hindi/Hinglish markers (NEVER include English words like "the", "hi", "me", "to", "us", "is", "no")
HINGLISH_MARKERS = frozenset({
    "hai", "hain", "hoon", "hun", "tha", "thi", "karo", "karna", "kholo", "dikhao", "batao", "dekho",
    "suno", "mera", "meri", "mere", "tum", "tera", "teri", "aap", "aapka", "aapki", "hum", "kya",
    "kaisa", "kaise", "kyun", "kyon", "nahi", "nahin", "haan", "abhi", "toh", "bhi", "aur", "yaar",
    "bhai", "acha", "achha", "theek", "thik", "sahi", "bahut", "thoda", "sab", "kuch", "yahan", "wahan",
    "isko", "usko", "mujhe", "tumhe", "samjhe", "samjho", "bolo", "likho", "chalo", "ruko", "jaldi",
    "wala", "wali", "wale", "banao", "lagao", "hatao", "jodo", "daalo", "padho", "awaz", "naam",
    "kaam", "karwa", "banwa", "band", "shuru", "chalu", "khul", "raha", "rahi", "rahe", "hoga",
    "hogi", "honge", "diya", "liya", "kiya", "gaya", "gayi", "gaye", "bilkul", "zaroor", "namaste",
    "dhanyavaad", "shukriya", "madad", "samajh", "dost", "aaj", "kal", "phir", "fir", "lekin", "magar",
})

# High-frequency Hinglish -> Devanagari phonetic map so Kokoro pronounces Hinglish words naturally in Hindi
# while keeping English technical words (Chrome, Aegis, API, Whiteboard) in natural English!
HINGLISH_TO_DEVANAGARI = {
    "namaste": "नमस्ते", "haan": "हाँ", "nahi": "नहीं", "nahin": "नहीं", "theek": "ठीक", "thik": "ठीक",
    "hai": "है", "hain": "हैं", "hoon": "हूँ", "hun": "हूँ", "tha": "था", "thi": "थी", "kya": "क्या",
    "kaise": "कैसे", "kaisa": "कैसा", "kyun": "क्यूँ", "kyon": "क्यों", "abhi": "अभी", "toh": "तो",
    "bhi": "भी", "aur": "और", "yaar": "यार", "bhai": "भाई", "acha": "अच्छा", "achha": "अच्छा",
    "sahi": "सही", "bahut": "बहुत", "thoda": "थोड़ा", "sab": "सब", "kuch": "कुछ", "yahan": "यहाँ",
    "wahan": "वहाँ", "isko": "इसको", "usko": "उसको", "mujhe": "मुझे", "tumhe": "तुम्हें", "mera": "मेरा",
    "meri": "मेरी", "mere": "मेरे", "aap": "आप", "aapka": "आपका", "aapki": "आपकी", "hum": "हम",
    "tum": "तुम", "karo": "करो", "karna": "करना", "kholo": "खोलो", "dikhao": "दिखाओ", "batao": "बताओ",
    "dekho": "देखो", "suno": "सुनो", "bolo": "बोलो", "likho": "लिखो", "chalo": "चलो", "ruko": "रुको",
    "jaldi": "जल्दी", "banao": "बनाओ", "lagao": "लगाओ", "hatao": "हटाओ", "jodo": "जोड़ो", "daalo": "डालो",
    "padho": "पढ़ो", "naam": "नाम", "kaam": "काम", "band": "बंद", "shuru": "शुरू", "chalu": "चालू",
    "raha": "रहा", "rahi": "रही", "rahe": "रहे", "hoga": "होगा", "hogi": "होगी", "diya": "दिया",
    "liya": "लिया", "kiya": "किया", "gaya": "गया", "gayi": "गई", "gaye": "गए", "bilkul": "बिल्कुल",
    "zaroor": "ज़रूर", "shukriya": "शुक्रिया", "dhanyavaad": "धन्यवाद", "madad": "मदद", "samajh": "समझ",
    "aaj": "आज", "kal": "कल", "phir": "फिर", "fir": "फिर", "lekin": "लेकिन", "maine": "मैंने",
    "aapne": "आपने", "humne": "हमने", "kar": "कर", "ho": "हो", "ke": "के", "ka": "का", "ki": "की",
    "mein": "में", "se": "से", "par": "पर", "ko": "को", "ne": "ने", "ye": "ये", "yeh": "यह", "woh": "वह",
}

DEFAULT_WHISPER_PROMPT = (
    "Aegis, Hey Aegis, एजेस, हे एजेस, Aegis Bot, Aegis Whiteboard, Aegis Motion, Aegis Meeting, "
    "Aegis Docs, Aegis Sheets, Aegis Research, Aegis Science, Google Meet, Cloud VM, This PC, "
    "Linux GUI, Browser, Hindi, Hinglish, English. नमस्ते, ठीक है, खोलो, बताओ, दिखाओ।"
)

HOTWORDS_STRING = (
    "Aegis, Hey Aegis, Aegis Bot, Aegis Whiteboard, Aegis Motion, Aegis Meeting, Aegis Docs, "
    "Aegis Science, Aegis Research, Google Meet, Cloud VM, This PC, Linux GUI, Spotify, WhatsApp"
)


def sanitize_for_speech(text: str) -> str:
    text = re.sub(r"```[\s\S]*?```", " code snippet omitted ", text)
    text = re.sub(r"`([^`]+)`", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"https?://\S+", " link ", text)
    text = re.sub(r"[*_~#>|]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def detect_hinglish_romanized(text: str) -> bool:
    """True ONLY when ASCII text clearly contains >=2 distinct unambiguous Hinglish words."""
    tokens = [t.lower() for t in re.findall(r"[a-zA-Z]+", text or "")]
    if len(tokens) < 2:
        return False
    matched = {t for t in tokens if t in HINGLISH_MARKERS}
    return len(matched) >= 2 or (len(matched) >= 1 and len(tokens) <= 3 and next(iter(matched)) not in ("aaj", "kal"))


def convert_hinglish_words_to_devanagari(text: str) -> str:
    """Converts common Hinglish words in a Hinglish sentence to Devanagari while keeping English words intact."""
    def repl(match: re.Match) -> str:
        word = match.group(0)
        low = word.lower()
        return HINGLISH_TO_DEVANAGARI.get(low, word)

    return re.sub(r"\b[a-zA-Z]+\b", repl, text)


def get_whisper_model():
    global _whisper_model, _whisper_info
    if _whisper_model is None:
        import ctranslate2
        from faster_whisper import WhisperModel  # type: ignore

        has_cuda = ctranslate2.get_cuda_device_count() > 0
        device = "cuda" if (has_cuda and os.environ.get("AGES_VOICE_DEVICE", "auto") != "cpu") else "cpu"
        compute_type = "int8_float16" if device == "cuda" else "int8"
        model_id = os.environ.get("AGES_WHISPER_MODEL", "large-v3-turbo" if device == "cuda" else "small")
        try:
            _whisper_model = WhisperModel(model_id, device=device, compute_type=compute_type, local_files_only=True)
        except Exception:
            try:
                _whisper_model = WhisperModel("small", device=device, compute_type=compute_type, local_files_only=True)
                model_id = "small"
            except Exception:
                _whisper_model = WhisperModel(model_id, device=device, compute_type=compute_type)
        _whisper_info = {"device": device, "model": model_id, "compute": compute_type}
    return _whisper_model


def get_native_kokoro():
    """Unified lightweight local Kokoro-82M int8 ONNX engine (English + Hindi + Hinglish in one consistent voice)."""
    global _native_kokoro, _native_kokoro_failed
    if _native_kokoro_failed:
        return None
    if _native_kokoro is not None:
        return _native_kokoro
    try:
        from kokoro_onnx import Kokoro  # type: ignore

        kdir = VOICES_DIR / "kokoro"
        int8_m = kdir / "kokoro-v1.0.int8.onnx"
        full_m = kdir / "kokoro-v1.0.onnx"
        vbin = kdir / "voices-v1.0.bin"
        chosen = int8_m if int8_m.exists() else full_m
        if chosen.exists() and vbin.exists():
            _native_kokoro = Kokoro(str(chosen), str(vbin))
            return _native_kokoro
    except Exception as exc:
        print(f"[Ages Voice] Kokoro init error: {exc}", file=sys.stderr, flush=True)
    _native_kokoro_failed = True
    return None


def _resolve_warm_voice_vector(kokoro, voice_id: str, lang_kind: str):
    key = f"{voice_id}:{lang_kind}"
    if key in _kokoro_voice_cache:
        return _kokoro_voice_cache[key]
    v_lc = (voice_id or "").lower()
    is_male = any(m in v_lc for m in ("madhur", "prabhat", "daniel", "george", "michael", "adam", "hm_", "am_", "bm_"))
    try:
        if lang_kind == "hi":
            vec = (
                (0.70 * kokoro.get_voice_style("hm_omega") + 0.30 * kokoro.get_voice_style("am_michael"))
                if is_male
                else (0.72 * kokoro.get_voice_style("hf_alpha") + 0.18 * kokoro.get_voice_style("hf_beta") + 0.10 * kokoro.get_voice_style("af_bella"))
            )
        else:
            vec = (
                (0.60 * kokoro.get_voice_style("bm_daniel") + 0.40 * kokoro.get_voice_style("am_michael"))
                if is_male
                else (0.55 * kokoro.get_voice_style("af_bella") + 0.30 * kokoro.get_voice_style("bf_emma") + 0.15 * kokoro.get_voice_style("af_heart"))
            )
        _kokoro_voice_cache[key] = vec
        return vec
    except Exception:
        return "hf_alpha" if lang_kind == "hi" else "af_bella"


def _split_script_segments(text: str, language: str = "auto"):
    """Splits text into clean Devanagari ('hi') and Latin ('en') spans; transliterates Romanized Hinglish first."""
    value = (text or "").strip()
    if not value:
        return []
    has_devanagari = any("\u0900" <= c <= "\u097F" for c in value)
    if not has_devanagari and detect_hinglish_romanized(value):
        value = convert_hinglish_words_to_devanagari(value)

    runs = []
    cur = []
    cur_kind = None
    for ch in value:
        kind = "hi" if "\u0900" <= ch <= "\u097F" else ("en" if ch.isascii() and ch.isalpha() else None)
        if kind and cur_kind and kind != cur_kind:
            seg = "".join(cur).strip()
            if seg and any(c.isalpha() or c.isdigit() for c in seg):
                runs.append((seg, cur_kind))
            cur = []
        if kind:
            cur_kind = kind
        cur.append(ch)
    tail = "".join(cur).strip()
    if tail and any(c.isalpha() or c.isdigit() for c in tail):
        default_kind = "hi" if (language or "").lower().startswith("hi") and has_devanagari else "en"
        runs.append((tail, cur_kind or default_kind))
    return runs


def pcm16_to_wav_bytes(pcm: bytes, sample_rate: int = 24000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm)
    return buf.getvalue()


def synthesize_warm_local_kokoro(text: str, voice_id: str, language: str, speed: float) -> Optional[bytes]:
    import numpy as np

    k = get_native_kokoro()
    if k is None:
        return None
    segments = _split_script_segments(text, language)
    if not segments:
        return None
    sr_out = 24000
    assembled = []
    fade_len = int(sr_out * 0.008)
    pause_len = int(sr_out * 0.020)
    base_speed = max(0.88, min(1.30, float(speed or 1.08)))

    for idx, (seg, kind) in enumerate(segments):
        lang_code = "hi" if kind == "hi" else "en-us"
        v_key = "hi" if kind == "hi" else "en"
        vec = _resolve_warm_voice_vector(k, voice_id, v_key)
        seg_speed = base_speed * (0.96 if kind == "hi" else 1.0)
        try:
            samples, sr = k.create(seg, voice=vec, speed=seg_speed, lang=lang_code)
        except Exception:
            if kind == "hi":
                samples, sr = k.create(seg, voice=_resolve_warm_voice_vector(k, voice_id, "en"), speed=seg_speed, lang="en-us")
            else:
                continue
        sr_out = int(sr or 24000)
        arr = np.asarray(samples, dtype=np.float32)
        if arr.size < 32:
            continue
        peak = float(np.max(np.abs(arr))) or 1.0
        if peak > 0.92:
            arr = arr * (0.90 / peak)
        fl = min(fade_len, arr.size // 4)
        if fl > 4:
            ramp = 0.5 * (1.0 - np.cos(np.linspace(0.0, np.pi, fl, dtype=np.float32)))
            arr[:fl] *= ramp
            arr[-fl:] *= ramp[::-1]
        assembled.append(arr)
        if idx < len(segments) - 1:
            assembled.append(np.zeros(pause_len, dtype=np.float32))
    if not assembled:
        return None
    merged = np.concatenate(assembled)
    pcm16 = (np.clip(merged, -1.0, 1.0) * 32767.0).astype(np.int16).tobytes()
    return pcm16_to_wav_bytes(pcm16, sr_out)


def synthesize_with_piper(text: str, lang: str) -> Optional[bytes]:
    """Single consistent local Piper fallback (hi_IN-priyamvada-medium for Devanagari Hindi, en_US-amy-medium for English)."""
    try:
        from piper import PiperVoice  # type: ignore

        has_devanagari = any("\u0900" <= c <= "\u097F" for c in (text or ""))
        voice_name = "hi_IN-priyamvada-medium.onnx" if has_devanagari else "en_US-amy-medium.onnx"
        model_path = VOICES_DIR / voice_name
        if not model_path.exists():
            model_path = VOICES_DIR / ("hi_IN-pratham-medium.onnx" if has_devanagari else "en_US-lessac-medium.onnx")
        if not model_path.exists():
            return None
        key = model_path.name
        voice = _piper_voices.get(key)
        if voice is None:
            voice = PiperVoice.load(str(model_path))
            _piper_voices[key] = voice
        chunks = []
        sr = getattr(getattr(voice, "config", None), "sample_rate", 22050)
        for chunk in voice.synthesize(text):
            if hasattr(chunk, "audio_int16_bytes"):
                chunks.append(chunk.audio_int16_bytes)
                if getattr(chunk, "sample_rate", None):
                    sr = chunk.sample_rate
            elif isinstance(chunk, (bytes, bytearray)):
                chunks.append(bytes(chunk))
        if not chunks:
            return None
        return pcm16_to_wav_bytes(b"".join(chunks), sr)
    except Exception:
        return None


@app.on_event("startup")
def warm_local_models():
    import threading

    def _bg_warm():
        try:
            get_native_kokoro()
        except Exception:
            pass
        try:
            get_whisper_model()
        except Exception:
            pass

    threading.Thread(target=_bg_warm, daemon=True).start()


class TtsRequest(BaseModel):
    text: str
    voice: str = "af_bella"
    language: str = "auto"
    engine: str = "kokoro-local"
    speed: float = 1.08
    emotion: str = "auto"


@app.get("/health")
def health():
    kokoro = get_native_kokoro()
    return {
        "ok": True,
        "stt": {"loaded": _whisper_model is not None, **_whisper_info},
        "tts": {
            "primary": "local-kokoro-82m-unified" if kokoro is not None else "local-piper-onnx",
            "kokoroAvailable": kokoro is not None,
            "piperAvailable": (VOICES_DIR / "en_US-amy-medium.onnx").exists() or (VOICES_DIR / "en_US-lessac-medium.onnx").exists(),
            "voicesDir": str(VOICES_DIR),
        },
    }


HALLUCINATION_RE = re.compile(
    r"^(?:thank\s+you(?:\s+very\s+much)?(?:\s+for\s+watching)?|thanks(?:\s+for\s+watching)?|please\s+subscribe|subscribe(?:\s+to\s+my\s+channel)?|smiley\s+face|hello\s+smiley|mbc(?:\s+news)?|subtitles?\s+by\s+.*|amara\.org|you|bye|okay|ok|hmm+|uh+|um+|ah+|\.+|\?+|!+)$",
    re.IGNORECASE,
)

AEGIS_ALIAS_RE = re.compile(r"\b(?:ejis|ejiz|e-jis|ajis|agis|egis|ages|edges)\b|एजेस|एजिस|एजस", re.IGNORECASE)
AEGIS_LEADING_AIS_RE = re.compile(
    r"^\s*a\s+is\s+(?:to\s+)?(?=(?:stop|abort|cancel|open|close|play|pause|resume|search|show|hide|minimize|maximize|explain|draw|annotate|check|find|run|start|tell|read|send|write|scroll|click|type|mute|unmute|switch|list|go|wait|dismiss|disappear|turn|activate|disable|enable|set|create|delete|help|see|look|watch|skip|next|previous|volume|flush|tile|spawn|add)\b)",
    re.IGNORECASE,
)


def normalize_aegis_transcript(text: str) -> str:
    if not text:
        return ""
    out = AEGIS_ALIAS_RE.sub("Aegis", text)
    out = AEGIS_LEADING_AIS_RE.sub("Aegis ", out)
    out = re.sub(r"\s{2,}", " ", out).strip()
    return out


def _check_audio_rms(path: str) -> float:
    try:
        import av  # type: ignore
        import numpy as np

        container = av.open(path)
        samples = []
        for frame in container.decode(audio=0):
            arr = frame.to_ndarray()
            if arr.dtype != np.float32:
                arr = arr.astype(np.float32) / max(1.0, float(np.iinfo(arr.dtype).max)) if np.issubdtype(arr.dtype, np.integer) else arr.astype(np.float32)
            samples.append(arr.reshape(-1))
        container.close()
        if not samples:
            return 0.0
        merged = np.concatenate(samples)
        if merged.size < 800:
            return 0.0
        return float(np.sqrt(np.mean(merged * merged)))
    except Exception:
        return 0.05


def _run_whisper_pass(model, path: str, lang_arg: Optional[str]):
    segments, info = model.transcribe(
        path,
        language=lang_arg,
        hotwords=HOTWORDS_STRING,
        initial_prompt=DEFAULT_WHISPER_PROMPT,
        beam_size=1,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 260, "threshold": 0.45},
        condition_on_previous_text=False,
        no_speech_threshold=0.55,
    )
    kept = []
    for s in segments:
        txt = (s.text or "").strip()
        if not txt:
            continue
        if getattr(s, "no_speech_prob", 0.0) > 0.65:
            continue
        if getattr(s, "avg_logprob", 0.0) < -1.15:
            continue
        kept.append(txt)
    return " ".join(kept).strip(), info


@app.post("/stt")
async def transcribe(audio: UploadFile = File(...), language: Optional[str] = Form(default=None)):
    global _whisper_model, _whisper_info
    raw = await audio.read()
    if len(raw) < 900:
        return {"ok": False, "text": "", "silent": True, "error": "Audio too short or silent"}
    ext = ".webm" if "webm" in (audio.filename or "").lower() else ".wav"
    with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
        tmp.write(raw)
        tmp_path = tmp.name
    try:
        rms = _check_audio_rms(tmp_path)
        # Fail closed on near-silence: Whisper-family models hallucinate stock phrases
        # ("thank you", "thanks for watching") when fed quiet room noise.
        if rms < 0.006:
            return {"ok": False, "text": "", "silent": True, "error": "No speech detected (silence)"}

        model = get_whisper_model()
        raw_lang = (language or "").strip().lower()
        # Explicit 'hi' or 'en' forces single-pass; 'auto' / 'auto-in' / 'hinglish' auto-detects cleanly!
        lang_arg = None if (not raw_lang or raw_lang in ("auto", "auto-in", "hinglish")) else raw_lang.split("-")[0]

        try:
            transcript, info = await asyncio.to_thread(_run_whisper_pass, model, tmp_path, lang_arg)
            detected = getattr(info, "language", None) or "en"
            # ONLY retry with language='hi' if Whisper misclassified spoken Hindi as Urdu/Arabic script!
            # Never double-run on clean English!
            has_arabic_script = bool(re.search(r"[\u0600-\u06FF]", transcript))
            if lang_arg is None and (detected == "ur" or has_arabic_script):
                t2, info2 = await asyncio.to_thread(_run_whisper_pass, model, tmp_path, "hi")
                if t2:
                    transcript = t2
                    info = info2
                    detected = "hi"
        except Exception:
            from faster_whisper import WhisperModel  # type: ignore

            _whisper_model = WhisperModel("small", device="cpu", compute_type="int8", local_files_only=True)
            _whisper_info = {"device": "cpu", "model": "small", "compute": "int8"}
            transcript, info = await asyncio.to_thread(_run_whisper_pass, _whisper_model, tmp_path, lang_arg)
            detected = getattr(info, "language", None) or "en"

        transcript = re.sub(r"[\U00010000-\U0010ffff\u2600-\u27bf]+", "", transcript).strip()
        transcript = normalize_aegis_transcript(transcript)
        clean_check = re.sub(r"[^a-zA-Z0-9\u0900-\u097F\s]", "", transcript).strip()
        words = clean_check.lower().split()
        if (
            not clean_check
            or len(clean_check) < 2
            or HALLUCINATION_RE.match(clean_check)
            or (len(words) >= 4 and len(set(words)) <= 2)
            or "smiley face" in clean_check.lower()
        ):
            return {"ok": False, "text": "", "silent": True, "error": "Filtered non-speech noise"}

        # Classify detected output style cleanly as hi / hinglish / en
        has_dev = any("\u0900" <= c <= "\u097F" for c in transcript)
        has_lat = any(c.isascii() and c.isalpha() for c in transcript)
        if has_dev and has_lat:
            out_lang = "hinglish"
        elif has_dev or detected == "hi":
            out_lang = "hi"
        elif detect_hinglish_romanized(transcript):
            out_lang = "hinglish"
        else:
            out_lang = detected or "en"

        return {
            "ok": True,
            "text": transcript,
            "language": out_lang,
            "engine": f"local-faster-whisper:{_whisper_info.get('model')}({_whisper_info.get('device')})",
        }
    except Exception as exc:
        return {"ok": False, "text": "", "error": str(exc)}
    finally:
        try:
            os.remove(tmp_path)
        except OSError:
            pass


@app.post("/tts")
async def synthesize(req: TtsRequest):
    clean = sanitize_for_speech(req.text)
    if not clean:
        return Response(content=b"", media_type="audio/wav")

    lang = req.language or "auto"
    voice = req.voice or "af_bella"
    speed = float(req.speed or 1.08)
    cache_key = f"{voice}:{lang}:{round(speed, 2)}:{clean}"
    cached = _tts_mem_cache.get(cache_key)
    if cached:
        wav_bytes, eng = cached
        return Response(content=wav_bytes, media_type="audio/wav", headers={"X-Ages-TTS-Engine": f"{eng}:cached"})

    # 1. Primary Unified Local Kokoro-82M int8 ONNX (single warm voice for English, Hindi & Hinglish!)
    try:
        warm_wav = await asyncio.to_thread(synthesize_warm_local_kokoro, clean, voice, lang, speed)
        if warm_wav and len(warm_wav) > 100:
            if len(_tts_mem_cache) >= 64:
                _tts_mem_cache.pop(next(iter(_tts_mem_cache)))
            _tts_mem_cache[cache_key] = (warm_wav, "local-kokoro-82m-unified")
            return Response(
                content=warm_wav,
                media_type="audio/wav",
                headers={"X-Ages-TTS-Engine": "local-kokoro-82m-unified"},
            )
    except Exception as exc:
        print(f"[Ages Voice] Kokoro error: {exc}", file=sys.stderr, flush=True)

    # 2. Single-voice local Piper ONNX fallback (no 5-voice switching)
    try:
        piper_wav = await asyncio.to_thread(synthesize_with_piper, clean, lang)
        if piper_wav and len(piper_wav) > 100:
            if len(_tts_mem_cache) >= 64:
                _tts_mem_cache.pop(next(iter(_tts_mem_cache)))
            _tts_mem_cache[cache_key] = (piper_wav, "local-piper-fallback")
            return Response(
                content=piper_wav,
                media_type="audio/wav",
                headers={"X-Ages-TTS-Engine": "local-piper-fallback"},
            )
    except Exception as exc:
        print(f"[Ages Voice] Piper fallback error: {exc}", file=sys.stderr, flush=True)

    return Response(content=b"", status_code=503)


class ScienceComputeReq(BaseModel):
    code: str
    timeoutSec: int = 12
    cwd: str | None = None


@app.post("/science/run-python")
def science_run_python(req: ScienceComputeReq):
    import subprocess

    code = (req.code or "").strip()
    if not code:
        return {"ok": False, "stdout": "", "stderr": "Empty Python code"}
    timeout = max(1, min(60, int(req.timeoutSec or 15)))
    run_cwd = None
    if req.cwd:
        try:
            os.makedirs(req.cwd, exist_ok=True)
            if os.path.isdir(req.cwd):
                run_cwd = req.cwd
        except Exception:
            run_cwd = None
    try:
        proc = subprocess.run(
            [sys.executable, "-c", code],
            capture_output=True,
            text=True,
            timeout=timeout,
            cwd=run_cwd,
        )
        return {
            "ok": proc.returncode == 0,
            "stdout": (proc.stdout or "")[-12000:],
            "stderr": (proc.stderr or "")[-6000:],
            "exitCode": proc.returncode,
        }
    except subprocess.TimeoutExpired:
        return {"ok": False, "stdout": "", "stderr": f"Execution timed out after {timeout}s", "exitCode": -1}
    except Exception as exc:
        return {"ok": False, "stdout": "", "stderr": str(exc), "exitCode": -1}


if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("AGES_VOICE_PORT", "4325"))
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")

