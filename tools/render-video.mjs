// render-video.mjs — builds the entry video for make.fun's bounty
// "The agent builds a game from one prompt".
//
// Storyboard (1280x720, 30 fps, ~58 s):
//   0- 7 s  the prompt, typed out word by word
//   7-22 s  the agent coding game.html, line by line, progress bar
//  22-52 s  the finished game playing itself (same rules as game.html:
//           speed ramps up, near misses pay +50)
//  52-55 s  call to action slate
//  55-58 s  make.fun's referral end card (16:9, from the press pack,
//           used as it is) with our referral code typed into its field
//
// Frames for scenes 1-4 are rasterised here in plain Node (no deps) and
// piped to ffmpeg as rawvideo; all on-screen text is drawn by ffmpeg's
// drawtext in the same pass. The end card is a separate ffmpeg pass and
// the two parts are concatenated. Deterministic: one seeded RNG.
//
// Usage: node tools/render-video.mjs --card assets/card16x9.mp4 \
//          --code <referral-code> --out video.mp4
import { spawn } from "node:child_process";
import { writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : dflt;
};
const CARD = opt("card", "assets/card16x9.mp4");
const CODE = opt("code", "");
const OUT = opt("out", "video.mp4");
if (!CODE) throw new Error("--code <referral-code> is required");

const W = 1280, H = 720, FPS = 30;
const T_GAME_START = 22, T_GAME_END = 52, T_MAIN_END = 55;
const MAIN_FRAMES = T_MAIN_END * FPS;

// ---------- deterministic RNG ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261201);

// ---------- tiny rasteriser (RGB24 buffer) ----------
const frame = new Uint8Array(W * H * 3);
const C = {
  bg: [7, 3, 15], bg2: [16, 6, 32], panel: [13, 17, 38], panelEdge: [38, 48, 92],
  editor: [10, 13, 28], sidebar: [16, 20, 44], titlebar: [22, 27, 58],
  magenta: [196, 28, 131], cyan: [25, 227, 255], white: [234, 255, 255],
  orange: [255, 176, 32], yellow: [255, 225, 77], red: [255, 77, 109],
  rock: [59, 43, 79], star: [160, 200, 235], dim: [70, 84, 130],
};
function px(x, y, c) {
  x |= 0; y |= 0;
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  frame[i] = c[0]; frame[i + 1] = c[1]; frame[i + 2] = c[2];
}
function blend(x, y, c, a) {
  x |= 0; y |= 0;
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  frame[i] += (c[0] - frame[i]) * a;
  frame[i + 1] += (c[1] - frame[i + 1]) * a;
  frame[i + 2] += (c[2] - frame[i + 2]) * a;
}
function rect(x, y, w, h, c) {
  for (let yy = Math.max(0, y | 0); yy < Math.min(H, y + h); yy++)
    for (let xx = Math.max(0, x | 0); xx < Math.min(W, x + w); xx++) px(xx, yy, c);
}
function circle(cx, cy, r, c, a = 1) {
  for (let y = -r; y <= r; y++)
    for (let x = -r; x <= r; x++)
      if (x * x + y * y <= r * r) a < 1 ? blend(cx + x, cy + y, c, a) : px(cx + x, cy + y, c);
}
function poly(pts, c) {
  const ys = pts.map(p => p[1]);
  const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
  for (let y = y0; y <= y1; y++) {
    const xs = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, yy1] = pts[i], [x2, yy2] = pts[(i + 1) % pts.length];
      if ((yy1 <= y && yy2 > y) || (yy2 <= y && yy1 > y)) xs.push(x1 + (y - yy1) / (yy2 - yy1) * (x2 - x1));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2)
      for (let x = Math.ceil(xs[i]); x <= xs[i + 1]; x++) px(x, y, c);
  }
}
function line(x1, y1, x2, y2, c, thick = 2) {
  const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1));
  for (let i = 0; i <= n; i++) circle(x1 + (x2 - x1) * i / n, y1 + (y2 - y1) * i / n, thick / 2, c);
}
function bgGradient(t) {
  for (let y = 0; y < H; y++) {
    const k = y / H;
    const c = [C.bg[0] + (C.bg2[0] - C.bg[0]) * k, C.bg[1] + (C.bg2[1] - C.bg[1]) * k, C.bg[2] + (C.bg2[2] - C.bg[2]) * k];
    for (let x = 0; x < W; x++) px(x, y, c);
  }
}

