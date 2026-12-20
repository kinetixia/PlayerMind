// Real MCP handlers, synthetic captures and an isolated project. No model or Studio.
import { strict as assert } from "node:assert";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Engine } from "../dist/engine.js";
import { handle } from "../dist/mcp/server.js";
import { preview } from "../dist/senses/png.js";
import { ENGINE_VERSION } from "../dist/version.js";

const root = await mkdtemp(join(tmpdir(), "pm-senses-"));
const engine = new Engine(root);
process.env.PLAYERMIND_TOOLS = "all";
async function request(args) {
  const res = await handle({ jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "playermind_senses", arguments: args } }, root);
  assert.ok(!res.result.isError, res.result.content[0].text);
  return res.result.content;
}
const estimate = text => Math.round(text.length / 4);
const save = (name, data) => writeFile(engine.ws.p("imports", name), data);
const sample = async (args, check) => {
  const first = await request(args);
  check(first);
  const ms = [];
  for (let n = 0; n < 7; n++) {
    const start = performance.now();
    const result = await request(args);
    ms.push(Number((performance.now() - start).toFixed(2)));
    assert.deepEqual(result, first);
  }
  return { ms, medianMs: [...ms].sort((a,b) => a - b)[3], textTokens: estimate(first[0].text),
    previewBytes: first.slice(1).map(img => Buffer.byteLength(img.data, "base64")) };
};

try {
  await engine.ws.init();
  const ui = Array.from({ length: 96 }, (_, i) =>
    [1, 1, (i % 12) * 150, Math.floor(i / 12) * 125, 140, 50, 100, 0, i < 10 ? 0 : 1, 18, 600]);
  const sounds = Array.from({ length: 16 }, (_, i) => [0, 5, 1, i < 2 ? 0 : 100, 50, 0]);
  const snapshot = { v: 1, width: 1920, height: 1080, ui, sounds, samples: 5, partial: false, skipped: 0 };
  const raw = JSON.stringify(snapshot);
  await save("hud.json", raw);
  const rgb = Buffer.alloc(1920 * 1080 * 3);
  for (let i = 0; i < rgb.length; i++) rgb[i] = ((i / 5760) | 0) % 256;
  await save("a.png", preview({ width: 1920, height: 1080, rgb }, 1920));
  for (let y = 400; y < 480; y++) rgb.fill(250, (1920 * y + 100) * 3, (1920 * y + 300) * 3);
  await save("b.png", preview({ width: 1920, height: 1080, rgb }, 1920));
  const rate = 48000, wave = Buffer.alloc(44 + rate * 4 * 10);
  wave.write("RIFF"); wave.writeUInt32LE(wave.length - 8, 4); wave.write("WAVEfmt ", 8);
  wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(2, 22);
  wave.writeUInt32LE(rate, 24); wave.writeUInt32LE(rate * 4, 28); wave.writeUInt16LE(4, 32);
  wave.writeUInt16LE(16, 34); wave.write("data", 36); wave.writeUInt32LE(wave.length - 44, 40);
  for (let i = rate / 4; i < rate * 10; i++) {
    const level = Math.round(16000 * Math.sin(2 * Math.PI * i * 440 / rate));
    wave.writeInt16LE(level, 44 + i * 4); wave.writeInt16LE(level, 46 + i * 4);
  }
  await save("effect.wav", wave);
  const result = {
    version: ENGINE_VERSION, node: process.version, platform: process.platform + "-" + process.arch,
    note: "Local MCP handlers. Seven warm measurements after one untimed call. Synthetic data. Text length / 4, excluding image tokens and client overhead.",
    fixture: "96 controls (10 overflows), 16 sounds (2 muted). Two 1920×1080 synthetic PNGs, a 200×80 change. 10 seconds stereo PCM16 48 kHz, 250 ms lead-in.",
    rawJsonTextTokens: estimate(raw), probeReplyTextTokens: estimate((await request({ probe: true }))[0].text), modes: {},
  };
  for (const mode of ["opus", "sonnet"]) {
    const fileArgs = { file: "hud.json", mode };
    const inlineArgs = { snapshot, mode };
    const hud = await sample(fileArgs, ([c]) => assert.match(c.text, /overflow 10 · muted 2/));
    assert.deepEqual(await request(fileArgs), await request(inlineArgs));
    const frames = await sample({ file: "a.png", compare: "b.png", mode }, ([c]) => assert.match(c.text, /16000 changed pixels/));
    const image = await sample({ file: "b.png", mode, include_image: true }, c => assert.equal(c[1].type, "image"));
    const audio = await sample({ file: "effect.wav", mode }, ([c]) => assert.match(c.text, /240 ms/));
    result.modes[mode] = { jsonFileArgs: estimate(JSON.stringify(fileArgs)), inlineArgs: estimate(JSON.stringify(inlineArgs)), hud, frames, image, audio };
  }
  console.log(JSON.stringify(result, null, 2));
} finally {
  await rm(root, { force: true, recursive: true });
}
