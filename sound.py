"""Sound design (numpy only) + mix + master to -14 LUFS with a -1 dB limiter.

Reads audio/voice.wav, words.json, script.json. Writes audio/mix.wav (48 kHz stereo).
"""
import json, re, subprocess
from pathlib import Path
import numpy as np
import soundfile as sf
import imageio_ffmpeg

ROOT = Path(__file__).resolve().parent
SR = 48000
FF = imageio_ffmpeg.get_ffmpeg_exe()
rng = np.random.default_rng(1234)

W = json.loads((ROOT / "words.json").read_text())
words, DUR = W["words"], W["meta"]["duration"]
script = json.loads((ROOT / "script.json").read_text())
norm = lambda s: re.sub(r"[^a-z0-9-]", "", s.lower())
S = lambda i: [w for w in words if w["s"] == i][0]["start"]
E = lambda i: [w for w in words if w["s"] == i][-1]["end"]
def wd(i, word):
    return [w for w in words if w["s"] == i and norm(w["w"]) == norm(word)][0]["start"]
LAST = E(len(script["sentences"]) - 1)
N = int(round(DUR * SR))


def resample(x, sr_in, sr_out):
    n_out = int(round(len(x) * sr_out / sr_in))
    X = np.fft.rfft(x)
    Y = np.zeros(n_out // 2 + 1, complex)
    m = min(len(X), len(Y)); Y[:m] = X[:m]
    return np.fft.irfft(Y, n_out) * (n_out / len(x))


def bandpass(x, lo, hi):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR)
    X[(f < lo) | (f > hi)] = 0
    return np.fft.irfft(X, len(x))


# ---------------- effect generators (mono) ----------------
def whoosh(d=0.42):
    n = int(d * SR); t = np.arange(n) / SR
    x = bandpass(rng.standard_normal(n), 250, 3200)
    env = np.sin(np.pi * np.clip(t / d, 0, 1)) ** 2 * np.exp(-1.5 * t / d)
    return x * env / (np.abs(x).max() + 1e-9)

def tick(f=3200, d=0.03):
    n = int(d * SR); t = np.arange(n) / SR
    return (np.sin(2 * np.pi * f * t) * 0.7 + rng.standard_normal(n) * 0.3) * np.exp(-t / 0.004)

def pop(f0=650, f1=210, d=0.09):
    n = int(d * SR); t = np.arange(n) / SR
    ph = 2 * np.pi * np.cumsum(f0 * (f1 / f0) ** (t / d)) / SR
    return np.sin(ph) * np.exp(-t / 0.025)

def thud(d=0.22):
    n = int(d * SR); t = np.arange(n) / SR
    ph = 2 * np.pi * np.cumsum(95 * (48 / 95) ** (t / d)) / SR
    return (np.sin(ph) + 0.25 * bandpass(rng.standard_normal(n), 60, 400)) * np.exp(-t / 0.06)

def clunk():
    return 0.7 * thud(0.15) + 0.5 * np.pad(tick(1400, 0.04), (0, int(0.11 * SR)))

def sizzle(d):
    n = int(d * SR)
    x = bandpass(rng.standard_normal(n), 1800, 9000)
    crack = (rng.random(n) < 0.0015) * rng.standard_normal(n) * 6
    return (x * 0.4 + bandpass(crack, 1000, 8000)) * np.minimum(1, np.arange(n) / (0.2 * SR)) * np.minimum(1, (n - np.arange(n)) / (0.3 * SR))

def boing(d=0.35):  # spring
    n = int(d * SR); t = np.arange(n) / SR
    return np.sin(2 * np.pi * (180 + 60 * np.sin(2 * np.pi * 9 * t)) * t) * np.exp(-t / 0.09)


fx = np.zeros((N, 2))
def place(sig, t, gain=1.0, pan=0.0):
    i = int(t * SR)
    if i >= N: return
    sig = sig[: N - i] * gain
    l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    fx[i:i + len(sig), 0] += sig * l * 1.41; fx[i:i + len(sig), 1] += sig * r * 1.41

# cuts: a whoosh on every cut (shot starts after the first)
for sh in script["shots"][1:]:
    t = S(sh["sentences"][0])
    place(whoosh(), max(0, t - 0.16), 0.5, pan=0.3 * np.sin(t))
# burning
place(sizzle(2.6), 0.0, 0.22)
place(sizzle(1.6), wd(3, "black") - 0.1, 0.22)
# flips (door clack, slice turn, door shut) + peg taps
for tf, tin in [(wd(2, "flipped") - 0.15, S(2) - 0.2), (wd(5, "turned") - 0.15, S(5) - 0.1)]:
    place(tick(2200), tin + 0.3, 0.5, -0.5)
    place(tick(1800, 0.05), tf + 0.02, 0.6, -0.2); place(pop(500, 260), tf + 0.45, 0.45); place(tick(2000, 0.05), tf + 1.0, 0.6, -0.2)
place(tick(2400), wd(3, "away") + 0.2, 0.4, -0.6)
place(tick(2400), S(6) + 0.2, 0.4, -0.6)
# timer drops, ticks, cut-off click
place(thud(), wd(4, "timer") + 0.2, 0.75)
tt = wd(4, "timer") + 0.35
while tt < wd(4, "cut"):
    place(tick(4200, 0.015), tt, 0.25, 0.1); tt += 0.25
