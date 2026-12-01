"""Kokoro voice + faster-whisper word timing.

Writes audio/voice.wav, words.json, chunks.json.
Run: .venv/bin/python voice.py
"""
import json, os, re, sys, difflib
from pathlib import Path
import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parent
os.environ.setdefault("HF_HOME", str(ROOT / "models" / "hf"))
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")

SR = 24000
GAP = 0.42
TAIL = 1.2

script = json.loads((ROOT / "script.json").read_text())
sents = script["sentences"]
(ROOT / "audio").mkdir(exist_ok=True)
(ROOT / "audio" / "takes").mkdir(exist_ok=True)


def trim(x, sr, db=-45.0):
    win = int(sr * 0.01)
    n = len(x) // win
    rms = np.sqrt(np.mean(x[: n * win].reshape(n, win) ** 2, axis=1) + 1e-12)
    lv = 20 * np.log10(rms)
    on = np.where(lv > db)[0]
    a = max(0, on[0] * win - int(0.03 * sr))
    b = min(len(x), (on[-1] + 1) * win + int(0.06 * sr))
    return x[a:b]


# ---------- 1. Kokoro, one take per sentence ----------
def make_takes(force=False):
    from kokoro_onnx import Kokoro
    k = None
    takes = []
    for i, s in enumerate(sents):
        p = ROOT / "audio" / "takes" / f"s{i:02d}.wav"
        spoken = s.get("spoken", s["text"])
        tag = ROOT / "audio" / "takes" / f"s{i:02d}.txt"
        if p.exists() and tag.exists() and tag.read_text() == spoken and not force:
            x, _ = sf.read(p)
        else:
            if k is None:
                k = Kokoro(str(ROOT / "models/kokoro-v1.0.onnx"), str(ROOT / "models/voices-v1.0.bin"))
                voice = (k.get_voice_style("am_liam") + k.get_voice_style("am_puck")) / 2.0
            x, sr = k.create(spoken, voice=voice, speed=1.0, lang="en-us")
            assert sr == SR
            x = trim(np.asarray(x, dtype=np.float32), SR)
            sf.write(p, x, SR)
            tag.write_text(spoken)
        takes.append(np.asarray(x, dtype=np.float32))
    return takes


# ---------- 2. whisper word timing ----------
ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()


