// The Autopilot's own look at the game and what it learns from the creator, against
// test/fake-game.mjs. This proves the logic and the safety limits, not a real Studio.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEdit, beforeStop } from "../src/autopilot/hook.js";
import { allowPlaytest } from "../src/checks/trust.js";
import { identify } from "../src/play/place.js";
import { opAutopilot, type AutoOptions } from "../src/autopilot/index.js";
import { opener, viewState, type Screen } from "../src/autopilot/view.js";
import { Engine } from "../src/engine.js";
import { opFeedback, trustIn, type Entry } from "../src/feedback.js";
import { opGate } from "../src/gate.js";
import { setPace } from "../src/play/control.js";
import { BUILTIN_PROFILES } from "../src/profiles/index.js";
import { inspectClient } from "../src/senses/client.js";
import { judge } from "../src/senses/persona.js";
import { preview, type Frame } from "../src/senses/png.js";
import { setLauncher, StudioError } from "../src/studio/client.js";
import type { Studio } from "../src/studio/session.js";
import { resetSessions } from "../src/studio/project.js";
import { REPO, write } from "./helpers.js";

type Ctx = import("node:test").TestContext;
delete process.env.PLAYERMIND_STUDIO;
const PACE = 0.005;
setPace(PACE);
process.env.PLAYERMIND_TRUST_FILE = path.join(os.tmpdir(), `playermind-view-trust-${process.pid}.json`);
afterEach(async () => { setLauncher(undefined); resetSessions(); await fs.rm(process.env.PLAYERMIND_TRUST_FILE!, { force: true }); });

interface Item { name: string; at: [number, number, number, number]; blocked?: string; font?: number }
const W = 1280, H = 720;
/** A client snapshot and the matching picture: gray background, one white block per control. */
async function screen(dir: string, name: string, items: Item[]) {
  const snapshot = { v: 2, width: W, height: H, partial: false, skipped: 0, samples: 0, sounds: [], soundNames: [], inset: [0, 0], names: items.map((i) => i.name),
    ui: items.map((i) => [1, 1, ...i.at, 100, 0, i.font ? 1 : -1, i.font ?? 0, 0, i.blocked ? 100 : 0, -1, -1]),
    blockers: items.flatMap((i, n) => i.blocked ? [[n + 1, i.blocked, 0, 0, 200, 200, 1]] : []) };
  const f: Frame = { width: W, height: H, rgb: new Uint8Array(W * H * 3).fill(70) } as Frame;
  items.forEach((i, n) => { const [x, y, w, h] = i.at; for (let v = y; v < y + h; v++) f.rgb.fill(n ? 120 : 255, (v * W + x) * 3, (v * W + x + w) * 3); });
  const shot = path.join(dir, name + ".png");
  await fs.writeFile(shot, preview(f, W));
  return { snapshot, shot };
}
const SHOP = `local gui = script.Parent
local frame = Instance.new("ScreenGui")
frame.Name = "ShopWindow"
frame.Parent = gui
frame.DisplayOrder = 2
gui.Hud.ShopButton.Activated:Connect(function() frame.Enabled = true end)
`;
async function setup(t: Ctx, o: { published?: boolean; identity?: "hidden" | [string, string]; playing?: boolean; hud?: Item[]; shop?: Item[]; dead?: boolean; source?: string; opens?: string } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pm-view-")), dir = await fs.mkdtemp(path.join(os.tmpdir(), "pm-world-"));
  t.after(async () => { for (const d of [root, dir]) await fs.rm(d, { recursive: true, force: true }); });
  await write(root, "default.project.json", JSON.stringify({ name: "Shop", tree: { $className: "DataModel", StarterGui: { Client: { $path: "src/client" } } } }));
  const source = o.source ?? SHOP;
  await write(root, "src/client/Shop.client.luau", source);
  const file = path.join(dir, "world.json"), log = path.join(dir, "log");
  const HUD: Item[] = [{ name: "Hud.ShopButton", at: [40, 300, 160, 60] }, { name: "Hud.Settings", at: [1080, 40, 160, 60] }];
  const world = { log, studios: [{ id: "s1", name: o.published ? "Shop (placeId: 123456)" : "Shop", scripts: [{ names: ["StarterGui", "Client", "Shop"], className: "LocalScript", source }] }], game: {} as Record<string, any> };
  const save = async (hud = o.hud ?? HUD, shop = o.shop ?? [{ name: "ShopWindow.Buy", at: [500, 300, 200, 60] as Item["at"] }, { name: "ShopWindow.Close", at: [900, 100, 60, 60] as Item["at"] }]) => {
    world.game = { pace: PACE, stats: { Coins: 0 }, published: !!o.published, ...(o.identity ? { identity: o.identity } : {}), playing: !!o.playing,
      buttons: [...hud.map((i) => ({ names: ["Hud", i.name.split(".")[1]!], text: i.name.split(".")[1]!, ...(i.name === (o.opens ?? "Hud.ShopButton") && !o.dead ? { effect: { open: "shop" } } : {}) }))],
      screens: { start: await screen(dir, "hud", hud), shop: await screen(dir, "shop", shop) } };
    await fs.writeFile(file, JSON.stringify(world));
    await fs.rm(file + ".state", { force: true });
  };
  await save();
  setLauncher({ command: process.execPath, args: [path.join(REPO, "test/fake-game.mjs"), file, ""], settle: 5 });
  const auto = async (x: AutoOptions = {}) => {
    const r = await opAutopilot(root, { setup: true, look: "auto", ...x });
    return { ...r, view: (r.data as { view?: { status: string; screens: Screen[]; notes: string[] } }).view };
  };
  const edit = () => afterEdit({ hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: path.join(root, "src/client/Shop.client.luau") } }, root);
  const calls = async () => (await fs.readFile(log, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, any>);
  // The fake may be writing its state file at this moment.
  const playing = async () => { try { return (JSON.parse(await fs.readFile(file + ".state", "utf8")) as { playing?: boolean }).playing === true; } catch { return false; } };
  return { root, dir, world, save, auto, edit, calls, playing };
}
const stop = (root: string, active = false) => beforeStop({ hook_event_name: "Stop", stop_hook_active: active }, root);