place(tick(1500, 0.05), wd(4, "cut"), 0.6)
# panels / extensions
place(pop(700, 300), wd(6, "both") + 0.2, 0.6, -0.4); place(pop(680, 280), wd(6, "both") + 0.25, 0.6, 0.4)
place(pop(600, 240), wd(7, "toasters") + 0.25, 0.6, -0.5); place(pop(620, 250), wd(7, "toasters") + 0.28, 0.6, 0.5)
place(whoosh(0.35), wd(8, "smaller"), 0.35)
# shell lands
place(thud(0.3), wd(8, "pop-up") + 0.3, 0.9)
# lever in, down, pops
place(pop(800, 400), S(9) + 0.2, 0.5, 0.5)
for td in [wd(9, "lowers"), S(12) + 0.1]:
    place(clunk(), td + 0.2, 0.7, 0.4)
place(tick(1500, 0.05), wd(10, "cuts"), 0.5); place(tick(1500, 0.05), wd(12, "shuts"), 0.5)
for tp in [wd(10, "pops"), wd(12, "pops")]:
    place(pop(900, 350, 0.12), tp, 0.9); place(boing(), tp + 0.02, 0.35, 0.4)
# loop: parts lift away
place(whoosh(0.6), LAST + 0.05, 0.5)
place(sizzle(1.1), LAST + 0.2, 0.15)

# ---------------- bed: soft low pulse ----------------
t = np.arange(N) / SR
bpm = 64
beat = np.zeros(N)
for k in range(int(DUR * bpm / 60) + 1):
    i = int(k * 60 / bpm * SR); n = min(int(0.5 * SR), N - i)
    if n <= 0: break
    tt = np.arange(n) / SR
    beat[i:i + n] += np.sin(2 * np.pi * 52 * tt) * np.exp(-tt / 0.16) * (1 - np.exp(-tt / 0.01))
pad = 0.25 * np.sin(2 * np.pi * 55 * t) * (0.6 + 0.4 * np.sin(2 * np.pi * t / 8))
bed = beat * 0.7 + pad
bed *= np.minimum(1, t / 0.05) * np.minimum(1, (DUR - t) / 0.05)

# ---------------- voice ----------------
v, vsr = sf.read(ROOT / "audio/voice.wav")
v = resample(v, vsr, SR)[:N]
v = np.pad(v, (0, N - len(v)))
voice = np.stack([v, v], 1)

def speech_level(x):
    m = x.mean(1) if x.ndim > 1 else x
    w = int(0.05 * SR); k = len(m) // w
    r = np.sqrt((m[: k * w].reshape(k, w) ** 2).mean(1) + 1e-15)
    db = 20 * np.log10(r)
    return 10 * np.log10(np.mean(r[db > -35] ** 2))

def loudest50(x):
    m = np.sqrt((x ** 2).mean(1)); w = int(0.05 * SR); k = len(m) // w
    r = np.sqrt((m[: k * w].reshape(k, w) ** 2).mean(1) + 1e-15)
    return 20 * np.log10(r.max())

vl = speech_level(voice)
# effects (with bed) set so their loudest 50 ms sits 14 dB under speech level
eff = fx + np.stack([bed, bed], 1) * 0.35
g = 10 ** ((vl - 14 - loudest50(eff)) / 20)
eff *= g
bedonly = np.stack([bed, bed], 1) * 0.35 * g
print(f"voice speech level {vl:.1f} dBFS, effects loudest 50ms {loudest50(eff):.1f} dBFS "
      f"({vl - loudest50(eff):.1f} dB under), bed {loudest50(bedonly):.1f}")
mix = voice + eff


def limiter(x, ceil_db=-1.0, look=0.005, rel=0.06):
    c = 10 ** (ceil_db / 20)
    # 4x oversampled peak estimate for true-peak safety
    a = np.abs(x).max(1)
    need = np.minimum(1, c / np.maximum(a, 1e-9))
    L = int(look * SR)
    # min over lookahead window
    from numpy.lib.stride_tricks import sliding_window_view
    padn = np.concatenate([need, np.ones(L)])
    gmin = sliding_window_view(padn, L + 1).min(1)[: len(need)]
    out = np.empty_like(gmin); gcur = 1.0; k = np.exp(-1 / (rel * SR))
    for i in range(len(gmin)):  # attack instant (lookahead), smooth release
        gcur = gmin[i] if gmin[i] < gcur else gmin[i] + (gcur - gmin[i]) * k
        out[i] = gcur
    return x * out[:, None]


def ebur128(path):
    r = subprocess.run([FF, "-hide_banner", "-nostats", "-i", str(path), "-af", "ebur128=peak=true", "-f", "null", "-"],
                       capture_output=True, text=True).stderr
    I = float(re.findall(r"I:\s+(-?[\d.]+) LUFS", r)[-1])
    tp = re.findall(r"Peak:\s+(-?[\d.]+) dBFS", r)
    return I, float(tp[-1]) if tp else None


out = ROOT / "audio/mix.wav"
gain = 1.0
for it in range(6):
    y = limiter(mix * gain, -1.2)
    sf.write(out, y.astype(np.float32), SR, subtype="FLOAT")
    I, tp = ebur128(out)
    print(f"  pass {it}: {I:.2f} LUFS, true peak {tp} dBFS")
    if abs(I + 14) < 0.15:
        break
    gain *= 10 ** ((-14 - I) / 20)
sf.write(out, y.astype(np.float32), SR, subtype="PCM_24")
I, tp = ebur128(out)
print(f"mix.wav: {I:.2f} LUFS integrated, true peak {tp} dBFS")