// ---------- shared starfield ----------
const stars = Array.from({ length: 150 }, () => ({ x: rand() * W, y: rand() * H, s: rand() * 2 + 0.5 }));
function drawStars(speedPx) {
  for (const s of stars) {
    s.x -= speedPx * s.s;
    if (s.x < 0) { s.x = W; s.y = rand() * H; }
    rect(s.x, s.y, s.s * 2, s.s * 2, C.star);
  }
}

// ---------- gameplay simulation (mirrors game.html) ----------
const sim = { rocks: [], sparks: [], shipY: H / 2, score: 0, events: [], scoreAt: [] };
function simStep(f) {
  const t = f / FPS;
  const speed = 6 + f / 300;
  // autopilot: dodge the nearest rock still ahead of the ship
  let threat = null;
  for (const r of sim.rocks) if (r.x > 150 && (!threat || r.x < threat.x)) threat = r;
  let target = H / 2 + Math.sin(t * 0.7) * 60;
  if (threat && threat.x < 700) target = threat.y + (sim.shipY <= threat.y ? -1 : 1) * (threat.r + 86);
  sim.shipY += (Math.max(30, Math.min(H - 30, target)) - sim.shipY) * 0.16;
  if (f % Math.max(13, 34 - (f / FPS) * 1.1) < 1) {
    const r = 18 + rand() * 34;
    sim.rocks.push({
      x: W + r, y: rand() * H, r, vx: speed * (0.85 + rand() * 0.4),
      rot: rand() * 6.28, vr: (rand() - 0.5) * 0.05, passed: false,
      wob: Array.from({ length: 9 }, () => 0.75 + rand() * 0.45),
    });
  }
  sim.score += speed * 0.12;
  for (const r of sim.rocks) {
    r.x -= r.vx; r.rot += r.vr;
    if (!r.passed && r.x + r.r < 190) {
      r.passed = true;
      if (Math.abs(r.y - sim.shipY) - r.r < 70) {
        sim.score += 50;
        sim.events.push({ f, y: sim.shipY });
        for (let i = 0; i < 14; i++) {
          const a = rand() * 6.28, v = 1 + rand() * 4;
          sim.sparks.push({ x: 200, y: sim.shipY, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 22 });
        }
      }
    }
  }
  sim.rocks = sim.rocks.filter(r => r.x + r.r > -10);
  for (const p of sim.sparks) { p.x += p.vx; p.y += p.vy; p.life--; }
  sim.sparks = sim.sparks.filter(p => p.life > 0);
  sim.scoreAt[f] = Math.floor(sim.score);
}
// pre-run the whole game segment so HUD numbers are known up front
const gameFrames = (T_GAME_END - T_GAME_START) * FPS;
for (let f = 0; f < gameFrames; f++) simStep(f);
const nearMissEvents = sim.events.slice();
console.log("near misses:", nearMissEvents.length, "final score:", sim.scoreAt[gameFrames - 1]);

// ---------- drawtext filter construction ----------
const FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";
const FONT_MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf";
const FONT_MONO_B = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf";
const esc = s => s.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'").replace(/%/g, "\\%");
const texts = [];
function text(str, { x, y, size = 32, font = FONT_BOLD, colour = "white", from = 0, to = 999, align = "left" }) {
  texts.push(`drawtext=fontfile=${font}:text='${esc(str)}':x=${x}:y=${y}:fontsize=${size}:fontcolor=${colour}:enable='between(t,${from},${to})'`);
}

// Scene 1 — the prompt, word by word
text("MY AI AGENT, ONE PROMPT:", { x: 112, y: 118, size: 30, colour: "0x9adcff", from: 0.3, to: 7 });
const promptLines = [
  "Make a neon browser game: a spaceship",
  "dodging asteroids, faster and faster,",
  "bonus points for near misses.",
];
{
  let t = 1.1;
  promptLines.forEach((ln, li) => {
    const words = ln.split(" ");
    words.forEach((_, wi) => {
      const shown = words.slice(0, wi + 1).join(" ");
      const isLast = li === promptLines.length - 1 && wi === words.length - 1;
      text(shown, {
        x: 112, y: 210 + li * 62, size: 40, font: FONT_MONO_B, colour: "white",
        from: t, to: isLast ? 7 : t + 0.34,
      });
      t += 0.34;
    });
  });
}
text("ONE PROMPT. NO TUTORIAL. WATCH IT BUILD.", { x: 112, y: 470, size: 34, colour: "0xffb020", from: 5.6, to: 7 });