test("without any command it sets itself up, plays as the casual player, opens the edited shop and stops the game", async (t) => {
  const s = await setup(t);
  await s.auto({ look: "never" });
  await s.edit();
  const r = await s.auto();
  assert.equal(r.view!.status, "seen", r.text);
  assert.deepEqual(r.view!.screens.map((x) => x.screen), ["start", "ShopButton"]);
  assert.match(r.text, /Seen as Casual player · start · FINE/);
  assert.match(r.text, /looks for Hud\.ShopButton/);
  assert.equal(r.images!.length, 2);
  assert.equal(await s.playing(), false);
  assert.equal((await viewState(new Engine(s.root).ws)).due, undefined);
  // Nothing but starting, stopping, reading and one click on the button that opens the shop.
  const used = await s.calls();
  assert.deepEqual([...new Set(used.map((c) => c.name))].sort(), ["execute_luau", "get_studio_state", "list_roblox_studios", "screen_capture", "start_stop_play", "user_mouse_input"]);
  assert.equal(used.filter((c) => c.name === "user_mouse_input").length, 1);
});

test("the code decides which button leads to the edited screen, not the names", async (t) => {
  // "ShopNews" sounds right and opens something else. "Sack" sounds like nothing and opens the shop.
  const source = `local gui = script.Parent
local window = Instance.new("ScreenGui")
window.Name = "ShopWindow"
window.Parent = gui
local news = gui.NewsWindow
gui.Hud.ShopNews.Activated:Connect(function() news.Visible = true end)
gui.Hud.Sack.Activated:Connect(function() window.Enabled = true end)
`;
  const { auto, edit, calls } = await setup(t, { source, opens: "Hud.Sack", hud: [{ name: "Hud.ShopNews", at: [40, 300, 160, 60] }, { name: "Hud.Sack", at: [1080, 40, 160, 60] }] });
  await auto({ look: "never" });
  await edit();
  const { view } = await auto();
  assert.equal(view!.status, "seen", JSON.stringify(view));
  assert.deepEqual(view!.screens.map((x) => x.screen), ["start", "Sack"]);
  assert.equal((await calls()).filter((c) => c.name === "user_mouse_input").length, 1);
});

