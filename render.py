"""Serve the folder, open scene/index.html in headless Chromium, save frames.

  .venv/bin/python render.py                 # all frames -> frames/f_00001.png ... (skips frames on disk)
  .venv/bin/python render.py --range 0 90    # frames [0, 90)
  .venv/bin/python render.py --stills 2      # contact sheet, a frame every 2 s, 7:8 band drawn
  .venv/bin/python render.py --times 9.5 10.0 --out stills/x   # single stills
  .venv/bin/python render.py --cover         # out/cover.png (finished object, no caption)
  --scale 1 renders straight at 1080x1920 (no 2x step).
"""
import argparse, base64, functools, http.server, io, json, os, platform, socketserver, sys, threading, time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", str(ROOT / "browsers"))


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json",
                      ".ttf": "font/ttf", ".wasm": "application/wasm"}

    def log_message(self, *a):
        pass


def serve():
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(ROOT)))
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd.server_address[1]


def chromium_args():
    args = ["--enable-gpu", "--ignore-gpu-blocklist", "--enable-webgl", "--disable-gpu-sandbox"]
    sysname = platform.system()
    if sysname == "Windows":
        args.append("--use-angle=d3d11")
    elif sysname == "Darwin":
        args.append("--use-angle=metal")
    else:
        args += ["--use-angle=default", "--enable-unsafe-swiftshader"]
    return args


def find_exe():
    """Prefer the browser Playwright installed in ./browsers; else a preinstalled one (CHROMIUM_PATH)."""
    p = os.environ.get("CHROMIUM_PATH")
    if p and Path(p).exists():
        return p
    for cand in ["/opt/pw-browsers/chromium"]:
        if Path(cand).exists() and not any((ROOT / "browsers").glob("chromium-*")):
            return cand
    return None


def open_page(pw, scale):
    exe = find_exe()
    browser = pw.chromium.launch(headless=True, args=chromium_args(), executable_path=exe)
    page = browser.new_page(viewport={"width": 1080, "height": 1920})
    page.on("console", lambda m: print("  [page]", m.text) if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: print("  [page error]", e))
    port = serve()
    page.goto(f"http://127.0.0.1:{port}/scene/index.html?scale={scale}")
    page.wait_for_function("window.sceneReady === true", timeout=180000)
    info = page.evaluate("window.sceneInfo()")
    print("WebGL renderer:", info["renderer"])
    return browser, page, info


def save(data_url, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(base64.b64decode(data_url.split(",", 1)[1]))


def contact(paths, cols, out, label_times=None, tile_w=270):
    from PIL import Image, ImageDraw
    ims = [Image.open(p).convert("RGB") for p in paths]
    tw = tile_w; th = int(tw * ims[0].height / ims[0].width)
    rows = (len(ims) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * tw, rows * th), (30, 30, 30))
    d = ImageDraw.Draw(sheet)
    for k, im in enumerate(ims):
        x, y = (k % cols) * tw, (k // cols) * th
        sheet.paste(im.resize((tw, th), Image.LANCZOS), (x, y))
        if label_times:
            d.text((x + 6, y + 4), f"{label_times[k]:.1f}s", fill=(255, 255, 0))
    sheet.save(out)
    print("contact sheet:", out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--scale", type=int, default=2)
    ap.add_argument("--range", nargs=2, type=int)
    ap.add_argument("--stills", type=float)
    ap.add_argument("--times", nargs="+", type=float)
    ap.add_argument("--out", default="stills/t")
    ap.add_argument("--band", action="store_true")
    ap.add_argument("--cover", action="store_true")
    ap.add_argument("--aperture", type=float)
    a = ap.parse_args()
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser, page, info = open_page(pw, a.scale)
        opts = {}
        if a.aperture is not None:
            opts["aperture"] = a.aperture
        if a.cover:
            # finished object: just after the second pop, before the loop-back starts
            t = json.loads((ROOT / "words.json").read_text())["words"][-1]["end"] - 0.05
            save(page.evaluate("([t,o])=>window.renderTime(t,o)", [t, {**opts, "captions": False}]), ROOT / "out/cover.png")
            print("out/cover.png at", round(t, 2))
        elif a.stills or a.times:
            times = a.times or [round(i * a.stills, 3) for i in range(int(info["duration"] / a.stills) + 1)]
            paths = []
            t0 = time.time()
            for t in times:
                p = ROOT / f"{a.out}_{t:06.2f}.png"
                save(page.evaluate("([t,o])=>window.renderTime(t,o)", [t, {**opts, "band": True, "label": f"{t:.2f}s"}]), p)
                paths.append(p)
            print(f"{len(times)} stills, {(time.time()-t0)/len(times):.2f} s each")
            if len(paths) > 1:
                contact(paths, 6, ROOT / f"{a.out}_sheet.png", times)
        else:
            n = info["frames"]
            lo, hi = a.range if a.range else (0, n)
            todo = [f for f in range(lo, min(hi, n)) if not (ROOT / f"frames/f_{f+1:05d}.png").exists()]
            print(f"{len(todo)} frames to render ({n} total)")
            t0 = time.time()
            for k, f in enumerate(todo):
                save(page.evaluate("f=>window.renderFrame(f)", f), ROOT / f"frames/f_{f+1:05d}.png")
                if k % 25 == 0:
                    el = time.time() - t0
                    print(f"  frame {f+1}/{n}  {el/(k+1):.2f} s/frame  eta {el/(k+1)*(len(todo)-k-1)/60:.1f} min", flush=True)
        browser.close()


if __name__ == "__main__":
    main()