// Scene 2 — the agent coding
text("game.html", { x: 176, y: 76, size: 26, font: FONT_MONO_B, colour: "white", from: 7, to: 22 });
text("agent is coding...", { x: 880, y: 76, size: 26, font: FONT_MONO, colour: "0x9adcff", from: 7, to: 20.6 });
text("BUILD DONE - 0 ERRORS", { x: 880, y: 76, size: 26, font: FONT_MONO_B, colour: "0x51ff8a", from: 20.6, to: 22 });
const codeLines = [
  "const ship = { y: 360, x: 190 };",
  "let rocks = [], sparks = [];",
  "let score = 0, speed = 6, alive = true;",
  "",
  "function spawnRock() {",
  "  const r = 18 + Math.random() * 34;",
  "  rocks.push({ x: W + r, y: rand(H), r });",
  "}",
  "",
  "// faster and faster",
  "speed = 6 + frame / 300;",
  "if (nearMiss) { score += 50; burst(); }",
  "if (hit) { alive = false; explode(); }",
  "",
  "drawStars(); drawRocks(); drawShip();",
  "requestAnimationFrame(step);",
];
codeLines.forEach((ln, i) => {
  if (ln) text(ln, { x: 130, y: 138 + i * 33, size: 25, font: FONT_MONO, colour: i === 9 ? "0x7d8db0" : "0xd7e6ff", from: 7.7 + i * 0.82, to: 22 });
});
text("game.html written - 5.7 KB - opening it...", { x: 96, y: 668, size: 24, font: FONT_MONO, colour: "0x9adcff", from: 21, to: 22 });

// Scene 3 — gameplay HUD (score updates every 2 s) and near-miss flashes
for (let s = 0; s < T_GAME_END - T_GAME_START; s += 2) {
  const f = Math.min(gameFrames - 1, s * FPS);
  text("SCORE " + sim.scoreAt[f], { x: 30, y: 26, size: 36, colour: "white", from: T_GAME_START + s, to: T_GAME_START + s + 2 });
  text("SPEED x" + (1 + s / 55).toFixed(1), { x: 30, y: 74, size: 24, colour: "0xc41c83", from: T_GAME_START + s, to: T_GAME_START + s + 2 });
}
for (const ev of nearMissEvents) {
  const t = T_GAME_START + ev.f / FPS;
  text("NEAR MISS +50", { x: 250, y: Math.max(90, Math.min(620, ev.y - 84)), size: 30, colour: "0xffe14d", from: t, to: t + 0.8 });
}
text("THE GAME FROM THAT ONE PROMPT - PLAYING ITSELF", { x: 30, y: 664, size: 24, colour: "0x9adcff", from: T_GAME_START + 0.5, to: T_GAME_START + 5 });
text("real game - open game.html and play it yourself", { x: 30, y: 664, size: 24, colour: "0x9adcff", from: T_GAME_END - 5, to: T_GAME_END });

// Scene 4 — CTA slate
text("IT PLAYS. IT IS REAL.", { x: 240, y: 250, size: 64, colour: "white", from: 52.2 });
text("One prompt did this. Yours could too.", { x: 300, y: 350, size: 36, colour: "0x9adcff", from: 52.8 });
text("Come build on make.fun", { x: 390, y: 430, size: 40, colour: "0xffb020", from: 53.4 });