test("a covered button stops the player, and the next look says whether the repair worked", async (t) => {
  const s = await setup(t, { hud: [{ name: "Hud.ShopButton", at: [40, 300, 160, 60], blocked: "Fade.Cover" }, { name: "Hud.Settings", at: [1080, 40, 160, 60] }] });
  const first = await s.auto({ focus: "ui" });
  const start = first.view!.screens[0]!;
  assert.equal(start.verdict, "STOPPED");
  assert.match(first.text, /stops .*presses go to invisible Fade\.Cover.*src\/client\/Shop\.client\.luau:\d+/);
  for (const [n, want] of [[1, false], [2, true]] as const) {
    await s.edit();
    const again = await s.auto();
    assert.equal(again.view!.screens[0]!.still, start.remarks.length, "look " + n);
    assert.equal(/Two repairs in a row/.test(again.text), want);
  }
  await s.edit();
  await s.save([{ name: "Hud.ShopButton", at: [40, 300, 160, 60] }, { name: "Hud.Settings", at: [1080, 40, 160, 60] }]);
  const fixed = await s.auto();
  assert.equal(fixed.view!.screens[0]!.verdict, "FINE");
  assert.match(fixed.text, /Since the last look · 1 gone, 0 still there, 0 new/);
});

test("a published place needs one yes, which is kept outside the project", async (t) => {
  const o: Parameters<typeof setup>[1] = { published: true }, s = await setup(t, o);
  const asked = await s.auto({ focus: "ui" });
  assert.equal(asked.view!.status, "ask");
  assert.equal((await s.calls()).some((c) => c.name === "start_stop_play"), false);
  assert.equal((await s.auto({ focus: "ui", allowPlaytest: true })).view!.status, "seen");
  assert.equal((await s.auto({ focus: "ui" })).view!.status, "seen");
  for (const f of await fs.readdir(path.join(s.root, ".playermind"))) if (f.endsWith(".json")) assert.doesNotMatch(await fs.readFile(path.join(s.root, ".playermind", f), "utf8"), /#playtest/);
  // The same window name with another place asks again.
  s.world.studios[0]!.name = "Shop (placeId: 654321)";
  o.identity = ["654321", "99"];
  await s.save();
  assert.equal((await s.auto({ focus: "ui" })).view!.status, "ask");
});

const started = async (s: { calls: () => Promise<Record<string, any>[]> }) => (await s.calls()).filter((c) => c.name === "start_stop_play" && c.is_start).length;
test("nothing starts before a yes when the window title hides the place ID", async (t) => {
  const o: Parameters<typeof setup>[1] = { published: true }, s = await setup(t, o);
  s.world.studios[0]!.name = "Shop";
  await s.save();
  const asked = await s.auto({ focus: "ui" });
  assert.equal(asked.view!.status, "ask");
  assert.match(asked.text, /is a published place\. Nothing was started/);
  assert.equal(await started(s), 0);
  // The yes belongs to the place that Studio itself named, not to every place without a number.
  assert.equal((await s.auto({ focus: "ui", allowPlaytest: true })).view!.status, "seen");
  assert.equal((await s.auto({ focus: "ui" })).view!.status, "seen");
  o.identity = ["777", "99"];
  await s.save();
  assert.equal((await s.auto({ focus: "ui" })).view!.status, "ask");
  assert.equal(await started(s), 2);
});

test("a place that can't be identified counts as published, and a yes for it is never kept", async (t) => {
  const s = await setup(t, { identity: "hidden" });
  const asked = await s.auto({ focus: "ui" });
  assert.equal(asked.view!.status, "ask");
  assert.match(asked.text, /doesn't say whether "Shop" is a published place.*counts for that one call only/);
  assert.equal(await started(s), 0);
  assert.equal((await s.auto({ focus: "ui", allowPlaytest: true })).view!.status, "seen");
  assert.equal((await s.auto({ focus: "ui" })).view!.status, "ask");
  // A yes that an older version stored for "some published place" opens nothing.
  await allowPlaytest(s.root, "published");
  assert.equal((await s.auto({ focus: "ui" })).view!.status, "ask");
  assert.equal(await started(s), 1);
});

test("a template is not published, and a game that turns out to be is left right after joining", async (t) => {
  const template = await setup(t, { identity: ["95206881", "0"] });
  assert.equal((await template.auto({ focus: "ui" })).view!.status, "seen");
  const s = await setup(t, { published: true, identity: ["0", "0"] });
  s.world.studios[0]!.name = "Shop";
  await s.save();
  const r = await s.auto({ focus: "ui" });
  assert.equal(r.view!.status, "ask");
  assert.match(r.text, /turned out to be published/);
  assert.equal((await s.calls()).some((c) => c.name === "screen_capture"), false);
  assert.equal(await s.playing(), false);
});

test("without a yes a game that the creator started is joined, and never started again after it stopped", async (t) => {
  const s = await setup(t, { published: true, playing: true });
  assert.equal((await s.auto({ focus: "ui" })).view!.status, "seen");
  assert.equal(await started(s), 0);
  s.world.game.stopsAfterStates = 1;
  await fs.writeFile(path.join(s.dir, "world.json"), JSON.stringify(s.world));
  assert.equal((await s.auto({ focus: "ui" })).view!.status, "ask");
  assert.equal(await started(s), 0);
});

test("what a place says about itself is read strictly", async () => {
  const ask = (reply: unknown, shown?: number) => identify({ data: async () => { if (reply instanceof Error) throw reply; return reply; } } as unknown as Studio, "s1", shown);
  assert.deepEqual(await ask({ v: 1, place: "12", game: "3" }), { published: true, key: "12" });
  assert.deepEqual(await ask({ v: 1, place: "0", game: "3" }), { published: true, key: "experience-3" });
  assert.deepEqual(await ask({ v: 1, place: "12", game: "0" }), { published: false });
  assert.deepEqual(await ask({ v: 1, place: "12", game: "0" }, 12), { published: true, key: "12" });
  for (const bad of [undefined, null, {}, [], "0", { v: 1 }, { v: 1, place: 0, game: 0 }, { v: 1, place: "0", game: "" }, { v: 2, place: "0", game: "0" }, { v: 1, place: "x", game: "0" }, new StudioError("no")]) {
    assert.deepEqual(await ask(bad), { published: null }, JSON.stringify(bad));
    assert.deepEqual(await ask(bad, 7), { published: true, key: "7" });
  }
});

test("old code is never judged: unsynced scripts and a game that was running before the edit", async (t) => {
  const s = await setup(t, { playing: true });
  await s.auto({ look: "never" });
  assert.equal((await s.auto({ focus: "ui" })).view!.status, "seen");
  assert.equal(await s.playing(), true, "the creator's own playtest keeps running");
  await s.edit();
  assert.equal((await s.auto()).view!.status, "old-code");
  await write(s.root, "src/client/Shop.client.luau", SHOP + "-- newer\n");
  assert.equal((await s.auto()).view!.status, "not-synced");
  assert.ok((await viewState(new Engine(s.root).ws)).due, "the look stays due");
});

test("it refuses to press purchases and resets, and reports a button that does nothing", async (t) => {
  const s = await setup(t, { hud: [{ name: "Hud.BuyRobux", at: [40, 300, 160, 60] }, { name: "Hud.ShopButton", at: [40, 400, 160, 60] }], dead: true });
  const no = await s.auto({ focus: "ui", press: ["BuyRobux"] });
  assert.match(no.text, /was not pressed\. It looks like a purchase/);
  assert.equal((await s.calls()).some((c) => c.name === "user_mouse_input"), false);
  const dead = await s.auto({ focus: "ui", press: ["ShopButton"] });
  assert.match(dead.text, /Pressing ShopButton changed nothing/);
  assert.match((await s.auto({ focus: "ui", press: ["Nowhere"] })).text, /no visible button has that name/);
  assert.equal(opener(["ShopWindow"], ["Hud.ShopButton", "Hud.Bag"], [{ name: "Hud.Bag", text: "" }, { name: "Hud.ShopButton", text: "" }]), "Hud.ShopButton");
  assert.equal(opener(["RobuxShop"], [], [{ name: "Hud.RobuxShop", text: "" }]), undefined);
  assert.equal(opener(["ShopWindow"], ["Hud.ShopWindow"], [{ name: "Hud.ShopButton", text: "" }]), undefined);
});

test("Claude is stopped once when an interface edit was never looked at", async (t) => {
  const s = await setup(t);
  assert.equal(await stop(s.root), undefined, "no setup, no interruption");
  await s.auto({ look: "never" });
  assert.equal(await stop(s.root), undefined);
  await s.edit();
  assert.equal(await stop(s.root, true), undefined);
  assert.equal((await stop(s.root))!.decision, "block");
  assert.equal(await stop(s.root), undefined);
  await s.edit();
  assert.equal((await stop(s.root))!.decision, "block", "a new edit counts again");
  await s.auto();
  assert.equal(await stop(s.root), undefined);
  // Edits made straight in Studio count too, but only when they touch the interface.
  const studioEdit = (code: string) => afterEdit({ hook_event_name: "PostToolUse", tool_name: "mcp__roblox-studio__multi_edit", tool_input: { new_string: code } }, s.root);
  await studioEdit("local x = 1");
  assert.equal(await stop(s.root), undefined);
  await studioEdit('Instance.new("TextButton")');
  assert.equal((await stop(s.root))!.decision, "block");
  await studioEdit('Instance.new("TextButton")');
  await write(s.root, ".playermind/config.json", JSON.stringify({ version: 1, view: { mode: "off" } }));
  assert.equal(await stop(s.root), undefined);
  assert.equal((await s.auto()).view, undefined);
  setLauncher(undefined);
  await write(s.root, ".playermind/config.json", JSON.stringify({ version: 1 }));
  assert.equal(await stop(s.root), undefined, "no Studio, no interruption");
});

test("numbers mode keeps the picture on the computer, and a cancel still stops the game", async (t) => {
  const s = await setup(t);
  await s.auto({ look: "never" });
  await write(s.root, ".playermind/config.json", JSON.stringify({ version: 1, view: { mode: "numbers", profile: "first-time" } }));
  const r = await s.auto({ focus: "ui" });
  assert.equal(r.images, undefined);
  assert.match(r.text, /Seen as First-time player/);
  await assert.rejects(s.auto({ focus: "ui", profile: "nobody" }), /Unknown player profile/);
  const c = new AbortController();
  const run = s.auto({ focus: "ui", signal: c.signal });
  for (let i = 0; i < 400 && !await s.playing(); i++) await new Promise((r) => setTimeout(r, 5));
  c.abort();
  await assert.rejects(run);
  assert.equal(await s.playing(), false);
});

test("a folder that is not a Roblox project is left alone", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pm-other-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await write(root, "main.py", "print(1)");
  await assert.rejects(opAutopilot(root, { setup: true, look: "auto" }), /not initialised/);
  assert.deepEqual(await fs.readdir(root), ["main.py"]);
});

test("profiles judge the same screen differently", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pm-judge-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const { snapshot } = await screen(dir, "x", [{ name: "Hud.Inventory", at: [40, 300, 160, 60], blocked: "Fade.Cover" }, { name: "Hud.Shop", at: [40, 400, 160, 60] }, { name: "Hud.Tiny", at: [400, 400, 30, 30] }]);
  const client = inspectClient(snapshot), as = (id: string, o = {}) => judge(BUILTIN_PROFILES.find((p) => p.id === id)!, "start", client, undefined, o);
  assert.equal(as("collector").verdict, "STOPPED");
  assert.equal(as("casual").verdict, "SLOWED");
  assert.ok(as("accessibility").remarks.some((r) => r.code === "small-target"));
  assert.ok(!as("casual").remarks.some((r) => r.code === "small-target"));
  assert.ok(as("casual", { expect: "Missing" }).remarks.some((r) => r.code === "missing" && r.weight === "stops"));
});

