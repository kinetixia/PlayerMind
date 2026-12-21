import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Engine } from "../src/engine.js";
import { opGate } from "../src/gate.js";
import { opAutopilot } from "../src/autopilot/index.js";
import { opSenses } from "../src/senses/index.js";
import { inspectClient } from "../src/senses/client.js";
import { CLIENT_PROBE } from "../src/senses/probe.js";
import { decodeJpeg } from "../src/senses/jpeg.js";
import { preview, type Frame } from "../src/senses/png.js";
import { difference, look, textContrast } from "../src/senses/sight.js";
import { loudness, maskedBy, phoneLoss, seam, type Sound } from "../src/senses/ear.js";
import { unreachableIn } from "../src/senses/unreachable.js";
import { opStudio } from "../src/studio/ops.js";
import { resetSessions } from "../src/studio/project.js";
import { setLauncher } from "../src/studio/client.js";
import { fixture, REPO } from "./helpers.js";

type Ctx = import("node:test").TestContext;
delete process.env.PLAYERMIND_STUDIO;
afterEach(() => { setLauncher(undefined); resetSessions(); });

const JPEG = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDxSm06m1+geEf/ADHf9w//AHIfaeN3/Mu/7i/+4wooor+iD+Xj/9k=", "base64");
const PROGRESSIVE = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wgARCAAQABgDASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAEF/8QAFQEBAQAAAAAAAAAAAAAAAAAABAX/2gAMAwEAAhADEAAAAcuWKQFeL//EABQQAQAAAAAAAAAAAAAAAAAAACD/2gAIAQEAAQUCX//EABgRAAIDAAAAAAAAAAAAAAAAAAUQQoHB/9oACAEDAQE/ATELxf/EABcRAAMBAAAAAAAAAAAAAAAAAAUQQoH/2gAIAQIBAT8BF1i//8QAFBABAAAAAAAAAAAAAAAAAAAAIP/aAAgBAQAGPwJf/8QAFBABAAAAAAAAAAAAAAAAAAAAIP/aAAgBAQABPyFf/9oADAMBAAIAAwAAABBf7//EABQRAQAAAAAAAAAAAAAAAAAAABD/2gAIAQMBAT8QI//EABYRAAMAAAAAAAAAAAAAAAAAABCB8P/aAAgBAgEBPxCzH//EABQQAQAAAAAAAAAAAAAAAAAAACD/2gAIAQEAAT8QX//Z", "base64");
const saved = JSON.parse(await fs.readFile(join(REPO, "test/senses-scene.json"), "utf8")) as { scene: object; snapshot: Record<string, unknown> & { ui: number[][]; names: string[]; blockers: unknown[][] } };
const copy = () => structuredClone(saved.snapshot);

test("the probe in the Luau VM returns the saved snapshot", { skip: process.env.LUAU_BIN ? false : "needs LUAU_BIN" }, async () => {
  const { runProbe } = await import(pathToFileURL(join(REPO, "test/scene.mjs")).href) as { runProbe: (...a: unknown[]) => unknown };
  assert.deepEqual(runProbe(process.env.LUAU_BIN, join(REPO, "test/gui-mock.luau"), CLIENT_PROBE, saved.scene), saved.snapshot);
});