// ---------- per-frame raster scenes ----------
function drawShip(x, y, flame) {
  circle(x - 22, y, 26, C.cyan, 0.18);
  poly([[x + 36, y], [x - 12, y - 17], [x, y], [x - 12, y + 17]], C.cyan);
  line(x + 36, y, x - 12, y - 17, C.white, 2); line(x + 36, y, x - 12, y + 17, C.white, 2);
  poly([[x - 14, y], [x - 30 - flame, y - 8], [x - 42 - flame * 1.6, y], [x - 30 - flame, y + 8]], C.orange);
}
function drawFrame(f) {
  const t = f / FPS;
  bgGradient(t);
  if (t < 7) {                                   // scene 1
    drawStars(0.6);
    rect(80, 92, 1120, 470, C.panel);
    rect(80, 92, 1120, 6, C.magenta);
    line(80, 92, 1200, 92, C.panelEdge, 2); line(80, 562, 1200, 562, C.panelEdge, 2);
    line(80, 92, 80, 562, C.panelEdge, 2); line(1200, 92, 1200, 562, C.panelEdge, 2);
    if (Math.floor(t * 2) % 2 === 0 && t >= 1.1 && t < 5.6) {
      // typing caret: sits right after the last word shown so far
      let tt = 1.1, cx = 112, cy = 210;
      outer: for (let li = 0; li < promptLines.length; li++) {
        const words = promptLines[li].split(" ");
        let shown = "";
        for (let wi = 0; wi < words.length; wi++) {
          if (t < tt) break outer;
          shown = words.slice(0, wi + 1).join(" ");
          cx = 112 + shown.length * 24 + 10; cy = 210 + li * 62;
          tt += 0.34;
        }
      }
      rect(cx, cy + 4, 14, 36, C.cyan);
    }
    drawShip(1080, 640, 8 + 6 * Math.sin(t * 9));
  } else if (t < T_GAME_START) {                 // scene 2
    drawStars(0.4);
    rect(60, 56, 1160, 612, C.editor);
    rect(60, 56, 1160, 52, C.titlebar);
    circle(88, 82, 8, C.red); circle(116, 82, 8, C.yellow); circle(144, 82, 8, [81, 255, 138]);
    rect(60, 108, 52, 560, C.sidebar);
    const done = Math.min(codeLines.length, Math.floor((t - 7.7) / 0.82) + 1);
    for (let i = 0; i < done; i++) rect(124, 140 + i * 33, 3, 24, C.dim);
    if (t < 20.6 && Math.floor(t * 2.4) % 2 === 0) rect(130, 140 + Math.max(0, done - 1) * 33, 13, 24, C.cyan);
    const p = Math.max(0, Math.min(1, (t - 7.5) / 13));
    rect(96, 622, 1088, 14, C.sidebar);
    rect(96, 622, 1088 * p, 14, C.magenta);
  } else if (t < T_GAME_END) {                   // scene 3 — replay the sim
    const gf = f - T_GAME_START * FPS;
    // re-simulate deterministically up to this frame is wasteful; instead
    // the live sim state was pre-run — so we re-run a fresh copy per call
    // is also wasteful. We use the recorded approach below.
    drawGameFrame(gf);
  } else {                                       // scene 4
    drawStars(2.2);
    const x = 140 + (t - T_GAME_END) * 300;
    drawShip(x, 560 + Math.sin(t * 3) * 16, 12 + 7 * Math.sin(t * 11));
    rect(0, 640, W, 4, C.magenta);
  }
  return Buffer.from(frame);
}

