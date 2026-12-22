import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Engine } from "../src/engine.js";
import { opStudio, parseStats } from "../src/studio/ops.js";
import { resetSessions, withStudio } from "../src/studio/project.js";
import { findLauncher, setLauncher } from "../src/studio/client.js";
import { deviceOf, parseInstances, parseState, resultIn, revisionOf, splitName, stampOf } from "../src/studio/session.js";
import { readScripts, unseal } from "../src/studio/luau.js";
import { opExperiment } from "../src/ops.js";
import { compare } from "../src/compare/index.js";
import { opGate } from "../src/gate.js";
import { fixture, REPO, write } from "./helpers.js";

type Ctx = import("node:test").TestContext;
interface Script { names: string[]; className: string; context?: string; disabled?: boolean; source: string | null }
interface Place { id: string; name: string; placeId?: number; active?: boolean; playing?: boolean; scripts?: Script[]; [k: string]: unknown }

// The runner turns Studio off so that no other test can reach a real window.
delete process.env.PLAYERMIND_STUDIO;
afterEach(() => { setLauncher(undefined); resetSessions(); });

async function open(t: Ctx, studios: Place[], extra: Record<string, unknown> = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pm-world-"));
  t.after(async () => {
    const asked = (await calls()).some((c) => c.code?.startsWith("-- Read-only"));
    const real = !!(await fs.stat(log + ".vm").catch(() => null));
    await fs.rm(dir, { recursive: true, force: true });
    // Without this check a lost LUAU_BIN would quietly fall back to the JavaScript answers.
    if (process.env.LUAU_BIN) assert.equal(asked, real, "the scripts ran outside the Luau VM");
  });
  const file = path.join(dir, "world.json"), log = path.join(dir, "log");
  const world = { studios, log, ...extra };
  const save = () => fs.writeFile(file, JSON.stringify(world));
  await save();
  const calls = async () => (await fs.readFile(log, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { name: string; side?: string; studio?: string; code?: string });
  setLauncher({ command: process.execPath, args: [path.join(REPO, "scripts/fake-studio.mjs"), file, process.env.LUAU_BIN ?? ""], settle: 5 });
  return { world, save, calls };
}
const files: [string, string[], string][] = [
  ["src/shared/Config.luau", ["ReplicatedStorage", "Shared", "Config"], "ModuleScript"],
  ["src/server/Inventory.luau", ["ServerScriptService", "Server", "Inventory"], "ModuleScript"],
  ["src/server/ClickService.server.luau", ["ServerScriptService", "Server", "ClickService"], "Script"],
  ["src/server/DataService.server.luau", ["ServerScriptService", "Server", "DataService"], "Script"],
  ["src/server/Leaderstats.server.luau", ["ServerScriptService", "Server", "Leaderstats"], "Script"],
  ["src/server/PetService.server.luau", ["ServerScriptService", "Server", "PetService"], "Script"],
  ["src/client/Tutorial.client.luau", ["StarterPlayer", "StarterPlayerScripts", "Client", "Tutorial"], "LocalScript"],
  ["src/client/HUD.client.luau", ["StarterPlayer", "StarterPlayerScripts", "Client", "HUD"], "LocalScript"],
];
const simulator = async (): Promise<Script[]> => Promise.all(files.map(async ([f, names, className]) => ({ names, className, source: await fs.readFile(path.join(REPO, "test/fixtures/simulator", f), "utf8") })));
async function folder(t: Ctx, name?: string) {
  const root = name ? await fixture(name) : await fs.mkdtemp(path.join(os.tmpdir(), "pm-empty-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const e = new Engine(root);
  await e.ws.init();
  return { root, e };
}
async function everything(dir: string): Promise<string> {
  const out: string[] = [];
  for (const f of await fs.readdir(dir, { recursive: true, withFileTypes: true })) if (f.isFile()) out.push(await fs.readFile(path.join(f.parentPath, f.name), "utf8"));
  return out.join("\n");
}

test("every sample game gives the same result from Studio as from its exported files", async (t) => {
  for (const name of ["simulator", "tycoon", "obby", "rounds", "broken"]) {
    resetSessions();
    setLauncher(null);
    const disk = await folder(t, name);
    const fromDisk = await disk.e.analyze();
    const scripts: Script[] = [];
    for (const f of fromDisk.index.files) if (f.instancePath && (f.kind === "luau" || f.kind === "test")) scripts.push({
      names: f.instancePath.split("."), className: f.scriptType === "module" ? "ModuleScript" : f.scriptType === "client" ? "LocalScript" : "Script",
      source: await fs.readFile(path.join(disk.root, f.path), "utf8") + "\n-- PRIVATE_COMMENT_7731 stays in memory\n",
    });
    const { calls } = await open(t, [{ id: "a1", name, scripts }]);
    const { root, e } = await folder(t);
    const live = await e.analyze();
    assert.equal(live.index.studio?.name, name);
    assert.equal(live.index.files.length, scripts.length);
    const summary = (r: typeof live) => ({ rules: r.findings.map((f) => f.rule).sort(), journeys: r.journeys.map((j) => j.id).sort(), prices: r.index.economy?.items.map((i) => i.cost), type: r.index.gameType.type });
    assert.deepEqual(summary(live), summary(fromDisk), name);
    assert.deepEqual(await fs.readdir(root), [".playermind"], "nothing is exported next to the workspace");
    assert.ok(!(await everything(root)).includes("PRIVATE_COMMENT_7731"));
    assert.ok((await calls()).filter((c) => c.name === "execute_luau").every((c) => c.side === "Edit" && c.code!.startsWith("-- Read-only")));
  }
});

test("a config value can be compared in a Studio-only project, but not against Git", async (t) => {
  await open(t, [{ id: "a", name: "Sim", scripts: await simulator() }]);
  const { e } = await folder(t);
  const c = await compare(e, { set: { "Upgrades[1].Price": 30 }, metric: "secondsToFirstItem", expect: "decrease" });
  assert.equal(c.verdict, "supports");
  const other = path.join(e.ws.root, "old");
  await fs.mkdir(other);
  await assert.rejects(compare(e, { baseline: "dir:old", metric: "secondsToFirstItem", expect: "decrease" }), /can't be compared with Git/);
});

test("unchanged scripts are not read again and an edit is picked up", async (t) => {
  const scripts = await simulator();
  const s = await open(t, [{ id: "a1", name: "Sim", scripts }]);
  const { root, e } = await folder(t);
  const first = await e.analyze();
  const reads = async () => (await s.calls()).filter((c) => c.code?.startsWith("-- Read-only script text")).length;
  const before = await reads();
  await opStudio(root, { action: "analyze" });
  assert.equal(await reads(), before);
  scripts[2]!.source += "\nprint('changed')\n";
  await s.save();
  const r = await opStudio(root, { action: "analyze" });
  assert.equal(await reads(), before + 1);
  assert.notEqual((r.data as { codeRevision: string }).codeRevision, first.index.studio!.codeRevision);
});

test("short replies, wrapped replies and noise on stdout still give complete scripts", async (t) => {
  const scripts = await simulator();
  scripts.push({ names: ["Workspace", "Big ąę 🎮", "Długi"], className: "Script", source: "-- żółć\n" + "local x = 1 -- 🎮\n".repeat(3000) }, { names: ["Workspace", "Empty"], className: "Script", source: "" });
  await open(t, [{ id: "a1", name: "Sim", scripts }], { limit: 9000, wrap: true, banner: "Studio MCP starting" });
  const got = await withStudio((s) => s.read("a1"));
  assert.deepEqual(got.scripts.map((x) => x.text).sort(), scripts.map((x) => x.source).sort());
  assert.ok(got.scripts.every((x) => /^studio\/[\w./-]+\.luau$/.test(x.path)));
});

test("unreadable scripts and duplicate names are reported, not guessed", async (t) => {
  await open(t, [{ id: "a1", name: "Sim", scripts: [
    { names: ["ServerScriptService", "A"], className: "Script", source: "print(1)" },
    { names: ["ServerScriptService", "A"], className: "Script", source: "print(2)" },
    { names: ["ServerScriptService", "Locked"], className: "Script", source: null },
  ] }]);
  const { root, e } = await folder(t);
  const r = await opStudio(root, { action: "analyze" });
  assert.match(r.text, /1 script\(s\) could not be read/);
  const index = (await e.loadIndex())!;
  assert.equal(new Set(index.files.map((f) => f.path)).size, 2);
});

test("the open place is chosen by selection, place ID, code, name and focus, in that order", async (t) => {
  const { root, e } = await folder(t, "simulator");
  await e.analyze();
  const pick = async (studios: Place[], studio?: string) => {
    resetSessions();
    await open(t, studios);
    return (await opStudio(root, { studio })).data as { studioId: string; reason: string };
  };
  const scripts = await simulator();
  const other: Place = { id: "b", name: "Other", scripts: [{ names: ["Workspace", "X"], className: "Script", source: "print(1)" }] };
  assert.equal((await pick([other])).reason, "only open place");
  assert.equal((await pick([other, { id: "a", name: "Renamed", scripts }])).studioId, "a");
  assert.equal((await pick([other, { id: "a", name: "petclickersim.rbxl", scripts: [] }])).reason, "same name as the project");
  assert.equal((await pick([other, { id: "a", name: "Z", active: true, scripts: [] }])).studioId, "a");
  assert.equal((await pick([other, { id: "a", name: "Renamed", scripts }], "other")).studioId, "b");
  await assert.rejects(pick([other, { id: "c", name: "Z" }]), /none clearly matches[\s\S]*Other[\s\S]*Z/);
  await assert.rejects(pick([other], "nope"), /No open place matches/);
  const p = path.join(root, "default.project.json");
  await write(root, "default.project.json", JSON.stringify({ ...JSON.parse(await fs.readFile(p, "utf8")), servePlaceIds: [777] }));
  await e.analyze();
  assert.match((await pick([{ id: "a", name: "Renamed", scripts }, { ...other, placeId: 777 }])).reason, /same place ID/);
});

test("a folder that differs from Studio is named, and the run can't pass until it is synced", async (t) => {
  const { root, e } = await folder(t, "simulator");
  await e.analyze();
  const scripts = await simulator();
  const right = scripts[2]!.source;
  scripts[2]!.source = "print('old copy')";
  const place: Place = { id: "a", name: "Sim", playing: true, scripts };
  const s = await open(t, [place]);
  const d = await opStudio(root);
  assert.match(d.text, /7 of 8 shared scripts identical, 1 different/);
  assert.match(d.text, /differs: src\/server\/ClickService/);
  const start = async () => (await e.experiment({ journeyId: "J-first-upgrade", profileId: "first-time", level: "C" }));
  const first = await start();
  assert.equal(first.plan?.studio?.id, "a");
  await opStudio(root, { action: "observe", runId: first.run.id });
  const bad = await e.finishRun(first.run.id, "pass");
  assert.equal(bad.outcome, "inconclusive");
  assert.ok(bad.limitations.some((l) => l.includes("differ from the code in Studio")));
  scripts[2]!.source = right;
  await s.save();
  const second = await start();
  const seen = await opStudio(root, { action: "observe", runId: second.run.id });
  assert.match(seen.text, /1 player\(s\), desktop client at 1280×720/);
  assert.match(seen.text, /player 1 Coins=5/);
  assert.equal((await e.finishRun(second.run.id, "pass")).outcome, "pass");
});

test("a run in an unrelated place can't pass", async (t) => {
  const { root, e } = await folder(t, "simulator");
  await e.analyze();
  await open(t, [{ id: "z", name: "Baseplate", playing: true, scripts: [{ names: ["Workspace", "X"], className: "Script", source: "print(1)" }] }]);
  const { run } = await e.experiment({ journeyId: "J-first-upgrade", profileId: "first-time", level: "C" });
  await opStudio(root, { action: "observe", runId: run.id });
  assert.equal((await e.finishRun(run.id, "pass")).outcome, "inconclusive");
});

test("a multiplayer or phone run passes only with evidence of that setup", async (t) => {
  const { root, e } = await folder(t, "simulator");
  await e.analyze();
  const place: Place = { id: "a", name: "Sim", playing: true, scripts: await simulator() };
  const s = await open(t, [place]);
  const setup = { journeyId: "J-first-upgrade", profileId: "first-time", level: "C" as const, device: "phone" as const, players: 2 };
  const r = await opExperiment(root, setup);
  assert.match(r.text, /Clients and Servers/);
  assert.match(r.text, /844 by 390/);
  const id = (r.data as { run: { id: string } }).run.id;
  await opStudio(root, { action: "observe", runId: id });
  const no = await e.finishRun(id, "pass");
  assert.equal(no.outcome, "inconclusive");
  assert.equal(no.limitations.filter((l) => /can't pass as a/.test(l)).length, 2);
  place.server = { players: 2, instances: 50 };
  place.client = { width: 844, height: 390, touch: true, keyboard: false, mouse: false, gamepad: false, players: 2 };
  await s.save();
  const { run } = await e.experiment(setup);
  await opStudio(root, { action: "observe", runId: run.id });
  assert.equal((await e.finishRun(run.id, "pass")).outcome, "pass");
  assert.match(JSON.stringify((await opGate(root, {})).data), /phone, 2 players/);
  await assert.rejects(e.experiment({ ...setup, players: 9 }), /1 to 8/);
});

const timing = (runId: string, codeRevision: string, over = {}) => ({ v: 1, runId, side: "client", capture: "studio-client-1.json", codeRevision, measuredAt: new Date().toISOString(),
  conditions: { device: "desktop", players: 1 }, summary: { rate: 38, p50: 22, p95: 41, p99: 60, worst: 80, budget: 16.7, hitches: 3, overPct: 70, count: 300, seconds: 10, within: false }, ...over });

test("rocore timing joins the same run and slow frames become a finding", async (t) => {
  const { root, e } = await folder(t, "simulator");
  await e.analyze();
  await open(t, [{ id: "a", name: "Sim", playing: true, scripts: await simulator() }]);
  const { run } = await e.experiment({ journeyId: "J-first-upgrade", profileId: "first-time", level: "C" });
  const handoff = JSON.parse(await fs.readFile(path.join(root, ".playermind/playtest.json"), "utf8"));
  assert.equal(handoff.runId, run.id);
  assert.equal(handoff.codeRevision, run.environment.studio!.codeRevision);
  await write(root, `.rocore/playtests/${run.id}-client.json`, JSON.stringify(timing(run.id, handoff.codeRevision)));
  assert.match((await opStudio(root, { action: "observe", runId: run.id })).text, /rocore: 38 FPS, p95 41 ms/);
  const done = await e.finishRun(run.id, "pass");
  assert.equal(done.outcome, "pass");
  assert.equal(done.metrics.clientP95Ms, 41);
  assert.equal(done.observations.filter((o) => o.source === "rocore client timing").length, 1);
  assert.ok((await e.frictionFindings()).findings.some((f) => f.rule === "live/slow-frames" && f.category === "performance"));
  const gate = (await opGate(root, {})).data as { blockers: { title: string }[] };
  assert.match(gate.blockers.map((b) => b.title).join(), /Frames run slow/);
  await assert.rejects(fs.access(path.join(root, ".playermind/playtest.json")));
});

test("a regular spike becomes a finding that names rocore's loop", async (t) => {
  const { root, e } = await folder(t, "simulator");
  const { index } = await e.analyze();
  await open(t, [{ id: "a", name: "Sim", playing: true, scripts: await simulator() }]);
  const file = index.files.find((f) => f.path.endsWith(".luau"))!.path;
  const beat = { periodMs: 1020, extraMs: 45, hits: 9, beats: 10, file, line: 3, every: 1 };
  for (const [rhythm, sources] of [[beat, 1], [{ ...beat, file: "../../outside.luau" }, 0], [{ ...beat, file: "src/gone.luau" }, 0], [{ ...beat, hits: 99 }, null], ["1 s", null]] as [unknown, number | null][]) {
    const { run } = await e.experiment({ journeyId: "J-first-upgrade", profileId: "first-time", level: "C", fresh: true });
    await write(root, `.rocore/playtests/${run.id}-client.json`, JSON.stringify(timing(run.id, run.environment.studio!.codeRevision!, { rhythm })));
    assert.equal((await e.finishRun(run.id, "pass")).metrics.clientP95Ms, 41);
    const found = (await e.frictionFindings()).findings.filter((f) => f.rule === "live/regular-spike");
    assert.equal(found.length, sources === null ? 0 : 1);
    if (sources === null) continue;
    assert.equal(found[0]!.provenance.sources.length, sources);
    assert.equal(found[0]!.severity, "medium");
    assert.match(found[0]!.title, /stutters every 1\.02 s/);
    assert.equal(/waits 1 s/.test(found[0]!.evidence), sources === 1);
  }
});

test("timing from other code is only a hint and malformed timing is ignored", async (t) => {
  const { root, e } = await folder(t, "simulator");
  await e.analyze();
  await open(t, [{ id: "a", name: "Sim", playing: true, scripts: await simulator() }]);
  for (const [body, count] of [
    [(id: string) => timing(id, "0".repeat(64)), 1], [(id: string) => timing("run-other", "0".repeat(64)), 0],
    [(id: string) => timing(id, "0".repeat(64), { capture: "../../secret.json" }), 0], [(id: string) => timing(id, "0".repeat(64), { summary: { rate: "x" } }), 0],
    [() => "not an object", 0],
  ] as [(id: string) => unknown, number][]) {
    const { run } = await e.experiment({ journeyId: "J-first-upgrade", profileId: "first-time", level: "C", fresh: true });
    await write(root, `.rocore/playtests/${run.id}-client.json`, JSON.stringify(body(run.id)));
    const done = await e.finishRun(run.id, "inconclusive");
    assert.equal(done.observations.length, count);
    assert.ok(done.observations.every((o) => o.status === "inferred"));
    assert.equal(done.metrics.clientP95Ms, undefined);
  }
});

test("observe needs a running playtest and says what it could not read", async (t) => {
  const { root, e } = await folder(t, "simulator");
  await e.analyze();
  const place: Place = { id: "a", name: "Sim", playing: false, scripts: await simulator() };
  const s = await open(t, [place]);
  const { run } = await e.experiment({ journeyId: "J-first-upgrade", profileId: "first-time", level: "C" });
  await assert.rejects(opStudio(root, { action: "observe", runId: run.id }), /is not playing/);
  place.playing = true;
  place.missing = ["Client"];
  await s.save();
  const r = await opStudio(root, { action: "observe", runId: run.id });
  assert.match(r.text, /client not reached/);
  assert.match(r.text, /Not read\. client facts/);
});

test("losing Studio keeps the earlier analysis, and off means off", async (t) => {
  await open(t, [{ id: "a", name: "Sim", scripts: await simulator() }]);
  const { root, e } = await folder(t);
  await e.analyze();
  resetSessions();
  setLauncher(null);
  await assert.rejects(e.analyze(), /earlier results were kept/);
  assert.equal((await e.loadIndex())!.files.length, 8);
  process.env.PLAYERMIND_STUDIO = "off";
  t.after(() => { delete process.env.PLAYERMIND_STUDIO; });
  const s = await open(t, [{ id: "a", name: "Sim" }]);
  await assert.rejects(opStudio(root), /Studio access is off/);
  assert.equal((await s.calls()).length, 0);
});

test("a Studio without studio_id support is refused instead of using the wrong window", async (t) => {
  const { root } = await folder(t);
  await open(t, [{ id: "a", name: "Sim" }], { old: true });
  await assert.rejects(opStudio(root), /does not accept studio_id/);
});

test("windows that register late, hold no place or carry the place ID in their name are handled", async (t) => {
  const { root, e } = await folder(t, "simulator");
  await e.analyze();
  const scripts = await simulator();
  const start = { id: "s", name: null as unknown as string };
  await open(t, [{ id: "b", name: "Baseplate", scripts: [] }, { id: "a", name: "Pets (987654321)", late: true, scripts }, start], { text: true });
  const r = await opStudio(root);
  assert.equal((r.data as { studioId: string }).studioId, "a", "the first answer shows only the wrong window");
  assert.match(r.text, /Active project: Pets \(place 987654321\)/);
  assert.match(r.text, /Not playing/);
  for (const wanted of ["Pets", "Pets (987654321)", "987654321"]) assert.equal(((await opStudio(root, { studio: wanted })).data as { studioId: string }).studioId, "a", wanted);
  resetSessions();
  await open(t, [start]);
  await assert.rejects(opStudio(root), /open without a place/);
});

test("replies in other plausible formats are understood", () => {
  const id = "0f3a2b1c-1111-2222-3333-444455556666";
  for (const text of [
    JSON.stringify([{ id, name: "My Game", placeId: 12345 }]),
    JSON.stringify({ [id]: { name: "My Game", place_id: 12345 } }),
    "Connected studios:\n" + JSON.stringify({ studios: [{ instanceId: id, placeName: "My Game", "Place ID": "12345" }] }),
    `- name: My Game, place_id: 12345, id: ${id}`,
  ]) assert.deepEqual(parseInstances(text), [{ id, name: "My Game", placeId: 12345 }], text);
  assert.deepEqual(parseInstances("No studios"), []);
  assert.deepEqual(splitName("My Game - placeId: 12345"), { name: "My Game", placeId: 12345 });
  assert.deepEqual(splitName("Tycoon (2024).rbxl"), { name: "Tycoon (2024).rbxl" });
  assert.equal(parseState("Current Studio Mode: Play").playing, true);
  assert.equal(parseState("Mode: Edit").playing, false);
  assert.equal(parseState('{"isPlaying":true}').playing, true);
  assert.deepEqual(parseState('{"mode":"Play","dataModels":["Edit","Client","Server"]}').datamodels, ["Edit", "Client", "Server"]);
  assert.equal(parseState("hello").playing, null);
  assert.deepEqual(parseStats(resultIn('{"success":true,"result":"[{\\"Coins\\":5,\\"Name\\":\\"x\\"}]"}')), [{ Coins: 5 }]);
  assert.equal(deviceOf({ players: 1, touch: true, mouse: false, width: 1180, height: 820 }), "tablet");
});

test("the launcher has a fixed location and shipped Luau takes only positions", () => {
  assert.equal(findLauncher("darwin", {}, () => true)?.command, "/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP");
  assert.equal(findLauncher("linux", {}, () => true), null);
  assert.equal(findLauncher("win32", {}, () => true), null);
  assert.equal(findLauncher("win32", { LOCALAPPDATA: 'C:\\x" & calc "' }, () => true), null);
  assert.ok(findLauncher("win32", { LOCALAPPDATA: "C:\\Users\\Ala Ma\\AppData\\Local" }, () => true));
  assert.throws(() => readScripts([[1, 1, "1} os.exit() {" as unknown as number]]));
  assert.equal(unseal("RBXDATA[5:aGVsbG8="), null);
  assert.equal(unseal('"RBXDATA[5:aGVsbG8=]RBXEND"')?.toString(), "hello");
  const row = { names: ["Workspace", "A"], className: "Script", side: "server" as const, disabled: false, ...stampOf("print(1)") };
  assert.equal(revisionOf([row, { ...row, names: ["Workspace", "B"] }]), revisionOf([{ ...row, names: ["Workspace", "B"] }, row]));
  // rocore's tests hold the same value. Both plugins must agree on it.
  assert.equal(revisionOf([row]).slice(0, 16), "3ce8e9e66d35a01d");
});
