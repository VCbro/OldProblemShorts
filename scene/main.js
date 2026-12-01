// "Why Old Toasters Burned Your Toast" — deterministic scene.
// state(t) sets every part and the camera from the time alone; window.renderFrame(f) returns a PNG data URL.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

const params = new URLSearchParams(location.search);
const SCALE = Number(params.get('scale') || 2);
const OW = 1080, OH = 1920, W = OW * SCALE, H = OH * SCALE, FPS = 30;

const [SCRIPT, WORDSJ, CHUNKSJ] = await Promise.all(
  ['../script.json', '../words.json', '../chunks.json'].map(u => fetch(u).then(r => r.json())));
const WORDS = WORDSJ.words, CHUNKS = CHUNKSJ.chunks;
const DUR = WORDSJ.meta.duration, NF = WORDSJ.meta.frames;

// ---------------------------------------------------------------- word lookup
const norm = s => s.toLowerCase().replace(/[^a-z0-9-]/g, '');
const sWords = i => WORDS.filter(w => w.s === i);
const S = i => sWords(i)[0].start;                         // sentence start (first word)
const E = i => { const w = sWords(i); return w[w.length - 1].end; };
function wd(i, word, nth = 0) {
  const m = sWords(i).filter(w => norm(w.w) === norm(word));
  if (!m.length) throw new Error(`word "${word}" not in sentence ${i}`);
  return m[nth].start;
}
const LAST = E(SCRIPT.sentences.length - 1);

// ---------------------------------------------------------------- helpers
const clamp01 = x => Math.min(1, Math.max(0, x));
const lerp = (a, b, p) => a + (b - a) * p;
const prog = (t, t0, d) => clamp01((t - t0) / d);
const sstep = p => p * p * (3 - 2 * p);
const ease = p => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
const easeIn = p => p * p * p;
const easeOutBack = (p, s = 1.6) => { if (p <= 0) return 0; if (p >= 1) return 1; p -= 1; return p * p * ((s + 1) * p + s) + 1; };
function dropB(p) { // fall, then two small bounces; 1 = landed
  if (p <= 0) return 0; if (p >= 1) return 1;
  if (p < 0.5) { const q = p / 0.5; return q * q; }
  const q = (p - 0.5) / 0.5;
  return 1 - 0.07 * Math.abs(Math.sin(q * Math.PI * 2)) * (1 - q);
}
const pulse = (t, t0, d, n = 2) => (t < t0 || t > t0 + d) ? 0 : Math.pow(Math.sin(Math.PI * n * (t - t0) / d), 2);
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const D2R = Math.PI / 180;

// ---------------------------------------------------------------- renderer
const glCanvas = document.createElement('canvas');
const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.85;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050505);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.3;

const camera = new THREE.PerspectiveCamera(30, OW / OH, 0.02, 12);

// ---------------------------------------------------------------- canvas textures
function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
function woodDraw(base, dark, seed, rings = 1) {
  return (g, w, h) => {
    const r = mulberry32(seed);
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) {           // grain lines running along x
      const y0 = r() * h, amp = 2 + r() * 10 * rings, f = 0.002 + r() * 0.006, ph = r() * 6.28;
      g.strokeStyle = dark; g.globalAlpha = 0.04 + r() * 0.16; g.lineWidth = 0.6 + r() * 2.6;
      g.beginPath();
      for (let x = 0; x <= w; x += 8) { const y = y0 + Math.sin(x * f + ph) * amp + Math.sin(x * f * 3.1 + ph) * amp * 0.3; x ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.stroke();
    }
    g.globalAlpha = 1;
    for (let i = 0; i < 1400; i++) { g.fillStyle = `rgba(0,0,0,${0.03 + r() * 0.05})`; g.fillRect(r() * w, r() * h, 1 + r() * 6, 1); }
  };
}
const woodTable = canvasTex(1024, 1024, woodDraw('#8a5a33', '#3b2210', 11));
woodTable.repeat.set(3, 2.5);
const woodPlinth = canvasTex(1024, 512, woodDraw('#5e3a20', '#22120a', 23, 0.5));

