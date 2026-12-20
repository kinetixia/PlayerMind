import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { deflateSync } from "node:zlib";
import { Engine } from "../src/engine.js";
import { handle } from "../src/mcp/server.js";
import { verificationOf } from "../src/report/verdict.js";
import { opSenses } from "../src/senses/index.js";
import { inspectClient } from "../src/senses/client.js";
import { CLIENT_PROBE } from "../src/senses/probe.js";
import { audio } from "../src/senses/wav.js";
import { changes, crop, decodePng, preview } from "../src/senses/png.js";
import { fixture, REPO } from "./helpers.js";

async function setup(t: import("node:test").TestContext) {
  const root = await fixture("simulator");
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const engine = new Engine(root);
  await engine.ws.init();
  return engine;
}

const call = async (e: Engine, args: object) => (await handle({
  jsonrpc: "2.0", method: "tools/call", id: 2, params: { name: "playermind_senses", arguments: args },
}, e.ws.root) as { result: { content: { type: string; data?: string; text?: string }[]; isError?: boolean } }).result;

const clean = { v: 1, width: 390, height: 844, ui: [] as number[][], partial: false, skipped: 0, sounds: [] as number[][], samples: 0 };
const panel = { ...clean, ui: [
  [1, 2, 20, 40, 100, 40, 100, 0, 0, 12, 210],
  [1, 2, 80, 40, 100, 40, 100, 0, 1, 20, 500],
  [1, 3, 80, 40, 100, 44, 100, 0, 1, 20, 500],
  [2, 2, 400, 40, 100, 48, 0, 0, -1, 0, 0],
  [0, 3, 280, 40, 140, 50, 79, 0, 1, 0, 0],
  [0, 3, 80, 40, 200, 80, 12, 1, 1, 0, 0],
] };

test("client separates TextFits, contrast, viewport, touch size, scrolling and sibling overlaps", () => {
  const c = inspectClient(panel);
  assert.deepEqual(c.counts, { overflow: 1, contrast: 1, "small-text": 1, "small-target": 2, overlap: 1, outside: 1, clipped: 1 });
  assert.match(c.findings.find(f => f.code === "overlap")!.detail, /40%/);
  assert.equal(c.findings[0]!.priority, 1);
  assert.equal(inspectClient({ ...clean, ui: {}, sounds: {} }).total, 0);
});

test("sound readings keep loading, zero gain, silent samples and AudioPlayer separate", () => {
  const c = inspectClient({ ...clean, sounds: [
    [0, 5, 1, 0, 60, 1], [0, 5, 1, 100, 0, 1], [1, 5, 1, 100, -1, 0],
    [0, 5, 0, 10, 0, 1], [0, 0, 0, 0, 0, 0], [0, 3, 1, 10, 0, 1],
  ], samples: 5, skipped: 1 });
  assert.deepEqual(c.audio, { sources: 6, routed: 1, unready: 2, playing: 5, loops: 4, reportingSignal: 1, maxLoudness: 60 });
  assert.deepEqual(c.counts, { muted: 1, "zero-reading": 1, loading: 1, layering: 1, incomplete: 1 });
  assert.equal(c.partial, true);
});

test("client rejects unexpected data, impossible measurements and oversized arrays", () => {
  for (const extra of [{ width: -1 }, { player: "someone" }, { v: 4 }, { samples: 5 }, { partial: 0 },
    { ui: [[0, 1]] }, { ui: Array(193).fill(panel.ui[0]) }, { sounds: [[0, 1, 1, 1, -1, 0]], samples: 5 },
    { sounds: [[1, 4, 1, 1, 10, 0]], samples: 5 }, { ui: [[0, 1, 1, 1, 1, 1, 101, 0, -1, 0, 0]] }]) {
    assert.throws(() => inspectClient({ ...clean, ...extra }), /Invalid client/);
  }
  const crowded = inspectClient({ ...clean, ui: Array(192).fill(panel.ui[0]) });
  assert.equal(crowded.counts.overlap, 18336);
  assert.ok(crowded.findings.length < 150);
});

test("Opus and Sonnet budgets change detail only. Different sizes and incomplete scans stay explicit", async t => {
  const e = await setup(t);
  const opts = { snapshot: panel, after: { ...clean, width: 1024, partial: true } };
  const full = await opSenses(e.ws.root, { ...opts, mode: "opus" });
  const short = await opSenses(e.ws.root, { ...opts, mode: "sonnet" });
  assert.match(full.text, /Different viewports/);
  assert.match(short.text, /PARTIAL/);
  assert.match(short.text, /further flags/);
  assert.ok(short.text.length < full.text.length);
  assert.deepEqual({ ...full.data as object, mode: "sonnet" }, short.data);
  assert.match(full.text, /overlap -1/);
  assert.doesNotMatch(short.text, /PASS|resolved/);
});

