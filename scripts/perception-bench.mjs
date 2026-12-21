// How much of a planted problem do the senses notice? Synthetic screens and sounds with a
// known answer. Usage: node scripts/perception-bench.mjs [path to an older build to compare]
// The screen part runs the shipped probe in the official Luau VM and needs LUAU_BIN.
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runProbe } from "../test/scene.mjs";

const repo = join(fileURLToPath(import.meta.url), "../..");
const old = process.argv[2] && resolve(process.argv[2]);
const load = (base, file) => import(pathToFileURL(join(base, "dist/senses", file)).href);
let seed = 20261221;
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pct = (a, b) => b ? Math.round(100 * a / b) : null;

// ---- screens ----
const PROBLEMS = {
  "invisible overlay": ["blocked", "partly-blocked"], "under the jump button": ["jump-button"], "under the top bar": ["topbar"],
  "tiny scaled text": ["small-text"], "sound out of range": ["out-of-range"], "same color for some players": ["color-only"], "cropped text": ["overflow"],
};
function screen(problem) {
  const [w, h] = [[844, 390], [932, 430], [667, 375], [1180, 820]][int(0, 3)];
  const button = (name, box, more = {}) => ({ class: "TextButton", name, box, text: "Go", size: 18, bg: 0x1f2937, ink: 0xffffff, ...more });
  const rows = Array.from({ length: int(3, 5) }, (_, i) => button("Item" + "ABCDE"[i], [20 + i * 130, 40, 120, 48]));
  const hud = { class: "ScreenGui", name: "HUD", children: [...rows, { class: "TextLabel", name: "Money", box: [20, 120, 140, 30], text: "$", size: 20, bg: 0x101010, ink: 0xffffff }] };
  const jump = [w - 95, h - 58 - 90, 70, 70];
  const gui = [hud, { class: "ScreenGui", name: "TouchGui", children: [{ class: "Frame", name: "TouchControlFrame", box: [0, 0, w, h - 58], children: [{ class: "ImageButton", name: "JumpButton", box: jump }] }] }];
  const world = [{ class: "Part", name: "Fountain", at: [int(5, 60), 0, 0], children: [{ class: "Sound", name: "Water", loop: true, loud: 80, reach: 120 }] }];
  // Harmless things that look like problems.
  if (rnd() < 0.5) gui.push({ class: "ScreenGui", name: "Decor", order: 3, children: [{ class: "Frame", name: "Vignette", box: [0, 0, w, h - 58] }] });
  if (rnd() < 0.4) gui.push({ class: "ScreenGui", name: "Menu", order: 5, children: [{ class: "Frame", name: "Backdrop", box: [0, 0, w, h - 58], active: true, bg: 0, children: [button("Close", [w / 2 - 60 | 0, 200, 120, 48])] }] });
  if (problem === "invisible overlay") { gui.splice(1, gui.length - 1, gui.find(g => g.name === "TouchGui"), { class: "ScreenGui", name: "Fade", order: 9, children: [{ class: "Frame", name: "Cover", box: [0, 0, int(200, w), int(110, h - 58)], active: true }] }); }
  if (problem === "under the jump button") hud.children.push(button("Sprint", [jump[0] - 60, jump[1] + int(0, 40), 100, 50]));
  if (problem === "under the top bar") hud.under = 58, hud.children.push(button("Codes", [int(5, 40), -52, 90, 46]));
  if (problem === "tiny scaled text") hud.children.push({ class: "TextLabel", name: "Hint", box: [200, 120, 90, 14], text: "Hint", scaled: true, lines: int(6, 11), bg: 0x101010, ink: 0xffffff });
  if (problem === "sound out of range") world.push({ class: "Part", name: "Bell", at: [int(200, 500), 0, 0], children: [{ class: "Sound", name: "Ring", loud: 0, reach: int(40, 120) }] });
  if (problem === "same color for some players") hud.children.push(...[0xc8503c, 0x7d7d32].map((bg, i) => ({ class: "TextButton", name: "Pick" + "AB"[i], box: [250 + i * 80, 170, 60, 50], text: "", bg })));
  if (problem === "cropped text") rows[0].fits = false;
  return { view: [w, h], topbar: [int(104, 160), w, 58], gui, world, sounds: [{ class: "Sound", name: "Music", loud: 70, loop: true }] };
}
async function screens(base, scenes) {
  const { CLIENT_PROBE } = await load(base, "probe.js"), { inspectClient } = await load(base, "client.js");
  const found = Object.fromEntries(Object.keys(PROBLEMS).map(k => [k, 0]));
  let extra = 0, clean = 0;
  for (const { problem, scene } of scenes) {
    const { findings } = inspectClient(runProbe(process.env.LUAU_BIN, join(repo, "test/gui-mock.luau"), CLIENT_PROBE, scene));
    if (problem && findings.some(f => PROBLEMS[problem].includes(f.code))) found[problem]++;
    // A serious flag that the planted problem does not explain is a false alarm.
    if (findings.some(f => f.priority < 3 && !(PROBLEMS[problem] ?? []).includes(f.code) && !(problem === "under the top bar" && f.code === "clipped"))) extra++;
    if (!problem) clean++;
  }
  return { found, screensWithFalseAlarm: extra, screens: scenes.length, clean };
}

