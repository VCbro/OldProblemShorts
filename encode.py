"""Encode out/<slug>_9x16.mp4, out/<slug>_7x8.mp4 and out/title.txt from frames/ + audio/mix.wav."""
import json, os, subprocess, tempfile
from pathlib import Path
import imageio_ffmpeg

ROOT = Path(__file__).resolve().parent
FF = imageio_ffmpeg.get_ffmpeg_exe()
script = json.loads((ROOT / "script.json").read_text())
slug = script["slug"]
OUT = ROOT / "out"; OUT.mkdir(exist_ok=True)
TAGS = "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv"
COLOR = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]
INP = ["-framerate", "30", "-i", str(ROOT / "frames/f_%05d.png"), "-i", str(ROOT / "audio/mix.wav")]


def run(cmd):
    print(" ".join(cmd[:3]), "...")
    subprocess.run(cmd, check=True, cwd=ROOT)


v916 = OUT / f"{slug}_9x16.mp4"
run([FF, "-y", "-hide_banner", "-loglevel", "error", *INP,
     "-vf", f"scale=w=1080:h=1920:in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p,{TAGS}",
     "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-profile:v", "high", *COLOR,
     "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", "-shortest", str(v916)])

v78 = OUT / f"{slug}_7x8.mp4"
vf78 = f"crop=1080:1234:0:343,scale=w=1008:h=1152:in_range=full:out_range=tv:out_color_matrix=bt709:flags=lanczos,format=yuv420p,{TAGS}"
with tempfile.TemporaryDirectory() as td:
    log = os.path.join(td, "pass")
    run([FF, "-y", "-hide_banner", "-loglevel", "error", *INP, "-vf", vf78, "-c:v", "libx264", "-preset", "slow",
         "-b:v", "1100k", "-pass", "1", "-passlogfile", log, *COLOR, "-an", "-f", "mp4", os.devnull])
    run([FF, "-y", "-hide_banner", "-loglevel", "error", *INP, "-vf", vf78, "-c:v", "libx264", "-preset", "slow",
         "-b:v", "1100k", "-pass", "2", "-passlogfile", log, *COLOR,
         "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-movflags", "+faststart", "-shortest", str(v78)])

(OUT / "title.txt").write_text(script["title"] + "\n")
for f in (v916, v78):
    print(f.name, f"{f.stat().st_size/1e6:.2f} MB")