test("live plan requests both channels and only uses Client code from an explicit probe call", async t => {
  const e = await setup(t);
  const { plan } = await e.experiment({ journeyId: "J-first-reward", profileId: "first-time", level: "C" });
  const checks = plan!.steps.filter(x => x.suggestedTools.includes("playermind_senses"));
  assert.equal(checks.length, 2);
  assert.ok(checks.every(x => x.suggestedTools.includes("screen_capture") && x.observe.includes("Client") && !x.probe));
  assert.equal((await call(e, { probe: true })).content[0]!.text, CLIENT_PROBE);
  assert.match(CLIENT_PROBE, /LocalPlayer/);
  assert.doesNotMatch(CLIENT_PROBE, /UserId|\.Name\b|SoundId|:Destroy|:Connect|:Play\(|:Stop\(|GetDescendants|:Set/);
});

test("local imports cannot mark a Studio run passed or label inferred-only memory as observed", async t => {
  const e = await setup(t);
  const { run } = await e.experiment({ journeyId: "J-first-reward", profileId: "first-time", level: "C" });
  for (const source of ["playermind_senses", "mcp__plugin_playermind_playermind__playermind_senses"]) {
    await e.recordObservation(run.id, { source, summary: "No issues from local JSON", status: "observed" });
  }
  const done = await e.finishRun(run.id, "pass");
  assert.equal(done.outcome, "inconclusive");
  assert.equal(verificationOf(done).status, "NOT_VERIFIED");
  const memory = JSON.parse(await fs.readFile(e.ws.p("memory.json"), "utf8"));
  assert.equal(memory[0].status, "inferred");
});

function chunk(tag: string, data: Buffer) {
  const bytes = Buffer.concat([Buffer.alloc(4), Buffer.from(tag), data, Buffer.alloc(4)]);
  bytes.writeUInt32BE(data.length);
  let crc = ~0;
  for (const x of bytes.subarray(4, -4)) {
    crc ^= x;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  bytes.writeUInt32BE(~crc >>> 0, bytes.length - 4);
  return bytes;
}
function png(raw: number[], width = 2, height = 1, color = 6) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = color;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header),
    chunk("tEXt", Buffer.from("comment\0private-example")), chunk("IDAT", deflateSync(Buffer.from(raw))), chunk("IEND", Buffer.alloc(0))]);
}
const screenshot = png([0, 255, 0, 0, 255, 10, 150, 200, 0]);

test("PNG supports all five scanline filters including neighbors and RGBA transparency", () => {
  const gray = decodePng(png([0, 10, 20, 1, 25, 5, 2, 5, 5, 3, 10, 10, 4, 2, 3], 2, 5, 0));
  assert.deepEqual([...gray.rgb].filter((_, i) => i % 3 === 0), [10, 20, 25, 30, 30, 35, 25, 40, 27, 43]);
  const frame = decodePng(screenshot);
  assert.deepEqual([...frame.rgb], [255, 0, 0, 0, 0, 0]);
  assert.deepEqual(decodePng(preview(frame, 1280)), frame);
  assert.deepEqual([...decodePng(png([0, 100, 128], 1, 1, 4)).rgb], [50, 50, 50]);
});

test("PNG rejects corrupted CRC, unsupported formats, oversized dimensions, invalid filters and inflated payloads", () => {
  const bad = Buffer.from(screenshot); bad[30] = 0;
  for (const b of [bad, png([0], 9000), png([0], 5000, 5000), png([0], 2, 2, 3), png([5, 0, 0, 0], 1, 1, 2),
    png(Array(4000).fill(0), 1, 1), png([0]), screenshot.subarray(0, -1), Buffer.alloc(0)]) {
    assert.throws(() => decodePng(b), /PNG/);
  }
});

test("pixel diff uses a per-channel threshold, bounding box, and matched dimensions", () => {
  const a = { width: 3, height: 2, rgb: Buffer.alloc(18) };
  const b = { ...a, rgb: Buffer.alloc(18) };
  b.rgb[0] = 15; b.rgb[5] = 16; b.rgb[16] = 255;
  assert.deepEqual(changes(a, b), { comparable: true, changed: 2, fraction: 1 / 3, bounds: { x: 1, y: 0, width: 2, height: 2 } });
  assert.deepEqual(changes(a, a), { comparable: true, changed: 0, fraction: 0, bounds: null });
  assert.deepEqual(changes(a, crop(a, "1,0,2,2")), { comparable: false });
  for (const r of ["1,1,3,1", "-1,1,1,1", "1,0,2,0", "junk"]) assert.throws(() => crop(b, r));
});