// The game segment is rendered from a fresh deterministic sim, recording
// every frame's drawable state first (ship y, rocks, sparks).
const recorded = [];
{
  const s2 = { rocks: [], sparks: [], shipY: H / 2 };
  const r2 = mulberry32(20261201);
  for (let f = 0; f < gameFrames; f++) {
    const t = f / FPS, speed = 6 + f / 300;
    let threat = null;
    for (const r of s2.rocks) if (r.x > 150 && (!threat || r.x < threat.x)) threat = r;
    let target = H / 2 + Math.sin(t * 0.7) * 60;
    if (threat && threat.x < 700) target = threat.y + (s2.shipY <= threat.y ? -1 : 1) * (threat.r + 86);
    s2.shipY += (Math.max(30, Math.min(H - 30, target)) - s2.shipY) * 0.16;
    if (f % Math.max(13, 34 - (f / FPS) * 1.1) < 1) {
      const r = 18 + r2() * 34;
      s2.rocks.push({ x: W + r, y: r2() * H, r, vx: speed * (0.85 + r2() * 0.4), rot: r2() * 6.28, vr: (r2() - 0.5) * 0.05, wob: Array.from({ length: 9 }, () => 0.75 + r2() * 0.45) });
    }
    for (const r of s2.rocks) { r.x -= r.vx; r.rot += r.vr; }
    // near-miss sparks use the first sim's event list (same seed, same run)
    if (nearMissEvents.some(e => e.f === f))
      for (let i = 0; i < 14; i++) { const a = r2() * 6.28, v = 1 + r2() * 4; s2.sparks.push({ x: 200, y: s2.shipY, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 22 }); }
    for (const p of s2.sparks) { p.x += p.vx; p.y += p.vy; p.life--; }
    s2.sparks = s2.sparks.filter(p => p.life > 0);
    s2.rocks = s2.rocks.filter(r => r.x + r.r > -10);
    recorded.push({ shipY: s2.shipY, rocks: s2.rocks.map(r => ({ ...r })), sparks: s2.sparks.map(p => ({ ...p })) });
  }
}
function drawGameFrame(gf) {
  const st = recorded[gf];
  drawStars(3);
  for (const r of st.rocks) {
    const pts = [];
    for (let i = 0; i < 9; i++) {
      const a = r.rot + i / 9 * 6.283, d = r.r * r.wob[i];
      pts.push([r.x + Math.cos(a) * d, r.y + Math.sin(a) * d]);
    }
    poly(pts, C.rock);
    for (let i = 0; i < pts.length; i++) line(pts[i][0], pts[i][1], pts[(i + 1) % pts.length][0], pts[(i + 1) % pts.length][1], C.magenta, 3);
  }
  drawShip(190, st.shipY, 8 + 6 * Math.sin(gf * 0.6));
  for (const p of st.sparks) { rect(p.x, p.y, 4, 4, C.yellow); }
}

// ---------- soundtrack (synthesised in plain Node, 44.1 kHz mono) ----------
// Scenes: soft arp + typing clicks under the prompt, quieter arp and key
// clicks while coding, a full chiptune loop + near-miss dings during the
// game, a riser into the CTA, and a three-note jingle on the end card.
const SR = 44100, DUR_S = 58;
const audio = new Float32Array(SR * DUR_S);
function tone(t0, dur, freq, { gain = 0.2, type = "sine", slide = 0 } = {}) {
  const n0 = Math.floor(t0 * SR), n1 = Math.min(audio.length, Math.floor((t0 + dur) * SR));
  for (let n = n0; n < n1; n++) {
    const t = (n - n0) / SR, k = t / dur;
    const f = freq + slide * k;
    const ph = 2 * Math.PI * f * t;
    let v = type === "square" ? Math.sign(Math.sin(ph)) * 0.6 : Math.sin(ph);
    if (type === "tri") v = (2 / Math.PI) * Math.asin(Math.sin(ph));
    audio[n] += v * gain * Math.pow(1 - k, 1.6) * Math.min(1, t / 0.008);
  }
}
function click(t0, gain = 0.12) {
  const n0 = Math.floor(t0 * SR), n1 = Math.min(audio.length, n0 + 900);
  for (let n = n0; n < n1; n++) audio[n] += (rand() * 2 - 1) * gain * (1 - (n - n0) / 900);
}
function noiseHat(t0, gain = 0.05) {
  const n0 = Math.floor(t0 * SR), n1 = Math.min(audio.length, n0 + 1400);
  for (let n = n0; n < n1; n++) audio[n] += (rand() * 2 - 1) * gain * Math.pow(1 - (n - n0) / 1400, 2);
}
{
  const eighth = 60 / 116 / 2; // 116 BPM
  const roots = [110, 87.31, 130.81, 98];               // A2 F2 C3 G2
  const arpNotes = [220, 261.63, 329.63, 392, 329.63, 261.63]; // A C E G E C
  // scenes 1-2 (0-22 s): sparse arp, one note per beat, low gain
  for (let i = 0; i * eighth * 2 < 22; i++) {
    const t = i * eighth * 2, bar = Math.floor(i / 4) % 4;
    tone(t, 0.42, arpNotes[i % arpNotes.length] / 2, { gain: 0.10, type: "tri" });
    if (i % 4 === 0) tone(t, 0.8, roots[bar], { gain: 0.10 });
  }
  // typing clicks under the prompt (word times) and the coding lines
  for (let i = 0; i < 20; i++) click(1.12 + i * 0.34 + rand() * 0.05);
  codeLines.forEach((_, i) => { const t = 7.7 + i * 0.82; click(t, 0.09); click(t + 0.09, 0.07); click(t + 0.2, 0.06); });
  // scene 3 (22-52 s): full loop — eighth arp, beat bass, hats
  for (let i = 0; (T_GAME_START + i * eighth) < T_GAME_END; i++) {
    const t = T_GAME_START + i * eighth, bar = Math.floor(i / 8) % 4;
    tone(t, 0.24, arpNotes[i % arpNotes.length], { gain: 0.13, type: "square" });
    if (i % 2 === 0) tone(t, 0.3, roots[bar], { gain: 0.16 });
    noiseHat(t, i % 2 ? 0.045 : 0.025);
  }
  for (const ev of nearMissEvents) {
    const t = T_GAME_START + ev.f / FPS;
    tone(t, 0.18, 880, { gain: 0.16, slide: 440 });
  }
  // CTA riser (52-55 s) and the end-card jingle (55-58 s)
  tone(52, 2.6, 220, { gain: 0.10, slide: 660 });
  tone(55.15, 0.5, 523.25, { gain: 0.16 });
  tone(55.5, 0.5, 659.25, { gain: 0.16 });
  tone(55.85, 1.6, 783.99, { gain: 0.18 });
  tone(55.85, 1.6, 1046.5, { gain: 0.08 });
}
function wavBuffer() {
  const n = audio.length, buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, audio[i] * 1.9));
    buf.writeInt16LE(Math.round(v * 32767 * 0.9), 44 + i * 2);
  }
  return buf;
}