test("a snapshot names controls that can't be pressed, without text or player names", () => {
  const c = inspectClient(saved.snapshot);
  const at = (code: string) => c.findings.filter(f => f.code === code).map(f => f.name);
  assert.deepEqual(at("blocked"), ["HUD.ShopButton"]);
  assert.match(c.findings.find(f => f.code === "blocked")!.detail, /presses go to invisible Fade\.Cover \(100%/);
  assert.deepEqual(at("jump-button"), ["HUD.Sprint"]);
  assert.deepEqual(at("topbar"), ["HUD.Codes"]);
  assert.equal(c.counts["small-text"], 1);
  assert.match(c.findings.find(f => f.code === "out-of-range")!.detail, /Tower\.Bell · listener 299 studs away, silent past 80/);
  assert.ok(!c.boxes.some(b => /Touch|Jump/.test(b.name)), "Roblox's own controls are not reviewed");
  const text = JSON.stringify(saved.snapshot);
  assert.match(text, /\(player\)/);
  assert.doesNotMatch(text, /SECRET|Annie|12345678/);
});

test("an open window over the HUD is not a blocked button, an empty overlay is", () => {
  const s = copy();
  // The cover is large and one of its own buttons still works.
  s.blockers = [[1, "Menu.Backdrop", 0, 0, 844, 332, 0]];
  assert.equal(inspectClient(s).counts["blocked"], undefined);
  assert.equal(inspectClient(s).counts["behind-window"], 1);
  for (const row of s.ui) if (row[0] && row[11] === 0) row[11] = 100;
  assert.equal(inspectClient(s).counts["blocked"], 5, "nothing on the cover can be pressed");
});

test("version 2 fields are checked and version 1 files still work", () => {
  const bad = (change: (s: ReturnType<typeof copy>) => void) => { const s = copy(); change(s); assert.throws(() => inspectClient(s), /Invalid client/); };
  bad(s => { s.names[0] = "a\nb"; });
  bad(s => { s.names.pop(); });
  bad(s => { s.blockers = [[99, "x", 0, 0, 1, 1, 0]]; });
  bad(s => { s.ui[0]![11] = 50; });
  bad(s => { s.jump = [1, 2]; });
  bad(s => { s.v = 1; });
  bad(s => { s.extra = 1; });
  const v1 = { v: 1, width: 800, height: 400, ui: [[1, 1, 10, 10, 100, 50, 100, 0, 1, 18, 900]], sounds: [], samples: 0, partial: false, skipped: 0 };
  assert.equal(inspectClient(v1).boxes[0]!.label, "Button #1 at 10,10");
});

test("two buttons that differ only by a color some players can't see are reported once", () => {
  const row = (x: number, paper: number, text = -1) => [1, 1, x, 100, 60, 60, 100, 0, text, text < 0 ? 0 : 18, 0, 0, -1, paper];
  const snap = (ui: number[][]) => inspectClient({ v: 2, width: 800, height: 400, ui, names: ui.map((_, i) => "A" + i), sounds: [], soundNames: [], blockers: [], samples: 0, partial: false, skipped: 0 });
  assert.equal(snap([row(10, 0xc8503c), row(90, 0x7d7d32)]).counts["color-only"], 1);
  assert.equal(snap([row(10, 0x2050ff), row(90, 0xffd020)]).counts["color-only"], undefined, "blue and yellow differ for everyone");
  assert.equal(snap([row(10, 0xc8503c, 1), row(90, 0x7d7d32, 1)]).counts["color-only"], undefined, "text tells them apart");
  assert.ok(difference([0.2, 0.2, 0.2], [0.2, 0.2, 0.2]) === 0);
});

test("JPEG decodes baseline files and refuses progressive or damaged ones", () => {
  const f = decodeJpeg(JPEG), pixel = (x: number, y: number) => [...f.rgb.subarray((y * f.width + x) * 3, (y * f.width + x) * 3 + 3)];
  assert.deepEqual([f.width, f.height], [24, 16]);
  for (const [got, want] of [[pixel(2, 8), [200, 40, 40]], [pixel(20, 8), [30, 90, 220]]] as const) assert.ok(got.every((v, i) => Math.abs(v - want[i]!) <= 6), String(got));
  assert.throws(() => decodeJpeg(PROGRESSIVE), /baseline/);
  for (const n of [0, 3, 40, 300, JPEG.length - 40]) assert.throws(() => decodeJpeg(JPEG.subarray(0, n)), /Invalid JPEG/);
});

/** A 844×390 frame with stripes instead of letters, drawn like the saved snapshot. */
function frame(ink: number[], back: number[], box = [300, 188, 80, 20]): Frame {
  const rgb = Buffer.alloc(844 * 390 * 3);
  for (let i = 0; i < rgb.length; i++) rgb[i] = back[i % 3]!;
  for (let y = box[1]! + 4; y < box[1]! + 16; y++) for (let x = box[0]! + 4; x < box[0]! + box[2]! - 4; x++) if (x % 8 < 3) for (let c = 0; c < 3; c++) rgb[(y * 844 + x) * 3 + c] = ink[c]!;
  return { width: 844, height: 390, rgb };
}

test("contrast over the game world comes from the pixels around the letters", () => {
  const client = inspectClient(saved.snapshot);
  const flags = (f: Frame) => look(client, f).findings.filter(x => x.detail.includes("HUD.Hint")).map(x => x.code);
  assert.deepEqual(flags(frame([255, 255, 255], [240, 240, 240])), ["pixel-contrast"]);
  assert.deepEqual(flags(frame([255, 255, 255], [20, 40, 60])), []);
  const seen = textContrast(frame([255, 255, 255], [0, 0, 0]), { x0: 300, y0: 188, x1: 380, y1: 208 }, 0xffffff)!;
  assert.equal(seen.worst.toFixed(1), "21.0");
  assert.equal(textContrast(frame([9, 9, 9], [0, 90, 0]), { x0: 300, y0: 188, x1: 380, y1: 208 }, 0xff00ff), null);
  assert.throws(() => look(client, { width: 400, height: 400, rgb: Buffer.alloc(480000) }), /same window/);
});

const rate = 48000;
const tone = (seconds: number, hz: number, size: number): Sound => ({ rate, channels: [Float64Array.from({ length: Math.round(rate * seconds) }, (_, i) => size * Math.sin(2 * Math.PI * hz * i / rate))] });

test("loudness matches the BS.1770 reference tone and ignores silence", () => {
  assert.equal(loudness(tone(4, 997, 1)).integrated, -3);
  assert.equal(loudness({ rate, channels: [tone(4, 997, 0.1).channels[0]!, tone(4, 997, 0.1).channels[0]!] }).integrated, -20);
  const padded = new Float64Array(rate * 8);
  padded.set(tone(2, 997, 1).channels[0]!, rate * 3);
  assert.ok(Math.abs(loudness({ rate, channels: [padded] }).integrated! + 3) <= 0.7, "silence lowers it only through blocks that overlap the edges");
  assert.deepEqual(loudness(tone(1, 997, 0)), { integrated: null, loudest: null });
});

test("bass is lost on a phone, a cue is judged against music and a loop by its seam", () => {
  assert.ok(phoneLoss(tone(.5, 80, .5))! > 20);
  assert.equal(phoneLoss(tone(.5, 2000, .5)), 0);
  const bed = tone(2, 1000, .2);
  assert.equal(maskedBy(tone(.3, 1000, .02), bed).verdict, "buried");
  assert.equal(maskedBy(tone(.3, 1000, .4), bed).verdict, "competes");
  assert.equal(maskedBy(tone(.3, 4000, .2), bed).verdict, "stands out", "another pitch is heard through the music");
  assert.equal(maskedBy(tone(.3, 1000, .02), bed, 10, .1).verdict, "stands out");
  assert.equal(maskedBy(tone(.3, 1000, 0), bed).overDb, null);
  assert.equal(seam(tone(1, 200, .5)).click, false);
  assert.equal(seam(tone(1.00125, 200, .5)).click, true);
});

function wav(s: Sound) {
  const n = s.channels[0]!.length, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF"); b.writeUInt32LE(b.length - 8, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(s.rate, 24); b.writeUInt32LE(s.rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(s.channels[0]![i]! * 32767), 44 + i * 2);
  return b;
}
async function project(t: Ctx) {
  const root = await fixture("simulator");
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const e = new Engine(root);
  await e.ws.init();
  await e.analyze();
  return { root, e };
}

test("files work together: image with client JSON, cue with music, loop", async t => {
  const { root, e } = await project(t);
  await fs.writeFile(e.ws.p("imports", "hud.json"), JSON.stringify(saved.snapshot));
  await fs.writeFile(e.ws.p("imports", "a.png"), preview(frame([255, 255, 255], [240, 240, 240]), 844));
  await fs.writeFile(e.ws.p("imports", "b.jpeg"), JPEG);
  await fs.writeFile(e.ws.p("imports", "cue.wav"), wav(tone(.3, 1000, .02)));
  await fs.writeFile(e.ws.p("imports", "music.wav"), wav(tone(1.00025, 1000, .3)));
  const r = await opSenses(root, { file: "a.png", client: "hud.json", expect: "ShopButton", report: true });
  assert.match(r.text, /pixel-contrast · Label #5 HUD\.Hint/);
  assert.match(r.text, /"ShopButton" (stands out most|is number \d of \d)/);
  assert.match(r.text, /In code · HUD\.ShopButton · src\/client\/HUD\.client\.luau:24/);
  const html = await fs.readFile(join(root, (r.data as { report: string }).report), "utf8");
  assert.match(html, /Stands out most/);
  assert.match(html, /#ff6b6b/);
  assert.match((await opSenses(root, { file: "b.jpeg", include_image: true })).text, /24×16/);
  const cue = await opSenses(root, { file: "cue.wav", against: "music.wav" });
  assert.match(cue.text, /is buried · best band 1000 Hz/);
  assert.match((await opSenses(root, { file: "music.wav", loop: true })).text, /Loop seam · clicks/);
  for (const bad of [{ file: "cue.wav", client: "hud.json" }, { file: "a.png", client: "hud.json", region: "1,1,5,5" }, { file: "a.png", loop: true }, { file: "a.png", expect: "x" },
    { look: true, file: "a.png" }, { file: "cue.wav", volume: 2 }, { file: "cue.wav", against: "music.wav", volume: 11 }, { file: "cue.wav", against: "../x.wav" }, { look: true, probe: true }]) await assert.rejects(opSenses(root, bad), JSON.stringify(bad));
});

async function studio(t: Ctx, extra: Record<string, unknown>, playing = true) {
  const dir = await fs.mkdtemp(join(os.tmpdir(), "pm-look-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const shot = join(dir, "shot.png"), file = join(dir, "world.json");
  await fs.writeFile(shot, preview(frame([255, 255, 255], [240, 240, 240]), 844));
  await fs.writeFile(file, JSON.stringify({ studios: [{ id: "a", name: "Sim", playing, scripts: [], screen: saved.snapshot }], shot, ...extra }));
  setLauncher({ command: process.execPath, args: [join(REPO, "scripts/fake-studio.mjs"), file, ""], settle: 5 });
}

test("look reads the running game in one call and still works without an image", async t => {
  const { root } = await project(t);
  await studio(t, {});
  const r = await opSenses(root, { look: true, expect: "Nothing" });
  assert.match(r.text, /blocked · Button #1 HUD\.ShopButton/);
  assert.match(r.text, /pixel-contrast · Label #5 HUD\.Hint/);
  assert.match(r.text, /"Nothing" is not among/);
  assert.equal(r.images, undefined, "the picture stays local unless it is asked for");
  assert.equal((await opSenses(root, { look: true, include_image: true })).images!.length, 1);
  await studio(t, { shot: null });
  const blind = await opSenses(root, { look: true });
  assert.match(blind.text, /No usable image\. Studio returned no image/);
  assert.match(blind.text, /blocked · Button #1/);
  await studio(t, {}, false);
  await assert.rejects(opSenses(root, { look: true }), /not playing/);
});

test("a control that can't be pressed in a live run becomes a finding, holds the gate and leads the next step", async t => {
  const { root, e } = await project(t);
  // The place has to run the analysed code, otherwise the run is no evidence.
  const scripts = await Promise.all((await e.loadIndex())!.files.filter(f => f.instancePath && f.kind === "luau").map(async f => ({ names: f.instancePath!.split("."),
    className: f.scriptType === "module" ? "ModuleScript" : f.scriptType === "client" ? "LocalScript" : "Script", source: await fs.readFile(join(root, f.path), "utf8") })));
  await studio(t, { studios: [{ id: "a", name: "Sim", playing: true, scripts, screen: saved.snapshot }] });
  const { run } = await e.experiment({ journeyId: "J-first-reward", profileId: "first-time", level: "C" });
  assert.match((await opStudio(root, { action: "observe", runId: run.id })).text, /Can't be pressed: HUD\.ShopButton/);
  await e.finishRun(run.id, "pass");
  const found = (await e.frictionFindings()).findings.filter(f => f.rule === "live/unreachable-control");
  assert.deepEqual(found.map(f => f.title.split(" ")[0]).sort(), ["HUD.Codes", "HUD.ShopButton", "HUD.Sprint"]);
  assert.equal(found.find(f => f.title.startsWith("HUD.ShopButton"))!.provenance.sources[0]!.file, "src/client/HUD.client.luau");
  const gate = (await opGate(root)).data as { decision: string; blockers: { title: string }[] };
  assert.equal(gate.decision, "HOLD");
  assert.ok(gate.blockers.some(b => b.title.includes("HUD.ShopButton")));
  const next = (await opAutopilot(root, {})).data as { decision: { action: string; tool: string; reason: string } };
  assert.equal(next.decision.tool, "senses");
  assert.match(next.decision.reason, /can't be pressed/);
  assert.deepEqual(unreachableIn({ unreachable: [{ name: 1, code: "blocked", detail: "x" }, { name: "a", code: "other", detail: "x" }, null] }), []);
});