test("verdicts hide exactly one finding until its code changes, and reorder rules only after three", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pm-learn-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const remote = (n: string) => `game.ReplicatedStorage.${n}.OnServerEvent:Connect(function(player, amount)\n  player.leaderstats.Coins.Value += amount\nend)\n`;
  await write(root, "src/server/A.server.luau", remote("Give"));
  await write(root, "src/server/B.server.luau", remote("Gift"));
  const e = new Engine(root);
  await e.ws.init();
  const all = async () => (await e.frictionFindings()).findings;
  const before = await all(), f = before.find((x) => x.severity !== "info" && x.provenance.sources[0]?.file.includes("A.server"))!;
  assert.ok(f);
  await assert.rejects(opFeedback(root, { id: "F-none", verdict: "wrong" }), /No current finding/);
  await opFeedback(root, { id: f.id, verdict: "wrong", note: "test place only" });
  const after = await all();
  assert.equal(after.length, before.length - 1);
  assert.ok(after.some((x) => x.rule === f.rule), "the same rule still fires elsewhere");
  if (["critical", "high"].includes(f.severity)) assert.match((await opGate(root, {})).text, /Left out because the creator marked them wrong/);
  // Moving the code keeps the verdict, changing the cited line drops it.
  await write(root, "src/server/A.server.luau", "-- moved\n\n" + remote("Give"));
  assert.ok(!(await all()).some((x) => x.rule === f.rule && x.title === f.title && x.provenance.sources[0]?.file.includes("A.server")));
  await write(root, "src/server/A.server.luau", remote("Give").replace("(player, amount)", "(player, amount, extra)").replace("+= amount", "+= amount * 2"));
  assert.ok((await all()).some((x) => x.rule === f.rule && x.provenance.sources[0]?.file.includes("A.server")));
  assert.match((await opFeedback(root, {})).text, /1 wrong/);
  await opFeedback(root, { id: f.id, verdict: "clear" });
  assert.match((await opFeedback(root, {})).text, /No verdicts/);
  const item = (verdict: "right" | "wrong"): Entry => ({ id: "x", rule: "r", target: "t", verdict, title: "t", at: "now" });
  assert.equal(trustIn("r", []), 0.5);
  assert.ok(trustIn("r", [item("wrong"), item("wrong"), item("wrong")]) < 0.34);
});