test("MCP pixels require opt-in. Region previews omit metadata, hidden pixels and surrounding content", async t => {
  const e = await setup(t);
  await fs.writeFile(e.ws.p("imports", "a.png"), screenshot);
  await fs.writeFile(e.ws.p("imports", "b.png"), png([0, 255, 0, 0, 255, 0, 255, 0, 255]));
  const args = { file: "a.png", compare: "b.png", region: "1,0,1,1" };
  const plain = await call(e, args);
  assert.equal(plain.content.length, 1);
  assert.match(plain.content[0]!.text!, /1 changed pixel /);
  const result = await call(e, { ...args, include_image: true });
  assert.deepEqual(result.content.map(x => x.type), ["text", "image", "image"]);
  const bytes = result.content.slice(1).map(x => Buffer.from(x.data!, "base64"));
  assert.ok(bytes.every(b => !b.includes("private-example")));
  assert.deepEqual(bytes.map(b => [...decodePng(b).rgb]), [[0, 0, 0], [0, 255, 0]]);
  assert.equal((await call(e, { ...args, region: "1,0,2,1", include_image: true })).isError, true);
});

test("MCP caps preview dimensions according to budget", async t => {
  const e = await setup(t);
  await fs.writeFile(e.ws.p("imports", "a.png"), preview({ width: 1440, height: 20, rgb: Buffer.alloc(1440 * 20 * 3) }, 1440));
  for (const [mode, width] of [["opus", 1280], ["sonnet", 768]]) {
    const reply = await call(e, { file: "a.png", include_image: true, mode });
    assert.equal(decodePng(Buffer.from(reply.content[1]!.data!, "base64")).width, width);
  }
});
function wav(bits: number, channels = 1, start = 1600, frames = 8000, full = false) {
  const size = bits / 8, block = size * channels, peak = 2 ** (bits - 1);
  const bytes = Buffer.alloc(44 + frames * block);
  bytes.write("RIFF"); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(channels, 22);
  bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(8000 * block, 28); bytes.writeUInt16LE(block, 32);
  bytes.writeUInt16LE(bits, 34); bytes.write("data", 36); bytes.writeUInt32LE(frames * block, 40);
  if (bits === 8) bytes.fill(128, 44);
  for (let i = start; i < frames; i++) {
    const sample = full ? -peak : (i % 2 ? 1 : -1) * peak / 2;
    if (bits === 8) bytes[44 + i * block] = sample + 128;
    else bytes.writeIntLE(sample, 44 + i * block, size);
  }
  return bytes;
}

test("all PCM depths, active windows, quiet spans and normalized RMS", () => {
  for (const n of [8, 16, 24, 32]) {
    const v = audio(wav(n));
    assert.equal(v.firstActiveMs, 200);
    assert.equal(v.longestQuietMs, 200);
    assert.equal(v.quietFraction, 0.2);
    assert.equal(v.fullScale, 0);
    assert.equal(v.peakDbfs, -6.02);
    assert.equal(v.rmsDbfs, -6.99);
    assert.equal(v.envelope.length, 50);
    assert.equal(audio(wav(n, 2, 0, 8000, true)).fullScale, 8000);
    assert.deepEqual(audio(wav(n, 2, 0)).channelDbfs, [-6.02, null]);
  }
});

test("silence is represented without Infinity or a made-up cue time", () => {
  const v = audio(wav(16, 1, 10000));
  assert.equal(v.firstActiveMs, null);
  assert.equal(v.peakDbfs, null);
  assert.equal(v.rmsDbfs, null);
  assert.equal(v.longestQuietMs, 1000);
  assert.equal(v.quietFraction, 1);
});

test("WAV validates RIFF boundaries, channel count, encoding, block alignment and duration", () => {
  const b = wav(16);
  for (const offset of [0, 4, 8, 12, 16, 20, 22, 24, 28, 32, 34, 36, 40]) {
    const bad = Buffer.from(b); bad[offset] = 255;
    assert.throws(() => audio(bad), /PCM WAV/);
  }
  assert.throws(() => audio(wav(16, 1, 0, 480001)), /PCM WAV/);
  assert.throws(() => audio(b.subarray(0, -1)));
  const extra = Buffer.from([74, 85, 78, 75, 1, 0, 0, 0, 42, 0]);
  const padded = Buffer.concat([b.subarray(0, 36), extra, b.subarray(36)]);
  padded.writeUInt32LE(padded.length - 8, 4);
  assert.deepEqual(audio(padded), audio(b));
});

test("audio comparison measures earlier activity and balance without returning samples or a file name", async t => {
  const e = await setup(t);
  await fs.writeFile(e.ws.p("imports", "private.wav"), wav(16, 2));
  await fs.writeFile(e.ws.p("imports", "next.wav"), wav(16, 2, 0));
  const result = await call(e, { file: "private.wav", compare: "next.wav", report: true });
  assert.equal(result.content.length, 1);
  const text = result.content[0]!.text!;
  assert.match(text, /first active -200 ms/);
  assert.match(text, /stereo balance/);
  assert.doesNotMatch(text, /private\.wav|RIFF/);
  const html = await fs.readFile(join(e.ws.root, text.split("Report saved to ")[1]!), "utf8");
  assert.match(html, /Peak window RMS/);
  assert.doesNotMatch(html, /<script|https?:|private\.wav|base64/);
});