// ---- pixels ----
async function pixels() {
  const { look, textContrast } = await load(repo, "sight.js");
  let first = 0;
  const trials = 240;
  for (let t = 0; t < trials; t++) {
    const W = 800, H = 400, rgb = Buffer.alloc(W * H * 3), kind = t % 3, odd = int(0, 7);
    const base = [0, 0, 0].map(() => int(60, 180)), patch = Array.from({ length: 600 }, () => (rnd() - .5) * (t % 2 ? 40 : 0));
    const color = [0, 0, 0].map(() => int(40, 190)), other = kind === 0 ? [Math.min(255, color[1] + 90), color[2], color[0]] : kind === 1 ? color.map(v => Math.min(255, v + 90)) : color;
    for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++, i++) rgb[i] = Math.max(0, Math.min(255, base[c] + patch[((y / 40 | 0) * 20 + (x / 40 | 0)) * 3 + c]));
    const boxes = Array.from({ length: 8 }, (_, n) => ({ x: 40 + n % 4 * 190, y: 80 + (n >> 2) * 170, width: 120, height: 50, target: true, visible: 100, parent: 1, label: String(n), name: "", hasText: false, font: 0, fits: -1, ink: null, paper: null }));
    for (const [n, b] of boxes.entries()) for (let y = 0; y < 50; y++) for (let x = 0; x < 120; x++) {
      const edge = kind === 2 && n === odd && (x < 5 || y < 5 || x > 114 || y > 44);
      for (let c = 0; c < 3; c++) rgb[((b.y + y) * W + b.x + x) * 3 + c] = edge ? 255 : (n === odd ? other : color)[c];
    }
    if (look({ width: W, height: H, inset: { x: 0, y: 0 }, boxes }, { width: W, height: H, rgb }).order[0].label === String(odd)) first++;
  }
  const lin = v => v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
  const light = c => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  let right = 0;
  for (let t = 0; t < 400; t++) {
    const W = 120, H = 40, rgb = Buffer.alloc(W * H * 3), ink = [0, 0, 0].map(() => int(0, 255)), back = [0, 0, 0].map(() => int(0, 255));
    for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++, i++) {
      const stroke = y > 10 && y < 30 && x > 10 && x < 110 && x % 9 < 3, soft = y > 10 && y < 30 && x > 10 && x < 110 && (x % 9 === 3 || x % 9 === 8);
      rgb[i] = stroke ? ink[c] : soft ? (ink[c] + back[c]) / 2 : back[c];
    }
    const a = light(ink), b = light(back), truth = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    const seen = textContrast({ width: W, height: H, rgb }, { x0: 0, y0: 0, x1: W, y1: H }, ink[0] << 16 | ink[1] << 8 | ink[2]);
    if ((seen.worst < 4.5) === (truth < 4.5)) right++;
  }
  return { oddButtonRankedFirstPct: pct(first, trials), chancePct: 12.5, textContrastVerdictPct: pct(right, 400) };
}

// ---- sounds ----
async function sounds() {
  const { maskedBy, seam, phoneLoss } = await load(repo, "ear.js");
  const rate = 44100, make = (s, f) => ({ rate, channels: [Float64Array.from({ length: rate * s | 0 }, (_, i) => f(i / rate, i))] });
  let right = 0, total = 0, loops = 0, phone = 0;
  const errors = [];
  for (let t = 0; t < 40; t++) {
    // White noise has a known power per octave, so the true margin needs no analysis.
    const sigma = 0.05, hz = [500, 1000, 2000, 4000][t % 4], share = hz * (Math.SQRT2 - Math.SQRT1_2) / (rate / 2);
    const noise = make(3, () => sigma * Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd()));
    for (const want of [-6, 5, 16]) {
      const size = Math.sqrt(2 * sigma ** 2 * share * 10 ** (want / 10));
      const { overDb, verdict } = maskedBy(make(.3, x => size * Math.sin(2 * Math.PI * hz * x)), noise);
      errors.push(Math.abs(overDb - want));
      total++;
      if (verdict === (want < 0 ? "buried" : want < 10 ? "competes" : "stands out")) right++;
    }
    const whole = int(100, 900), bass = int(50, 120), cut = 1 / whole / 4;
    if (!seam(make(1, x => .5 * Math.sin(2 * Math.PI * whole * x))).click && seam(make(1 + cut, x => .5 * Math.sin(2 * Math.PI * whole * x))).click) loops++;
    if (phoneLoss(make(.5, x => .5 * Math.sin(2 * Math.PI * bass * x))) >= 6 && phoneLoss(make(.5, x => .5 * Math.sin(2 * Math.PI * 1500 * x))) < 1) phone++;
  }
  return { cueUnderNoisePct: pct(right, total), cueLargestErrorDb: Math.max(...errors), loopSeamPct: pct(loops, 40), phoneSpeakerPct: pct(phone, 40) };
}

const out = { note: "Synthetic screens and sounds with a planted problem. This measures the instruments, not real games.", pixels: await pixels(), sounds: await sounds() };
if (process.env.LUAU_BIN) {
  const kinds = [...Object.keys(PROBLEMS), null], scenes = Array.from({ length: 160 }, (_, i) => ({ problem: kinds[i % 8], scene: screen(kinds[i % 8]) }));
  out.screens = { perProblem: 20, now: await screens(repo, scenes), ...(old ? { before: await screens(old, scenes) } : {}) };
} else out.screens = "Skipped. Set LUAU_BIN to a Luau binary.";
console.log(JSON.stringify(out, null, 2));
