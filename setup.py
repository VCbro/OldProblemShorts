"""One-time setup: installs everything into this folder. Run with any Python 3.10+:

    python setup.py

Creates .venv (Playwright, kokoro-onnx, faster-whisper, imageio-ffmpeg, numpy, Pillow, soundfile),
headless Chromium in ./browsers, Kokoro model files in ./models, Whisper small.en in ./models/whisper,
three.js in ./node_modules and the Jost font in ./fonts. If a download fails it says which one and carries on.
"""
import io, os, platform, shutil, subprocess, sys, tarfile, urllib.request, json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WIN = platform.system() == "Windows"
PY = ROOT / ".venv" / ("Scripts/python.exe" if WIN else "bin/python")
env = {**os.environ, "PLAYWRIGHT_BROWSERS_PATH": str(ROOT / "browsers"), "HF_HOME": str(ROOT / "models/hf"), "HF_HUB_DISABLE_XET": "1"}
failed = []


def step(name, fn):
    print(f"--> {name}")
    try:
        fn()
    except Exception as e:  # keep going with what works
        print(f"    FAILED: {e}")
        failed.append(name)


def get(url, dest):
    dest = Path(dest)
    if dest.exists() and dest.stat().st_size > 0:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(url) as r, open(str(dest) + ".part", "wb") as f:
        shutil.copyfileobj(r, f)
    os.replace(str(dest) + ".part", dest)


def venv():
    if not PY.exists():
        subprocess.run([sys.executable, "-m", "venv", str(ROOT / ".venv")], check=True)
    subprocess.run([str(PY), "-m", "pip", "install", "-q", "--upgrade", "pip"], check=True)
    subprocess.run([str(PY), "-m", "pip", "install", "-q", "playwright", "kokoro-onnx", "faster-whisper",
                    "imageio-ffmpeg", "numpy", "Pillow", "soundfile"], check=True)


def chromium():
    subprocess.run([str(PY), "-m", "playwright", "install", "chromium"], check=True, env=env)


def kokoro():
    base = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
    get(base + "kokoro-v1.0.onnx", ROOT / "models/kokoro-v1.0.onnx")
    get(base + "voices-v1.0.bin", ROOT / "models/voices-v1.0.bin")


def whisper():
    code = ("from faster_whisper import WhisperModel;"
            "WhisperModel('small.en', device='cpu', compute_type='int8', download_root='models/whisper')")
    subprocess.run([str(PY), "-c", code], check=True, env=env, cwd=ROOT)


def three():
    if (ROOT / "node_modules/three/build/three.module.js").exists():
        return
    npm = shutil.which("npm")
    if npm:
        subprocess.run([npm, "i", "three", "--no-audit", "--no-fund"], check=True, cwd=ROOT, shell=WIN)
        return
    meta = json.load(urllib.request.urlopen("https://registry.npmjs.org/three/latest"))
    data = urllib.request.urlopen(meta["dist"]["tarball"]).read()
    dest = ROOT / "node_modules/three"; dest.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(data)) as tf:
        for m in tf.getmembers():
            if m.name.startswith("package/") and ".." not in m.name and (m.isfile() or m.isdir()):
                m.name = m.name[len("package/"):]
                if m.name:
                    tf.extract(m, dest)


def font():
    get("https://raw.githubusercontent.com/google/fonts/main/ofl/jost/Jost%5Bwght%5D.ttf", ROOT / "fonts/Jost[wght].ttf")


step("Python venv + packages", venv)
step("headless Chromium (./browsers)", chromium)
step("Kokoro model + voices (./models)", kokoro)
step("Whisper small.en (./models/whisper)", whisper)
step("three.js (./node_modules/three)", three)
step("Jost font (./fonts)", font)
print()
if failed:
    print("These downloads failed:", ", ".join(failed))
    print("Carrying on offline: a missing font falls back to a system sans; without a graphics card the browser uses its software renderer.")
else:
    print("All set. Next: .venv python voice.py, render.py, sound.py, encode.py, check.py")