test("imports restrict filenames, links, input combinations and modes", async t => {
  const e = await setup(t);
  for (const file of ["../a.png", "CON.png", "NUL.a.png", "auth.json", "x.credentials.png", "dir/a.png", "c:\\x.wav", "x.mov"]) {
    await assert.rejects(opSenses(e.ws.root, { file }), /plain PNG/);
  }
  for (const args of [{}, { probe: true, snapshot: clean }, { after: clean }, { snapshot: clean, file: "a.png" }, { file: "a.png", compare: "a.wav" },
    { snapshot: clean, include_image: true }, { snapshot: clean, region: "1,2,3,4" }, { file: "a.png", include_image: "yes" },
    { probe: true, mode: "invalid" }, { snapshot: clean, mystery: 1 }]) assert.equal((await call(e, args)).isError, true);
  await fs.writeFile(e.ws.p("imports", "a.json"), '{"private-example":');
  const err = (await call(e, { file: "a.json" })).content[0]!.text!;
  assert.match(err, /Invalid client JSON/);
  assert.doesNotMatch(err, /private-example/);
  await fs.writeFile(e.ws.p("imports", "a.json"), Buffer.alloc(128001));
  await assert.rejects(opSenses(e.ws.root, { file: "a.json" }), /size limit/);
  if (process.platform !== "win32") {
    await fs.symlink(e.ws.p("config.json"), e.ws.p("imports", "linked.json"));
    await assert.rejects(opSenses(e.ws.root, { file: "linked.json" }), /symlink/);
  }
});

test("CLI compares probe captures, saves an offline diagram and never creates an experiment", async t => {
  const e = await setup(t);
  await fs.writeFile(e.ws.p("imports", "a.json"), JSON.stringify(panel));
  await fs.writeFile(e.ws.p("imports", "b.json"), JSON.stringify(clean));
  const cli = (...args: string[]) => spawnSync(process.execPath, [join(REPO, "dist/cli.js"), "senses", ...args, "--root", e.ws.root],
    { encoding: "utf8", env: { ...process.env, PLAYERMIND_OFFLINE: "1" } });
  const result = cli("a.json", "--compare", "b.json", "--mode", "sonnet", "--json", "--report");
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.mode, "sonnet");
  assert.equal(data.delta.counts.overflow, -1);
  const html = await fs.readFile(join(e.ws.root, data.report), "utf8");
  assert.match(html, /Client inspection/);
  assert.match(html, /<svg/);
  assert.doesNotMatch(html, /<script|https?:|a\.json|base64/);
  assert.deepEqual(await fs.readdir(e.ws.p("runs")), []);
  assert.equal(cli("probe").stdout.trim(), CLIENT_PROBE);
  assert.equal(cli("a.json", "--unknown").status, 2);
});
test("Studio catalog permits the live workflow and blocks unrelated calls at dispatch", async t => {
  const e = await setup(t);
  const old = process.env.PLAYERMIND_TOOLS;
  try {
    process.env.PLAYERMIND_TOOLS = "studio";
    const list = await handle({ jsonrpc: "2.0", method: "tools/list", id: 1 }, e.ws.root) as { result: { tools: { name: string }[] } };
    const names = list.result.tools.map(tool => tool.name);
    for (const n of ["init", "experiment", "memory", "senses", "record_observation", "finish_run", "gate", "doctor"]) {
      assert.ok(names.includes("playermind_" + n));
    }
    assert.equal((await call(e, { probe: true })).content[0]!.text, CLIENT_PROBE);
    const blocked = await handle({ jsonrpc: "2.0", method: "tools/call", id: 1, params: { name: "playermind_update_status" } }, e.ws.root) as { error: { code: number } };
    assert.equal(blocked.error.code, -32602);
  } finally {
    if (old === undefined) delete process.env.PLAYERMIND_TOOLS;
    else process.env.PLAYERMIND_TOOLS = old;
  }
});
test("client comparison reports the gain in playing and signal counts without equating loudness to dBFS", async t => {
  const e = await setup(t);
  const after = { ...clean, sounds: [[0, 3, 1, 45, 98, 0], [1, 2, 1, 50, -1, 0]], samples: 5 };
  const result = await opSenses(e.ws.root, { snapshot: clean, after });
  assert.match(result.text, /PlaybackLoudness 98 engine units/);
  assert.match(result.text, /playing \+2 · with signal \+1/);
  assert.doesNotMatch(result.text, /dBFS/);
});
