"""Final checks: black frames, one-frame flicker, contact sheets of both mp4s every 0.5 s,
first/last second strips, whisper on the finished sound, ebur128 loudness of both files."""
import json, os, re, subprocess, difflib, tempfile
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
import imageio_ffmpeg

ROOT = Path(__file__).resolve().parent
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
FF = imageio_ffmpeg.get_ffmpeg_exe()
script = json.loads((ROOT / "script.json").read_text())
slug = script["slug"]
V916, V78 = ROOT / f"out/{slug}_9x16.mp4", ROOT / f"out/{slug}_7x8.mp4"
CK = ROOT / "checks"; CK.mkdir(exist_ok=True)
report = []
def say(s): print(s); report.append(s)

# 1. black frames + flicker on the rendered frames
frames = sorted((ROOT / "frames").glob("f_*.png"))
small = [np.asarray(Image.open(p).convert("L").resize((108, 192)), np.float32) for p in frames]
black = [i + 1 for i, a in enumerate(small) if a.mean() < 10]
flick = []
for i in range(1, len(small) - 1):
    dp, dn, ds = (np.abs(small[i] - small[i - 1]).mean(), np.abs(small[i] - small[i + 1]).mean(), np.abs(small[i - 1] - small[i + 1]).mean())
    if dp > 4 and dn > 4 and ds < min(dp, dn) / 3:
        flick.append((i + 1, round(float(dp), 1), round(float(dn), 1), round(float(ds), 1)))
say(f"frames: {len(frames)}; black frames: {black or 'none'}; one-frame flickers: {flick or 'none'}")
loopdiff = np.abs(small[-1] - small[0]).mean()
say(f"loop: mean abs difference last frame vs frame 1 = {loopdiff:.2f} (0-255 scale)")

def sheet(imgs, labels, cols, out, tw=216):
    th = int(tw * imgs[0].height / imgs[0].width); rows = (len(imgs) + cols - 1) // cols
    sh = Image.new("RGB", (cols * tw, rows * th), (20, 20, 20)); d = ImageDraw.Draw(sh)
    for k, (im, lb) in enumerate(zip(imgs, labels)):
        x, y = (k % cols) * tw, (k // cols) * th
        sh.paste(im.convert("RGB").resize((tw, th), Image.LANCZOS), (x, y)); d.text((x + 4, y + 3), lb, fill=(255, 255, 0))
    sh.save(out); say(f"sheet: {out.relative_to(ROOT)}")

# 2. contact sheets of the finished videos every 0.5 s
for v, name in [(V916, "sheet_9x16.png"), (V78, "sheet_7x8.png")]:
    with tempfile.TemporaryDirectory() as td:
        subprocess.run([FF, "-hide_banner", "-loglevel", "error", "-i", str(v), "-vf", "fps=2", f"{td}/s_%04d.png"], check=True)
        ps = sorted(Path(td).glob("s_*.png"))
        sheet([Image.open(p) for p in ps], [f"{k*0.5:.1f}" for k in range(len(ps))], 12, CK / name, tw=160)

# 3. first and last second, frame by frame
sheet([Image.open(p) for p in frames[:30]], [f"f{k+1}" for k in range(30)], 10, CK / "first_second.png", tw=162)
n = len(frames)
sheet([Image.open(p) for p in frames[n - 36:]] + [Image.open(frames[0])], [f"f{k}" for k in range(n - 35, n + 1)] + ["f1"], 10, CK / "last_second.png", tw=162)

# 4. whisper on the finished mp4's sound
with tempfile.TemporaryDirectory() as td:
    wav = f"{td}/a.wav"
    subprocess.run([FF, "-hide_banner", "-loglevel", "error", "-i", str(V916), "-ac", "1", "-ar", "16000", "-f", "f32le", wav], check=True)
    audio = np.fromfile(wav, np.float32)
from faster_whisper import WhisperModel
m = WhisperModel("small.en", device="cpu", compute_type="int8", download_root=str(ROOT / "models/whisper"))
segs, _ = m.transcribe(audio, language="en", temperature=0.0, beam_size=5)
heard = " ".join(s.text.strip() for s in segs)
nw = lambda s: [w for w in re.sub(r"[^a-z0-9 ]", " ", s.lower().replace("-", " ")).split()]
SAME = {"streit": "strite", "nineteen": "1926", "popup": "pop"}
num = {"1926": ["nineteen", "twenty", "six"]}
ref = []
for w in nw(" ".join(s["text"] for s in script["sentences"])):
    ref += num.get(w, [w])
hyp = []
for w in nw(heard):
    hyp += num.get(w, [SAME.get(w, w)])
ref = [SAME.get(w, w) if w != "nineteen" else w for w in ref]
sm = difflib.SequenceMatcher(None, ref, hyp, autojunk=False)
missing = [" ".join(ref[a:b]) + " -> " + " ".join(hyp[c:d]) for tag, a, b, c, d in sm.get_opcodes() if tag in ("replace", "delete")]
say(f"whisper heard: {heard}")
say(f"words in script: {len(ref)}; differences: {missing or 'none'}")

# 5. loudness of both files
for v in (V916, V78):
    r = subprocess.run([FF, "-hide_banner", "-nostats", "-i", str(v), "-af", "ebur128=peak=true", "-f", "null", "-"], capture_output=True, text=True).stderr
    I = re.findall(r"I:\s+(-?[\d.]+) LUFS", r)[-1]; tp = re.findall(r"Peak:\s+(-?[\d.]+) dBFS", r)[-1]
    streams = [l.strip() for l in subprocess.run([FF, "-hide_banner", "-i", str(v)], capture_output=True, text=True).stderr.splitlines() if "Stream #" in l or "Duration" in l]
    say(f"{v.name}: {I} LUFS integrated, true peak {tp} dBFS, {v.stat().st_size/1e6:.2f} MB")
    for s in streams: say("   " + s)
(CK / "report.txt").write_text("\n".join(report) + "\n")