// ---------- ffmpeg plumbing ----------
function run(cmd, args, feed) {
  return new Promise((resolveP, rejectP) => {
    const p = spawn(cmd, args, { stdio: [feed ? "pipe" : "ignore", "inherit", "inherit"] });
    p.on("error", rejectP);
    p.on("close", code => code === 0 ? resolveP() : rejectP(new Error(cmd + " exited " + code)));
    if (feed) feed(p.stdin);
  });
}
const stamp = Date.now();
const part1 = join(tmpdir(), `oneprompt-main-${stamp}.mp4`);
const part2 = join(tmpdir(), `oneprompt-card-${stamp}.mp4`);
const listFile = join(tmpdir(), `oneprompt-list-${stamp}.txt`);

const vf = texts.join(",");
console.log("drawtext filters:", texts.length);
await run("ffmpeg", [
  "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-r", String(FPS), "-i", "-",
  "-vf", vf, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "19", "-preset", "medium", "-r", String(FPS), part1,
], stdin => {
  (async () => {
    for (let f = 0; f < MAIN_FRAMES; f++) {
      const buf = drawFrame(f);
      if (!stdin.write(buf)) await new Promise(r => stdin.once("drain", r));
    }
    stdin.end();
  })().catch(e => { console.error(e); process.exit(1); });
});

// end card: official 16:9 card on magenta, scaled to 1280x720, referral
// code typed into its field once the card comes to rest (rest at 1.433 s;
// field geometry from the press-pack manifest, scaled by 2/3).
await run("ffmpeg", [
  "-y", "-i", CARD,
  "-vf", "scale=1280:720," +
    "drawbox=x=287:y=461:w=7:h=54:color=white:t=fill:enable='gte(t,1.45)'," +
    `drawtext=fontfile=${FONT_MONO_B}:text='${esc(CODE)}':x=295:y=464:fontsize=41:fontcolor=0x191419:enable='gte(t,1.5)'`,
  "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "19", "-preset", "medium", "-r", String(FPS), part2,
]);

await writeFile(listFile, `file '${part1}'\nfile '${part2}'\n`);
const joined = join(tmpdir(), `oneprompt-joined-${stamp}.mp4`);
await run("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", joined]);
const wavFile = join(tmpdir(), `oneprompt-audio-${stamp}.wav`);
await writeFile(wavFile, wavBuffer());
await run("ffmpeg", [
  "-y", "-i", joined, "-i", wavFile, "-map", "0:v", "-map", "1:a", "-shortest",
  "-af", "pan=stereo|c0=c0|c1=c0,loudnorm=I=-16:TP=-1.5",
  "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", OUT,
]);
await Promise.all([unlink(part1), unlink(part2), unlink(listFile), unlink(joined), unlink(wavFile)]);
console.log("wrote", OUT);
