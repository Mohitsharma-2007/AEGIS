import sys, os
sys.path.insert(0, r"D:\Aegis 2\aegis\services\daemon")
os.environ["VOICES_DIR"] = r"D:\Aegis 2\aegis\services\daemon\voices"
# register dlls
import site
from pathlib import Path
for _sp in list(site.getsitepackages()) + [sys.prefix]:
    _nv_root = Path(_sp) / "nvidia"
    if _nv_root.exists():
        for _sub in _nv_root.iterdir():
            _bin = _sub / "bin"
            if _bin.exists():
                os.environ["PATH"] = str(_bin) + os.pathsep + os.environ.get("PATH","")
                try: os.add_dll_directory(str(_bin))
                except: pass
from faster_whisper import WhisperModel
m = WhisperModel("large-v3-turbo", device="cuda", compute_type="int8_float16", local_files_only=True)
for lang in [None, "hi"]:
    segs, info = m.transcribe(r"D:\Ages\data\hindi-test.wav", language=lang, beam_size=1, vad_filter=True)
    txt = " ".join(s.text.strip() for s in segs)
    print("lang=", lang, "detected=", info.language, "prob=", round(info.language_probability,3))
    print("text=", repr(txt))