test("a point marked wrong is not raised again on the next look", async (t) => {
  const s = await setup(t, { hud: [{ name: "Hud.ShopButton", at: [40, 300, 160, 60], blocked: "Fade.Cover" }] });
  const first = await s.auto({ focus: "ui" });
  const { ids, remarks } = first.view!.screens[0]!;
  const at = remarks.findIndex((r) => r.code === "blocked");
  await opFeedback(s.root, { id: ids[at], verdict: "wrong", note: "opens after the intro" });
  const again = await s.auto({ focus: "ui" });
  assert.ok(!again.view!.screens[0]!.remarks.some((r) => r.code === "blocked"));
  await opFeedback(s.root, { id: ids[at], verdict: "clear" });
  assert.ok((await s.auto({ focus: "ui" })).view!.screens[0]!.remarks.some((r) => r.code === "blocked"));
});

test("the packaged hooks start the built script for edits and at the end of a turn", async (t) => {
  const { hooks } = JSON.parse(await fs.readFile(path.join(REPO, "hooks/hooks.json"), "utf8")) as { hooks: Record<string, { matcher?: string; hooks: { command: string }[] }[]> };
  assert.deepEqual(Object.keys(hooks), ["PreToolUse", "PostToolUse", "Stop"]);
  for (const [entry] of Object.values(hooks)) assert.equal(entry!.hooks[0]!.command, 'node "${CLAUDE_PLUGIN_ROOT}/dist/autopilot/hook.js"');
  const matcher = new RegExp(`^(?:${hooks.PostToolUse![0]!.matcher})$`);
  for (const [name, hit] of [["Edit", true], ["mcp__Roblox_Studio__multi_edit", true], ["mcp__plugin_oops_oops__oops_undo", true], ["mcp__plugin_oops_oops__oops_timeline", false], ["Read", false], ["mcp__plugin_playermind_playermind__playermind_autopilot", false]] as const) assert.equal(matcher.test(name), hit, name);
  // A hosted session refuses to start a skill that brings hooks of its own.
  for (const name of await fs.readdir(path.join(REPO, "skills"))) assert.doesNotMatch((await fs.readFile(path.join(REPO, "skills", name, "SKILL.md"), "utf8")).split("\n---")[0]!, /^hooks:/m, name);
  const s = await setup(t);
  await s.auto({ look: "never" });
  // The folder has no Hud, so a rehearsal would rightly complain first.
  await write(s.root, ".playermind/config.json", JSON.stringify({ version: 1, rehearsal: "off" }));
  await s.edit();
  const send = (env: object) => spawnSync(process.execPath, [path.join(REPO, "dist/autopilot/hook.js")], { input: JSON.stringify({ hook_event_name: "Stop", stop_hook_active: false }), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: s.root, ...env } });
  // This computer has no Studio, so the real script must let Claude finish.
  for (const env of [{ PLAYERMIND_STUDIO: "off" }, { PLAYERMIND_AUTOPILOT: "off" }]) { const r = send(env); assert.equal(r.status, 0); assert.equal(r.stdout, ""); }
});