def two(n):
    if n < 20:
        return [ONES[n]]
    return [TENS[n // 10]] + ([ONES[n % 10]] if n % 10 else [])


def num_words(tok):
    n = int(tok)
    if 1100 <= n <= 1999 or 2010 <= n <= 2099:
        hi, lo = divmod(n, 100)
        return two(hi) + (["hundred"] if lo == 0 else (["oh"] + two(lo) if lo < 10 else two(lo)))
    out = []
    if n >= 1000:
        out += two(n // 1000) + ["thousand"]; n %= 1000
    if n >= 100:
        out += [ONES[n // 100], "hundred"]; n %= 100
    if n or not out:
        out += two(n)
    return out


SAME = {"too": "to", "two": "to", "for": "for", "four": "for", "its": "its", "it's": "its",
        "there": "there", "their": "there", "they're": "there", "toasters": "toasters", "toaster's": "toasters",
        "popup": "pop", "pop-up": "pop", "whole": "hole", "hole": "hole", "by": "by", "buy": "by", "bye": "by",
        "sale": "sale", "sail": "sale", "streit": "strite", "stright": "strite", "won": "one", "right": "right", "write": "right"}


def norm_units(word):
    """Script or whisper word -> list of normalised spoken units."""
    w = word.lower().replace("’", "'")
    w = re.sub(r"[^a-z0-9'\- ]", "", w).strip("'-")
    parts = []
    for p in re.split(r"[- ]+", w):
        if not p:
            continue
        if p.isdigit():
            parts += num_words(p)
        else:
            parts.append(SAME.get(p, p))
    return parts


def align(script_words, wh):
    """script_words: list of str. wh: list of (word, start, end). Returns [(start,end,heard_ok)]."""
    su, sidx = [], []
    for i, w in enumerate(script_words):
        for u in norm_units(w):
            su.append(u); sidx.append(i)
    wu, wt = [], []
    for (w, a, b) in wh:
        us = norm_units(w)
        if not us:
            continue
        d = (b - a) / len(us)
        for j, u in enumerate(us):
            wu.append(u); wt.append((a + j * d, a + (j + 1) * d))
    sm = difflib.SequenceMatcher(None, su, wu, autojunk=False)
    ut = [None] * len(su)
    for blk in sm.get_matching_blocks():
        for k in range(blk.size):
            ut[blk.a + k] = wt[blk.b + k]
    # replace/unmatched regions: spread whisper time of the replaced span
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "replace" and j2 > j1:
            a, b = wt[j1][0], wt[j2 - 1][1]
            for k in range(i1, i2):
                f0 = (k - i1) / (i2 - i1); f1 = (k - i1 + 1) / (i2 - i1)
                ut[k] = (a + f0 * (b - a), a + f1 * (b - a))
    heard = [False] * len(script_words)
    matched = set()
    for blk in sm.get_matching_blocks():
        for k in range(blk.size):
            matched.add(blk.a + k)
    res = []
    for i in range(len(script_words)):
        ks = [k for k in range(len(su)) if sidx[k] == i]
        times = [ut[k] for k in ks if ut[k] is not None]
        heard[i] = all(k in matched for k in ks)
        res.append([times[0][0], times[-1][1]] if times else None)
    # interpolate any gaps
    for i, r in enumerate(res):
        if r is None:
            prev = next((res[j][1] for j in range(i - 1, -1, -1) if res[j]), 0.0)
            nxt = next((res[j][0] for j in range(i + 1, len(res)) if res[j]), prev + 0.3)
            res[i] = [prev, max(prev + 0.05, nxt)]
    return res, heard


def resample16(x):
    n = int(len(x) * 16000 / SR)
    return np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x).astype(np.float32)


def main():
    force = "--force" in sys.argv
    takes = make_takes(force)
    from faster_whisper import WhisperModel
    model = WhisperModel("small.en", device="cpu", compute_type="int8", download_root=str(ROOT / "models/whisper"))
    gap = np.zeros(int(GAP * SR), np.float32)
    out, words, misheard = [], [], []
    t0 = 0.0
    for i, (s, x) in enumerate(zip(sents, takes)):
        pad = np.zeros(int(0.4 * 16000), np.float32)
        a16 = np.concatenate([pad, resample16(x), pad])
        segs, _ = model.transcribe(a16, language="en", temperature=0.0, word_timestamps=True, beam_size=5,
                                   condition_on_previous_text=False)
        wh = [(w.word.strip(), w.start - 0.4, w.end - 0.4) for sg in segs for w in sg.words]
        sw = s["text"].split()
        times, heard = align(sw, wh)
        heard_txt = " ".join(w for w, _, _ in wh)
        for j, (w, (a, b)) in enumerate(zip(sw, times)):
            a = max(0.0, a); b = min(len(x) / SR, max(b, a + 0.05))
            words.append({"s": i, "i": j, "w": w, "start": round(t0 + a, 3), "end": round(t0 + b, 3), "heard": heard[j]})
            if not heard[j]:
                misheard.append((i, w, heard_txt))
        print(f"[{i:2d}] {t0:6.2f}s +{len(x)/SR:4.2f}s  heard: {heard_txt}")
        out.append(x)
        t0 += len(x) / SR
        if i < len(sents) - 1:
            out.append(gap); t0 += GAP
    end = words[-1]["end"] + TAIL
    voice = np.concatenate(out)
    voice = np.concatenate([voice, np.zeros(int(end * SR) - len(voice) + 1, np.float32)])[: int(round(end * SR))]
    sf.write(ROOT / "audio/voice.wav", voice, SR)

    # caption chunks: up to 4 words, break after , : . ; at most 2 lines of 22 chars
    chunks, cur = [], []

    def lines_of(ws):
        txt = " ".join(w["w"] for w in ws)
        if len(txt) <= 22:
            return [txt]
        best = None
        for k in range(1, len(ws)):
            l1 = " ".join(w["w"] for w in ws[:k]); l2 = " ".join(w["w"] for w in ws[k:])
            if len(l1) <= 22 and len(l2) <= 22:
                m = max(len(l1), len(l2))
                if best is None or m < best[0]:
                    best = (m, [l1, l2])
        return best[1] if best else None

    # phrases end at , : . ; then each phrase is split into near-equal chunks of <= 4 words
    phrases, cur = [], []
    for w in words:
        if cur and w["s"] != cur[-1]["s"]:
            phrases.append(cur); cur = []
        cur.append(w)
        if re.search(r"[,:.;!?]$", w["w"]):
            phrases.append(cur); cur = []
    if cur:
        phrases.append(cur)
    chunks = []
    for ph in phrases:
        k = -(-len(ph) // 4)
        while True:
            sizes = [len(ph) // k + (1 if j < len(ph) % k else 0) for j in range(k)]
            parts, o = [], 0
            for n in sizes:
                parts.append(ph[o:o + n]); o += n
            if all(lines_of(p) for p in parts):
                break
            k += 1
        for p in parts:
            chunks.append({"start": p[0]["start"], "lines": lines_of(p), "text": " ".join(w["w"] for w in p)})
    meta = {"duration": round(end, 3), "fps": 30, "frames": int(round(end * 30))}
    (ROOT / "words.json").write_text(json.dumps({"meta": meta, "words": words}, indent=1))
    (ROOT / "chunks.json").write_text(json.dumps({"meta": meta, "chunks": chunks}, indent=1))
    print(f"duration {end:.2f}s, {len(words)} words, {meta['frames']} frames")
    for s0, w, h in misheard:
        print(f"  MISHEARD s{s0}: '{w}'  <- {h}")


if __name__ == "__main__":
    main()