// metro tiles: 10 x 5 cm, running bond, pale grout; texture covers 0.6 m x 0.6 m
const TILE = '#0c5a57';
const tileMap = canvasTex(1200, 1200, (g, w, h) => {
  const r = mulberry32(5); const tw = w / 6, th = h / 12, gr = 5;
  g.fillStyle = '#cfc8b8'; g.fillRect(0, 0, w, h);
  for (let row = 0; row < 12; row++) for (let col = -1; col < 7; col++) {
    const x = col * tw + (row % 2 ? tw / 2 : 0), y = row * th;
    const v = (r() - 0.5) * 0.12;
    const c = new THREE.Color(TILE).offsetHSL(0, 0, v * 0.25);
    const gx = g.createLinearGradient(x, y, x, y + th);
    gx.addColorStop(0, '#' + c.clone().offsetHSL(0, 0, 0.06).getHexString());
    gx.addColorStop(0.18, '#' + c.getHexString());
    gx.addColorStop(0.85, '#' + c.getHexString());
    gx.addColorStop(1, '#' + c.clone().offsetHSL(0, 0, -0.05).getHexString());
    g.fillStyle = gx; g.fillRect(x + gr / 2, y + gr / 2, tw - gr, th - gr);
  }
});
const tileBump = canvasTex(1200, 1200, (g, w, h) => {
  const tw = w / 6, th = h / 12, gr = 5;
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  for (let row = 0; row < 12; row++) for (let col = -1; col < 7; col++) {
    const x = col * tw + (row % 2 ? tw / 2 : 0), y = row * th;
    const gg = g.createLinearGradient(x, y, x, y + th);
    gg.addColorStop(0, '#888'); gg.addColorStop(0.15, '#fff'); gg.addColorStop(0.85, '#fff'); gg.addColorStop(1, '#888');
    g.fillStyle = gg; g.fillRect(x + gr / 2, y + gr / 2, tw - gr, th - gr);
  }
}, false);
const crumbTex = canvasTex(256, 256, (g, w, h) => {
  const r = mulberry32(9); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 1600; i++) { const s = 0.6 + r() * 2.6; g.fillStyle = `rgba(120,90,50,${0.08 + r() * 0.22})`; g.beginPath(); g.arc(r() * w, r() * h, s, 0, 7); g.fill(); }
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(255,255,255,${0.3 + r() * 0.4})`; g.beginPath(); g.arc(r() * w, r() * h, 0.5 + r() * 1.5, 0, 7); g.fill(); }
});
crumbTex.repeat.set(14, 14);
const dialTex = canvasTex(512, 512, (g, w) => {
  g.fillStyle = '#efe6cf'; g.fillRect(0, 0, w, w);
  g.translate(w / 2, w / 2);
  for (let i = 0; i < 60; i++) {
    const big = i % 5 === 0; g.save(); g.rotate(i / 60 * Math.PI * 2);
    g.fillStyle = i === 0 ? '#a3241c' : '#2a2420'; g.fillRect(-(big ? 6 : 2.5), -232, big ? 12 : 5, big ? 42 : 20); g.restore();
  }
  g.strokeStyle = '#2a2420'; g.lineWidth = 4; g.beginPath(); g.arc(0, 0, 140, -Math.PI / 2, Math.PI * 1.15); g.stroke();
});
const plaqueTex = canvasTex(1024, 192, (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#d9b46a'); gr.addColorStop(0.5, '#b8914a'); gr.addColorStop(1, '#a07a38');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#6e4f1e'; g.lineWidth = 6; g.strokeRect(14, 14, w - 28, h - 28);
  if (SCRIPT.plaque && SCRIPT.plaque !== 'none') {
    g.fillStyle = '#3a2810'; g.font = '600 104px Jost, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(SCRIPT.plaque, w / 2, h / 2 + 4);
  }
});
const smokeTex = canvasTex(128, 128, (g, w) => {
  const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, w, w);
});

// ---------------------------------------------------------------- materials
const M = {
  red: () => new THREE.MeshPhysicalMaterial({ color: 0xb3261e, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.06 }),
  cream: () => new THREE.MeshPhysicalMaterial({ color: 0xe6dcc4, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08 }),
  brass: () => new THREE.MeshStandardMaterial({ color: 0xb8934f, metalness: 1, roughness: 0.28 }),
  steel: () => new THREE.MeshStandardMaterial({ color: 0xc9ced3, metalness: 1, roughness: 0.16 }),
  wire: () => new THREE.MeshStandardMaterial({ color: 0x6e6158, metalness: 0.5, roughness: 0.45, emissive: 0xff3c00, emissiveIntensity: 0 }),
  mica: () => new THREE.MeshStandardMaterial({ color: 0xd8c8a0, roughness: 0.55 }),
  dark: () => new THREE.MeshStandardMaterial({ color: 0x1a1412, roughness: 0.6, emissive: 0xff3a00, emissiveIntensity: 0 }),
  wood: () => new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: woodPlinth, roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.15 }),
};
const RB = (w, h, d, r = 0.003, seg = 3) => new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
function mesh(geo, mat, x = 0, y = 0, z = 0, parent) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  if (parent) parent.add(m); return m;
}
function rod(a, b, r, mat, parent) { // cylinder between two points
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const m = mesh(new THREE.CylinderGeometry(r, r, len, 12), mat, 0, 0, 0, parent);
  m.position.copy(va).add(vb).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  return m;
}
function tubePath(pts, r, mat, parent, closed = false) {
  const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), closed, 'catmullrom', 0.05);
  return mesh(new THREE.TubeGeometry(curve, Math.max(24, pts.length * 12), r, 8, closed), mat, 0, 0, 0, parent);
}
function rectLoop(w, h, r, mat, parent) { // wire rectangle in the xy plane, bottom edge at y=0
  const c = 0.006;
  return tubePath([[-w / 2 + c, 0, 0], [w / 2 - c, 0, 0], [w / 2, c, 0], [w / 2, h - c, 0], [w / 2 - c, h, 0], [-w / 2 + c, h, 0], [-w / 2, h - c, 0], [-w / 2, c, 0]], r, mat, parent, true);
}
function zigzag(w, h, runs, r, mat, parent, z = 0) { // heating wire on a board (xy plane), bottom at y=0
  const pts = [];
  for (let i = 0; i < runs; i++) {
    const y = 0.006 + i * (h - 0.012) / (runs - 1);
    const L = -w / 2 + 0.006, R = w / 2 - 0.006;
    if (i % 2 === 0) { pts.push([L, y, z], [R, y, z]); } else { pts.push([R, y, z], [L, y, z]); }
  }
  const segs = [];
  for (let i = 0; i < pts.length - 1; i++) segs.push(new THREE.LineCurve3(new THREE.Vector3(...pts[i]), new THREE.Vector3(...pts[i + 1])));
  const path = new THREE.CurvePath(); segs.forEach(s => path.add(s));
  // coil look: a thin tube along the path
  const g = new THREE.TubeGeometry(path, runs * 40, r, 6, false);
  return mesh(g, mat, 0, 0, 0, parent);
}

// ---------------------------------------------------------------- toast colours
const TOAST = [[0, '#ead6a2'], [0.5, '#c88a40'], [0.8, '#6a3a17'], [1, '#1c140f']];
const CRUST = [[0, '#b98140'], [0.5, '#8e5524'], [0.8, '#43240d'], [1, '#120c08']];
function ramp(stops, v) {
  v = clamp01(v);
  for (let i = 1; i < stops.length; i++) if (v <= stops[i][0]) {
    const p = (v - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]);
    return new THREE.Color(stops[i - 1][1]).lerp(new THREE.Color(stops[i][1]), p);
  }
  return new THREE.Color(stops[stops.length - 1][1]);
}

// ---------------------------------------------------------------- slice of bread
const SL_W = 0.10;
function sliceShape(s = 1) {
  const sh = new THREE.Shape();
  sh.moveTo(-0.05 * s, -0.0525 * s); sh.lineTo(0.05 * s, -0.0525 * s); sh.lineTo(0.05 * s, 0.026 * s);
  sh.quadraticCurveTo(0.057 * s, 0.056 * s, 0.024 * s, 0.055 * s); sh.lineTo(-0.024 * s, 0.055 * s);
  sh.quadraticCurveTo(-0.057 * s, 0.056 * s, -0.05 * s, 0.026 * s); sh.closePath();
  return sh;
}
function makeSlice() {
  const g = new THREE.Group();
  const geo = new THREE.ExtrudeGeometry(sliceShape(), { depth: 0.008, bevelEnabled: true, bevelThickness: 0.0016, bevelSize: 0.0016, bevelSegments: 2, curveSegments: 10 });
  geo.translate(0, 0, -0.004);
  const crust = new THREE.MeshStandardMaterial({ color: 0xb98140, roughness: 0.85 });
  mesh(geo, crust, 0, 0, 0, g);
  const fg = new THREE.ShapeGeometry(sliceShape(0.92), 10);
  const fa = new THREE.MeshStandardMaterial({ color: 0xead6a2, map: crumbTex, roughness: 0.92 });
  const fb = fa.clone();
  const A = mesh(fg, fa, 0, 0, 0.0058, g);                 // face A looks +z
  const B = mesh(fg, fb, 0, 0, -0.0058, g); B.rotation.y = Math.PI;
  g.userData = { crust, fa, fb };
  return g;
}
function setToast(slice, a, b) {
  const u = slice.userData;
  u.fa.color.copy(ramp(TOAST, a)); u.fb.color.copy(ramp(TOAST, b));
  u.crust.color.copy(ramp(CRUST, Math.max(a, b) * 0.9));
}

// ---------------------------------------------------------------- the stage
const stage = new THREE.Group(); scene.add(stage);
const table = mesh(new THREE.BoxGeometry(3, 0.04, 2.5), new THREE.MeshPhysicalMaterial({ map: woodTable, roughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.35 }), 0, -0.02, 0.35, stage);
table.castShadow = false;
const WALL_Z = -0.9;
const tileMat = new THREE.MeshPhysicalMaterial({ map: tileMap, bumpMap: tileBump, bumpScale: 1.2, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.05 });
tileMap.repeat.set(3 / 0.6, 2 / 0.6); tileBump.repeat.copy(tileMap.repeat);
const wall = mesh(new THREE.PlaneGeometry(3, 2), tileMat, 0, 1.0, WALL_Z, stage); wall.castShadow = false;
const PL_H = 0.04, PL_W = 0.24, PL_D = 0.2;
const plinth = mesh(RB(PL_W, PL_H, PL_D, 0.004), M.wood(), 0, PL_H / 2, 0, stage);
const plaque = mesh(RB(0.12, 0.024, 0.003, 0.0012), new THREE.MeshStandardMaterial({ map: plaqueTex, metalness: 0.85, roughness: 0.32 }), 0, PL_H / 2, PL_D / 2 + 0.0012, stage);
// the RoundedBox UVs map the front face fully, good enough for the plaque
[[-0.052], [0.052]].forEach(([x]) => mesh(new THREE.SphereGeometry(0.0022, 10, 8), M.brass(), x, PL_H / 2, PL_D / 2 + 0.003, stage));

// ---------------------------------------------------------------- lights
const spot = new THREE.SpotLight(0xffd9a8, 20, 0, 0.3, 0.8, 2);
const spotDir = new THREE.Vector3(-0.55, 0.68, 0.48).normalize();
spot.position.copy(spotDir.clone().multiplyScalar(1.6)).add(new THREE.Vector3(0, 0.13, 0));
spot.target.position.set(0, 0.12, 0);
spot.castShadow = true; spot.shadow.mapSize.set(2048, 2048); spot.shadow.radius = 5; spot.shadow.bias = -0.0002; spot.shadow.normalBias = 0.002;
spot.shadow.camera.near = 0.8; spot.shadow.camera.far = 2.6;
scene.add(spot, spot.target);
const fill = new THREE.DirectionalLight(0x9fc4ff, 0.45); fill.position.set(1.2, 0.6, 1.4); scene.add(fill);
scene.add(new THREE.HemisphereLight(0xffffff, 0x3a2a1c, 0.08));
const glowLight = new THREE.PointLight(0xff6a20, 0, 0.6, 2); glowLight.position.set(0, 0.13, 0); scene.add(glowLight);

// ---------------------------------------------------------------- the toaster (every version)
const T = new THREE.Group(); T.position.y = PL_H; stage.add(T);
const P = {}; // parts
function buildToaster() {
  // --- version A: open-rack electric toaster
  const A = new THREE.Group(); T.add(A); P.A = A;
  mesh(RB(0.18, 0.022, 0.14, 0.004), M.red(), 0, 0.011, 0, A);
  mesh(RB(0.184, 0.006, 0.144, 0.0025), M.cream(), 0, 0.024, 0, A);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => mesh(new THREE.SphereGeometry(0.006, 12, 8), M.brass(), sx * 0.08, 0.003, sz * 0.058, A));
  const elem = new THREE.Group(); elem.position.y = 0.03; A.add(elem); P.elem = elem;
  mesh(RB(0.14, 0.128, 0.004, 0.0015), M.mica(), 0, 0.064, 0, elem);
  P.wireC = M.wire();
  zigzag(0.134, 0.122, 11, 0.0014, P.wireC, elem, 0.0028).position.y = 0.003;
  zigzag(0.134, 0.122, 11, 0.0014, P.wireC, elem, -0.0028).position.y = 0.003;
  const steel = M.steel(); P.rackSteel = steel;
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => rod([sx * 0.082, 0.024, sz * 0.056], [sx * 0.082, 0.165, sz * 0.056], 0.0028, steel, A));
  rod([-0.078, 0.165, 0.056], [0.078, 0.165, 0.056], 0.0024, steel, A);
  rod([-0.078, 0.165, -0.056], [0.078, 0.165, -0.056], 0.0024, steel, A);
  rod([-0.078, 0.165, -0.056], [-0.078, 0.165, 0.056], 0.0024, steel, A);
  rod([0.078, 0.165, -0.056], [0.078, 0.165, 0.056], 0.0024, steel, A);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => mesh(new THREE.SphereGeometry(0.0052, 12, 8), M.brass(), sx * 0.078, 0.168, sz * 0.056, A));
  // hinged racks (front and back) each holding a slice
  function door(sign) {
    const pivot = new THREE.Group(); pivot.position.set(0, 0.028, sign * 0.046); if (sign < 0) pivot.rotation.y = Math.PI; A.add(pivot);
    const cageMat = M.steel(); cageMat.emissive = new THREE.Color(0xff1a10); cageMat.emissiveIntensity = 0;
    const cage = new THREE.Group(); pivot.add(cage);
    rectLoop(0.122, 0.118, 0.0016, cageMat, cage);
    [-0.03, 0, 0.03].forEach(x => rod([x, 0, 0], [x, 0.118, 0], 0.0011, cageMat, cage));
    rod([-0.061, 0.06, 0], [0.061, 0.06, 0], 0.0011, cageMat, cage);
    mesh(RB(0.028, 0.009, 0.012, 0.004), M.cream(), 0, 0.122, 0.004, cage);
    const sp = new THREE.Group(); sp.position.set(0, 0.06, -0.013); pivot.add(sp);
    const slice = makeSlice(); sp.add(slice);
    return { pivot, cage, cageMat, sp, slice };
  }
  P.F = door(1); P.B = door(-1);
  // --- fix 1: the timer on top
  const timer = new THREE.Group(); T.add(timer); P.timer = timer;
  const tb = new THREE.Group(); timer.add(tb); P.timerBracket = tb;
  rod([0, 0.165, 0], [0, 0.176, 0], 0.004, M.steel(), tb);
  mesh(RB(0.03, 0.006, 0.02, 0.002), M.red(), 0, 0.172, 0, tb);
  const dial = new THREE.Group(); timer.add(dial); P.dial = dial;
  const ring = mesh(new THREE.CylinderGeometry(0.029, 0.03, 0.014, 40), M.brass(), 0, 0, 0, dial); ring.rotation.x = Math.PI / 2;
  const face = mesh(new THREE.CircleGeometry(0.0255, 48), new THREE.MeshStandardMaterial({ map: dialTex, roughness: 0.5 }), 0, 0, 0.0071, dial);
  const needle = new THREE.Group(); needle.position.z = 0.0078; dial.add(needle); P.needle = needle;
  mesh(RB(0.0022, 0.022, 0.0012, 0.0005), new THREE.MeshStandardMaterial({ color: 0xa3241c, roughness: 0.4 }), 0, 0.009, 0, needle);
  mesh(new THREE.CylinderGeometry(0.0028, 0.0028, 0.002, 16), M.brass(), 0, 0, 0.001, needle).rotation.x = Math.PI / 2;
  const glass = new THREE.Mesh(new THREE.SphereGeometry(0.026, 40, 16, 0, Math.PI * 2, 0, 0.5),
    new THREE.MeshPhysicalMaterial({ transmission: 1, thickness: 0.002, roughness: 0.04, ior: 1.5, side: THREE.DoubleSide, color: 0xffffff }));
  glass.rotation.x = Math.PI / 2; glass.position.z = 0.0 - 0.0; glass.scale.set(1, 0.35, 1); dial.add(glass);
  glass.position.z = 0.006;
  // --- fix 2: outer heating panels (both sides)
  P.wireP = M.wire();
  function panel(sign) {
    const g = new THREE.Group(); T.add(g);
    const inner = new THREE.Group(); inner.position.set(0, 0.03, sign * 0.064); g.add(inner);
    rectLoop(0.12, 0.112, 0.0018, M.steel(), inner);
    zigzag(0.11, 0.104, 8, 0.0013, P.wireP, inner, 0).position.y = 0.004;
    [-1, 1].forEach(sx => rod([sx * 0.06, -0.006, 0], [sx * 0.06, 0, 0], 0.0025, M.steel(), inner));
    return g;
  }
  P.panF = panel(1); P.panB = panel(-1);
  // --- restaurant four-slice extensions
  P.wireS = M.wire(); P.extMat = M.red(); P.extCage = M.steel(); P.extCage.emissive = new THREE.Color(0xff1a10);
  P.extMat.emissive = new THREE.Color(0xff1a10); P.extMat.emissiveIntensity = 0;
  function ext(sign) {
    const g = new THREE.Group(); T.add(g);
    const inner = new THREE.Group(); inner.position.x = sign * 0.112; g.add(inner);
    mesh(RB(0.046, 0.022, 0.14, 0.004), P.extMat, 0, 0.011, 0, inner);
    mesh(RB(0.05, 0.006, 0.144, 0.0025), M.cream(), 0, 0.024, 0, inner);
    const board = new THREE.Group(); board.rotation.y = Math.PI / 2; board.position.set(-sign * 0.006, 0.03, 0); inner.add(board);
    mesh(RB(0.116, 0.112, 0.004, 0.0015), M.mica(), 0, 0.056, 0, board);
    zigzag(0.11, 0.106, 9, 0.0011, P.wireS, board, sign * 0.0028).position.y = 0.003;
    const sl = makeSlice(); sl.rotation.y = sign * Math.PI / 2; sl.position.set(sign * 0.008, 0.088, 0); inner.add(sl);
    const cage = new THREE.Group(); cage.rotation.y = sign * Math.PI / 2; cage.position.set(sign * 0.018, 0.028, 0); inner.add(cage);
    rectLoop(0.122, 0.118, 0.0016, P.extCage, cage);
    [-0.03, 0, 0.03].forEach(x => rod([x, 0, 0], [x, 0.118, 0], 0.0011, P.extCage, cage));
    mesh(RB(0.028, 0.009, 0.012, 0.004), M.cream(), 0, 0.122, 0.004, cage);
    g.userData.slice = sl;
    return g;
  }
  P.extL = ext(-1); P.extR = ext(1);
  // --- the 1926 pop-up shell
  const shell = new THREE.Group(); T.add(shell); P.shell = shell;
  const red = M.red(), chrome = M.steel(), cream = M.cream();
  const SW = 0.19, SH = 0.21, SD = 0.16;
  mesh(RB(SW, SH - 0.03, 0.012, 0.004), red, 0, 0.03 + (SH - 0.03) / 2, SD / 2 - 0.006, shell);
  mesh(RB(SW, SH - 0.03, 0.012, 0.004), red, 0, 0.03 + (SH - 0.03) / 2, -SD / 2 + 0.006, shell);
  mesh(RB(0.012, SH - 0.03, SD, 0.004), red, SW / 2 - 0.006, 0.03 + (SH - 0.03) / 2, 0, shell);
  mesh(RB(0.012, SH - 0.03, SD, 0.004), red, -SW / 2 + 0.006, 0.03 + (SH - 0.03) / 2, 0, shell);
  mesh(RB(SW + 0.008, 0.03, SD + 0.008, 0.005), cream, 0, 0.015, 0, shell);            // pale trim band
  // chrome top with two slots at z = +-0.032 (slot 0.12 x 0.022)
  const ty = SH - 0.004;
  const top = M.red();
  mesh(RB(SW, 0.008, SD / 2 - 0.043, 0.003), top, 0, ty, (SD / 2 + 0.043) / 2, shell);
  mesh(RB(SW, 0.008, SD / 2 - 0.043, 0.003), top, 0, ty, -(SD / 2 + 0.043) / 2, shell);
  mesh(RB(SW, 0.008, 0.042, 0.003), top, 0, ty, 0, shell);
  mesh(RB((SW - 0.124) / 2, 0.008, 0.088, 0.003), top, (SW / 2 + 0.062) / 2, ty, 0, shell);
  mesh(RB((SW - 0.124) / 2, 0.008, 0.088, 0.003), top, -(SW / 2 + 0.062) / 2, ty, 0, shell);
  [-1, 1].forEach(sz => { [-1, 1].forEach(e => mesh(RB(0.126, 0.003, 0.003, 0.001), chrome, 0, SH + 0.0005, sz * 0.032 + e * 0.0125, shell)); });
  P.slotGlowMat = M.dark();
  [-1, 1].forEach(s => mesh(new THREE.BoxGeometry(0.12, 0.002, 0.02), P.slotGlowMat, 0, SH - 0.06, s * 0.032, shell));
  // front vents (glow when heating)
  P.ventMat = M.dark();
  [0.15, 0.165, 0.18].forEach(y => { mesh(RB(0.11, 0.006, 0.004, 0.0015), P.ventMat, 0, y, SD / 2 + 0.0005, shell); mesh(RB(0.116, 0.0012, 0.003, 0.0005), chrome, 0, y + 0.0042, SD / 2 + 0.001, shell); });
  // crumb tray
  mesh(RB(0.13, 0.005, 0.012, 0.002), cream, 0, 0.036, SD / 2 + 0.004, shell);
  mesh(new THREE.SphereGeometry(0.004, 12, 8), M.brass(), 0, 0.036, SD / 2 + 0.011, shell);
  // chrome feet
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => mesh(new THREE.CylinderGeometry(0.007, 0.009, 0.004, 16), chrome, sx * 0.08, 0.002, sz * 0.068, shell));
  // --- lever + exposed spring on the right side
  const lev = new THREE.Group(); T.add(lev); P.lever = lev;
  const LX = SW / 2;
  mesh(RB(0.003, 0.14, 0.01, 0.001), new THREE.MeshStandardMaterial({ color: 0x120e0c, roughness: 0.7 }), LX + 0.0005, 0.115, 0, lev);
  mesh(RB(0.012, 0.008, 0.02, 0.002), chrome, LX + 0.006, 0.192, 0, lev);                 // spring anchor
  const knob = new THREE.Group(); lev.add(knob); P.knob = knob;
  mesh(RB(0.026, 0.014, 0.026, 0.005), M.cream(), LX + 0.016, 0, 0, knob);
  mesh(RB(0.008, 0.005, 0.008, 0.0015), chrome, LX + 0.003, 0, 0, knob);
  const helix = new THREE.Curve(); helix.getPoint = function (u, tgt = new THREE.Vector3()) { const a = u * Math.PI * 2 * 11; return tgt.set(Math.cos(a) * 0.0042, u, Math.sin(a) * 0.0042); };
  P.spring = mesh(new THREE.TubeGeometry(helix, 400, 0.0009, 6, false), chrome, LX + 0.008, 0, 0, lev);
  // timer anchor points
  P.timerTop = new THREE.Vector3(0, 0.2005, 0);
  P.timerFront = new THREE.Vector3(0, 0.085, SD / 2 + 0.006);
  P.SH = SH;
}
buildToaster();

// smoke / steam: soft sprites on planes facing the camera
const smoke = new THREE.Group(); scene.add(smoke);
const SMOKE_N = 34, smokeP = [];
{
  const r = mulberry32(77);
  for (let i = 0; i < SMOKE_N; i++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: smokeTex, transparent: true, depthWrite: false, color: 0x8a8580, opacity: 0 }));
    m.renderOrder = 10; smoke.add(m);
    smokeP.push({ m, ph: r(), x: (r() - 0.5) * 0.09, z: (r() - 0.5) * 0.08, sw: r() * 6.28, s: 0.03 + r() * 0.04, spin: (r() - 0.5) * 2 });
  }
}
const SMOKE_SPEED = Math.max(1, Math.round(DUR * 0.42)) / DUR; // whole cycles over the Short, so the loop matches

// ---------------------------------------------------------------- timeline (all from words.json)
const tFlip1 = wd(2, 'flipped') - 0.15, tAway1 = wd(3, 'away'), tBlack = wd(3, 'black');
const tTimer = wd(4, 'timer'), tCut = wd(4, 'cut');
const tFlip2 = wd(5, 'turned') - 0.15, tHand2 = wd(5, 'hand');
const tBoth = wd(6, 'both'), tOnce = wd(6, 'once');
const tFour = wd(7, 'toasters'), tRest = wd(7, 'restaurants');
const tSmall = wd(8, 'smaller'), tShell = wd(8, 'pop-up');
const tLevIn = S(9), tLower = wd(9, 'lowers'), tHeat = wd(9, 'heat');
const tTime = wd(10, 'time'), tCuts = wd(10, 'cuts'), tPops = wd(10, 'pops');
const tToday = S(12), tShuts = wd(12, 'shuts'), tPops2 = wd(12, 'pops');
const FLIP_D = 1.0, SHELL_D = 0.6;

function flipAt(t, t0) { // door angle, spin, lift, peg tilt
  const p = clamp01((t - t0) / FLIP_D);
  if (t < t0) return { door: 0, spin: 0, lift: 0, done: 0 };
  let door = p < 0.3 ? ease(p / 0.3) * 1.2 : p < 0.7 ? 1.2 : (1 - ease((p - 0.7) / 0.3)) * 1.2;
  const sp = clamp01((p - 0.3) / 0.4);
  if (p >= 1) door = 0;
  return { door, spin: ease(sp) * Math.PI, lift: Math.sin(sp * Math.PI) * 0.02, done: p >= 1 ? 1 : 0 };
}

function frontLevels(t) { // [faceA, faceB] toast level of the front slice
  if (t < S(1)) { const v = lerp(0.62, 1, sstep(prog(t, 0, 2))); return [v, v]; }
  if (t < S(4)) {
    let a = 0.04, b = 0.04 + 0.48 * prog(t, S(1), tFlip1 - S(1));
    if (t > tFlip1 + FLIP_D * 0.5) a = 0.04 + 0.3 * prog(t, tFlip1 + 0.5, tBlack - tFlip1);
    const burn = sstep(prog(t, tBlack - 0.1, 0.9));
    return [lerp(a, 1, burn), lerp(b, 1, burn)];
  }
  if (t < tBoth) {
    const b = 0.03 + 0.45 * prog(t, S(4), tCut - S(4));
    let a = 0.04; if (t > S(5)) a = 0.04 + 0.12 * prog(t, S(5), tBoth - S(5));
    return [a, b];
  }
  if (t < tShell) {
    const base = frontLevels(tBoth - 1e-3), p = sstep(prog(t, tBoth, tShell - tBoth));
    return [lerp(base[0], 0.56, p), lerp(base[1], 0.56, p)];
  }
  if (t < LAST) {
    let v = lerp(0.56, 0.06, sstep(prog(t, tShell, SHELL_D * 0.5)));
    v = lerp(v, 0.56, sstep(prog(t, tHeat, tCuts - tHeat)));
    return [v, v];
  }
  const v = lerp(0.56, 0.62, sstep(prog(t, LAST, 1.0)));
  return [v, v];
}

function wireGlow(t) {
  let g;
  if (t < tCut) g = 1;
  else if (t < S(5)) g = 1 - sstep(prog(t, tCut, 0.35));
  else g = sstep(prog(t, S(5), 0.3));
  if (t > tShell + SHELL_D) g = 0;
  if (t > LAST) g = sstep(prog(t, LAST + 0.3, 0.7));
  g += 0.7 * pulse(t, wd(1, 'heated'), 0.9, 1) + 0.9 * pulse(t, tBlack, 1.0, 2);
  return g;
}

// ---------------------------------------------------------------- camera shots
const MED_BOX = new THREE.Box3(new THREE.Vector3(-PL_W / 2, 0, -PL_D / 2), new THREE.Vector3(PL_W / 2, PL_H + 0.25, PL_D / 2));
const tmpV = new THREE.Vector3();
function solvePose(box, az, el, topF, botF) {
  const c = box.getCenter(new THREE.Vector3());
  const dir = new THREE.Vector3(Math.sin(az * D2R) * Math.cos(el * D2R), Math.sin(el * D2R), Math.cos(az * D2R) * Math.cos(el * D2R));
  let dist = 1, ly = c.y;
  const corners = [];
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
  for (let it = 0; it < 40; it++) {
    const L = new THREE.Vector3(c.x, ly, c.z);
    camera.position.copy(L).addScaledVector(dir, dist); camera.lookAt(L); camera.updateMatrixWorld();
    let mx = -9, mn = 9;
    for (const p of corners) { const y = tmpV.copy(p).project(camera).y; mx = Math.max(mx, y); mn = Math.min(mn, y); }
    const top = (1 - mx) / 2, bot = (1 - mn) / 2;
    dist *= (bot - top) / (botF - topF);
    const vh = 2 * dist * Math.tan(15 * D2R);
    ly -= ((top + bot) / 2 - (topF + botF) / 2) * vh;
  }
  return { az, el, dist, look: new THREE.Vector3(c.x, ly, c.z) };
}
function box(x0, y0, z0, x1, y1, z1) { return new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1)); }
const MT = 0.18, MB = 0.67;           // medium: object + plinth from 13.5% to 64.5% of the frame height
const CT = 0.22, CB = 0.6;              // close-up subject inside the band, above the captions
const SHOTS = SCRIPT.shots.map((s, i) => ({ ...s, t0: S(s.sentences[0]), t1: i + 1 < SCRIPT.shots.length ? S(SCRIPT.shots[i + 1].sentences[0]) : DUR }));
const Y0 = PL_H;
const SHOTDEF = [
  { pose: solvePose(MED_BOX, -14, 11, MT, MB), move: 'push-in' },
  { pose: solvePose(box(-0.05, Y0 + 0.05, 0.0, 0.05, Y0 + 0.165, 0.05), -10, 7, CT, CB), move: 'drift-up' },
  { pose: solvePose(MED_BOX, -20, 11, MT, MB), move: 'drift-left' },
  { pose: solvePose(box(-0.045, Y0 + 0.12, -0.02, 0.045, Y0 + 0.235, 0.04), 14, 9, CT, CB), move: 'push-in' },
  { pose: solvePose(MED_BOX, 8, 11, MT, MB), move: 'drift-right' },
  { pose: solvePose(box(0.06, Y0, -0.075, 0.165, Y0 + 0.17, 0.075), 24, 9, CT, CB), move: 'pull-out' },
  { pose: solvePose(MED_BOX, 2, 12, MT, MB), move: 'push-in' },
  { pose: solvePose(box(0.04, Y0 + 0.1, -0.05, 0.12, Y0 + 0.26, 0.05), 34, 13, CT, CB), move: 'drift-left' },
  { pose: solvePose(MED_BOX, 16, 11, MT, MB), move: 'to-first' },
];
function moved(pose, move, p) {
  const q = { az: pose.az, el: pose.el, dist: pose.dist, look: pose.look.clone() };
  const k = lerp(-1, 1, p);
  if (move === 'push-in') q.dist *= lerp(1.045, 0.975, p);
  if (move === 'pull-out') q.dist *= lerp(0.965, 1.035, p);
  if (move === 'drift-left') q.az -= 3 * k;
  if (move === 'drift-right') q.az += 3 * k;
  if (move === 'drift-up') { q.el += 1.2 * k; q.look.y += 0.006 * k; }
  if (move === 'drift-down') { q.el -= 1.2 * k; q.look.y -= 0.006 * k; }
  if (move === 'drift') q.az += 2.5 * k;
  return q;
}
const FIRST_START = moved(SHOTDEF[0].pose, SHOTDEF[0].move, 0);
function camAt(t) {
  let i = SHOTS.findIndex(s => t >= s.t0 && t < s.t1); if (i < 0) i = t < SHOTS[0].t0 ? 0 : SHOTS.length - 1;
  const s = SHOTS[i], d = SHOTDEF[i];
  const p = clamp01((t - s.t0) / (s.t1 - s.t0));
  let q;
  if (d.move === 'to-first') {
    const pe = sstep(p), a = d.pose, b = FIRST_START;
    q = { az: lerp(a.az, b.az, pe), el: lerp(a.el, b.el, pe), dist: lerp(a.dist, b.dist, pe), look: a.look.clone().lerp(b.look, pe) };
  } else q = moved(d.pose, d.move, lerp(0.04, 0.96, p));
  const dir = new THREE.Vector3(Math.sin(q.az * D2R) * Math.cos(q.el * D2R), Math.sin(q.el * D2R), Math.cos(q.az * D2R) * Math.cos(q.el * D2R));
  camera.position.copy(q.look).addScaledVector(dir, q.dist); camera.lookAt(q.look); camera.updateMatrixWorld();
  return { i, shot: s };
}

// ---------------------------------------------------------------- state(t)
let curFocus = new THREE.Vector3(), curShot = null;
function state(t) {
  // --- doors / flips
  const f1 = flipAt(t, tFlip1), f2 = flipAt(t, tFlip2);
  const F = P.F, B = P.B;
  let spin = 0;
  if (t >= S(4)) spin = f2.spin; else if (t >= S(1)) spin = f1.spin;
  const doorA = t < S(4) ? f1.door : f2.door;
  F.pivot.rotation.x = doorA;
  // carriage height for shell phase
  let car = 0;
  const UP = 0.103, DOWN = 0.058;
  if (t >= tShell) car = lerp(0, UP, sstep(prog(t, tShell, SHELL_D * 0.6)));
  if (t >= tLower) car = lerp(UP, DOWN, ease(prog(t, tLower, 0.28)));
  if (t >= tPops) car = DOWN + (UP - DOWN) * easeOutBack(prog(t, tPops, 0.45), 2.2);
  if (t >= tToday + 0.1) car = lerp(UP, DOWN, ease(prog(t, tToday + 0.1, 0.28)));
  if (t >= tPops2) car = DOWN + (UP - DOWN) * easeOutBack(prog(t, tPops2, 0.45), 2.2);
  if (t >= LAST) car = lerp(UP, 0, ease(prog(t, LAST + 0.1, 0.7)));
  const lift = (t < S(4) ? f1.lift : f2.lift);
  F.sp.position.y = 0.06 + car + lift; B.sp.position.y = 0.06 + car;
  F.sp.rotation.y = spin;
  const [la, lb] = frontLevels(t);
  setToast(F.slice, la, lb); setToast(B.slice, Math.max(la, lb), Math.max(la, lb));
  // cages: hidden while inside the shell (so the slices stand free in the slots)
  const inShell = t >= tShell + SHELL_D * 0.5 && t < LAST + 0.2;
  F.cage.visible = B.cage.visible = !inShell;
  F.cageMat.emissiveIntensity = 2.2 * pulse(t, tHand2, 1.0, 2);
  // --- wires
  const g = wireGlow(t);
  P.wireC.emissiveIntensity = 7 * g;
  P.wireC.emissive.setHex(t > tBlack - 0.1 && t < S(4) ? 0xff1a00 : 0xff3c00);
  glowLight.intensity = (inShell ? 0 : 0.045 * g);
  // --- peg hand
  let pegX = -0.5, tilt = 0;
  const pegIn = (t0, t1) => lerp(-0.5, -0.158, easeOutBack(prog(t, t0, 0.45), 1.2)) + (t > t1 ? lerp(0, -0.342, easeIn(prog(t, t1, 0.45))) : 0);
  if (t >= S(2) - 0.2 && t < S(4)) pegX = pegIn(S(2) - 0.2, tAway1);
  if (t >= S(5) - 0.1 && t < S(7)) pegX = pegIn(S(5) - 0.1, S(6));
  const fx = t < S(4) ? flipAt(t, tFlip1) : flipAt(t, tFlip2);
  const tp = t < S(4) ? prog(t, tFlip1 - 0.25, 0.25) : prog(t, tFlip2 - 0.25, 0.25);
  tilt = -0.2 * sstep(tp) - 0.12 * (fx.door / 1.2);
  P.peg.position.x = pegX; P.peg.rotation.z = tilt;
  // --- timer
  const tim = P.timer;
  const tIn = dropB(prog(t, tTimer - 0.05, 0.5));
  tim.visible = t >= tTimer - 0.05 && t < LAST + 1.3;
  let dpos = P.timerTop.clone();
  if (t >= tShell) dpos.lerpVectors(P.timerTop, P.timerFront, ease(prog(t, tShell + 0.1, SHELL_D)));
  P.dial.position.copy(dpos);
  P.timerBracket.visible = t < tShell + 0.15;
  tim.position.y = (1 - tIn) * 0.45 + (t > LAST ? easeIn(prog(t, LAST + 0.05, 0.75)) * 0.9 : 0);
  // needle: 0 = run out (pointing up), 1 = wound
  let nv = 0;
  if (t < tCut) nv = lerp(0.85, 0.02, prog(t, tTimer + 0.3, tCut - tTimer - 0.3));
  else if (t < S(5)) nv = lerp(0.02, 0, prog(t, tCut, 0.2));
  else if (t < tLower) nv = lerp(0, 0.8, ease(prog(t, S(5), 0.4))) - 0.25 * prog(t, S(5) + 0.4, tLower - S(5));
  else if (t < tTime) nv = 0.8;
  else if (t < tToday) nv = lerp(0.8, 0, ease(prog(t, tTime, tCuts - tTime)));
  else if (t < tShuts) nv = lerp(0, 0.8, ease(prog(t, tToday + 0.1, 0.3))) * (1 - ease(prog(t, tToday + 0.5, tShuts - tToday - 0.5)));
  if (t < tLower && t >= S(5)) nv = Math.max(0, nv);
  P.needle.rotation.z = -nv * Math.PI * 2 * 0.83;
  // --- outer panels
  const pin = easeOutBack(prog(t, tBoth - 0.05, 0.5), 1.4);
  const pout = t > LAST ? easeIn(prog(t, LAST + 0.05, 0.7)) : 0;
  P.panF.visible = P.panB.visible = t >= tBoth - 0.05 && t < LAST + 1.0;
  P.panF.position.set(lerp(-0.45, 0, pin), pout * 0.9, 0);
  P.panB.position.set(lerp(0.45, 0, pin), pout * 0.9, 0);
  P.wireP.emissiveIntensity = (t < tShell + SHELL_D ? 7 * sstep(prog(t, tOnce, 0.35)) : 0);
  // --- four-slice extensions
  const ein = easeOutBack(prog(t, tFour - 0.05, 0.5), 1.3), eout = easeIn(prog(t, tSmall, 0.45));
  const ex = lerp(0.4, 0, ein) + eout * 0.5;
  P.extL.visible = P.extR.visible = t >= tFour - 0.05 && t < tSmall + 0.5;
  P.extL.position.x = -ex; P.extR.position.x = ex;
  const er = pulse(t, tRest, 1.2, 2);
  P.extMat.emissiveIntensity = 1.6 * er; P.extCage.emissiveIntensity = 2.0 * er;
  P.wireS.emissiveIntensity = 7 * sstep(prog(t, tFour + 0.3, 0.3));
  setToast(P.extL.userData.slice, 0.05 + 0.1 * prog(t, tFour, 2), 0.1); setToast(P.extR.userData.slice, 0.05 + 0.1 * prog(t, tFour, 2), 0.1);
  // --- shell
  const sin = dropB(prog(t, tShell, SHELL_D));
  P.shell.visible = t >= tShell && t < LAST + 1.3;
  P.shell.position.y = (1 - sin) * 0.5 + (t > LAST ? easeIn(prog(t, LAST + 0.05, 0.8)) * 1.0 : 0);
  let vg = 0;
  if (t >= tHeat) vg = sstep(prog(t, tHeat - 0.1, 0.3));
  if (t >= tCuts) vg = 1 - sstep(prog(t, tCuts, 0.25));
  if (t >= tToday + 0.3) vg = sstep(prog(t, tToday + 0.3, 0.3));
  if (t >= tShuts) vg = 1 - sstep(prog(t, tShuts, 0.25));
  P.ventMat.emissiveIntensity = 2.6 * vg; P.slotGlowMat.emissiveIntensity = 0.7 * vg;
  // --- lever + spring
  const lin = easeOutBack(prog(t, tLevIn - 0.05, 0.45), 1.4);
  P.lever.visible = t >= tLevIn - 0.05 && t < LAST + 1.3;
  P.lever.position.set(lerp(0.35, 0, lin), t > LAST ? easeIn(prog(t, LAST + 0.05, 0.8)) * 1.0 : 0, 0);
  const ky = lerp(0.065, 0.175, (car - DOWN) / (UP - DOWN));
  const kyy = t < tLower ? 0.175 : Math.min(0.175, Math.max(0.065, ky));
  P.knob.position.y = kyy;
  P.spring.position.y = kyy + 0.008; P.spring.scale.y = Math.max(0.004, 0.188 - (kyy + 0.008));
  // --- smoke and steam
  let sm = 0, steam = 0;
  if (t < S(1)) sm = lerp(0.8, 1, sstep(prog(t, 0, 1.5)));
  if (t >= tBlack - 0.2 && t < S(4)) sm = sstep(prog(t, tBlack - 0.2, 0.8));
  if (t > LAST) sm = 0.8 * sstep(prog(t, LAST + 0.2, 1.0));
  if ((t > tPops && t < tToday) || (t > tPops2 && t < LAST + 0.3)) steam = 0.35;
  const src = t > tShell + 0.3 && t < LAST + 0.3 ? new THREE.Vector3(0, Y0 + 0.25, 0) : new THREE.Vector3(0, Y0 + 0.15, 0.03);
  smokeP.forEach(s => {
    const life = (t * SMOKE_SPEED + s.ph) % 1;
    const amt = Math.max(sm, steam);
    s.m.position.set(src.x + s.x * (0.4 + life) + Math.sin(life * 5 + s.sw) * 0.012, src.y + life * 0.22, src.z + s.z * 0.5);
    s.m.scale.setScalar(s.s * (0.6 + life * 1.8));
    s.m.quaternion.copy(camera.quaternion); s.m.rotateZ(s.sw + life * s.spin);
    s.m.material.opacity = amt * 0.75 * Math.sin(Math.PI * life);
    s.m.material.color.setHex(sm >= steam ? 0x6f6a66 : 0xe8e4de);
  });
  // --- camera (set before smoke orientation on the next call; do it first)
}
// peg "hand": a plain wooden peg on a brass foot, standing on the table left of the plinth
{
  const peg = new THREE.Group(); peg.position.set(-0.5, 0, 0.088); scene.add(peg); P.peg = peg;
  const pw = new THREE.MeshPhysicalMaterial({ color: 0xd2a56a, roughness: 0.45, clearcoat: 0.4, map: woodPlinth });
  mesh(new THREE.CylinderGeometry(0.024, 0.026, 0.008, 32), M.brass(), 0, 0.004, 0, peg);
  mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.14, 24), pw, 0, 0.078, 0, peg);
  mesh(new THREE.SphereGeometry(0.014, 24, 16), pw, 0, 0.15, 0, peg);
}

// ---------------------------------------------------------------- post: composer, bokeh
const rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: SCALE >= 2 ? 0 : 4 });
const composer = new EffectComposer(renderer, rt);
composer.setPixelRatio(1); composer.setSize(W, H);
composer.addPass(new RenderPass(scene, camera));
const bokeh = new BokehPass(scene, camera, { focus: 1, aperture: 0.02, maxblur: 0.018 });
const bokehRender = bokeh.render.bind(bokeh);
bokeh.render = (...a) => { smoke.visible = false; bokehRender(...a); smoke.visible = true; };
composer.addPass(bokeh);
const bloom = new UnrealBloomPass(new THREE.Vector2(W / 2, H / 2), 0.2, 0.25, 3.0);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const FOCUS = {
  bread: () => P.F.slice.getWorldPosition(new THREE.Vector3()),
  element: () => new THREE.Vector3(0, Y0 + 0.09, 0.02),
  timer: () => P.dial.getWorldPosition(new THREE.Vector3()),
  extension: () => new THREE.Vector3(0.11, Y0 + 0.09, 0),
  slots: () => new THREE.Vector3(0, Y0 + 0.2, 0.0),
  lever: () => new THREE.Vector3(0.1, Y0 + 0.14, 0),
};
const APERTURE = { medium: 0.02, close: 0.012 };

// ---------------------------------------------------------------- 2D output
const out = document.getElementById('out');
const ctx = out.getContext('2d');
await document.fonts.load('500 60px Jost');
function drawCaption(t) {
  let c = null;
  for (const ch of CHUNKS) if (ch.start <= t + 1e-6) c = ch;
  if (!c) return;
  ctx.save();
  ctx.font = '500 60px Jost'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
  ctx.shadowColor = 'rgba(0,0,0,0.75)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 3;
  const cy = OH * 0.68, lh = 70, n = c.lines.length;
  c.lines.forEach((l, i) => ctx.fillText(l, OW / 2, cy + (i - (n - 1) / 2) * lh));
  ctx.restore();
}
function drawVignette() {
  const g = ctx.createRadialGradient(OW / 2, OH * 0.47, OH * 0.33, OW / 2, OH * 0.47, OH * 0.62);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.5)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, OW, OH);
}
function drawBand() { // 7:8 band guide (stills only)
  const bh = Math.round(OW * 8 / 7), y0 = (OH - bh) / 2;
  ctx.save(); ctx.strokeStyle = 'rgba(255,230,0,0.9)'; ctx.lineWidth = 3; ctx.setLineDash([16, 10]);
  ctx.strokeRect(2, y0, OW - 4, bh); ctx.beginPath(); ctx.moveTo(0, y0 + bh * 0.8); ctx.lineTo(OW, y0 + bh * 0.8); ctx.stroke(); ctx.restore();
}

function renderAt(t, opts = {}) {
  const { shot } = camAt(t);
  state(t);
  const fp = FOCUS[shot.focus] ? FOCUS[shot.focus]() : new THREE.Vector3(0, Y0 + 0.1, 0);
  const vz = fp.clone().applyMatrix4(camera.matrixWorldInverse).z;
  bokeh.uniforms.focus.value = -vz;
  bokeh.uniforms.aperture.value = opts.aperture ?? APERTURE[shot.shot] ?? 0.02;
  bokeh.uniforms.maxblur.value = 0.022;
  composer.render();
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(glCanvas, 0, 0, OW, OH);
  drawVignette();
  if (opts.captions !== false) drawCaption(t);
  if (opts.band) drawBand();
  if (opts.label) { ctx.fillStyle = '#ff0'; ctx.font = '600 40px Jost'; ctx.textAlign = 'left'; ctx.fillText(opts.label, 20, 50); }
  return out.toDataURL('image/png');
}
window.renderFrame = (f, opts) => renderAt(f / FPS, opts);
window.renderTime = (t, opts) => renderAt(t, opts);
window.sceneInfo = () => {
  const gl = renderer.getContext(); const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return { frames: NF, duration: DUR, fps: FPS, scale: SCALE, renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) };
};
window.sceneReady = true;
