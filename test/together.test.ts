// Next to Kinetixia's other plugins: undos from oops, big maps, and games that are not for Roblox.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { readPlaceFile, readWorld } from "../src/sim/place.js";
import { handle } from "../src/mcp/server.js";
import { otherGame } from "../src/util/other-game.js";
import { undone } from "../src/util/undone.js";
import { Workspace } from "../src/workspace.js";
import { REPO, write } from "./helpers.js";

const FILE = "server/Main.server.luau", HOOK = path.join(REPO, "dist/autopilot/hook.js"), UNDO = "mcp__plugin_oops_oops__oops_undo";
async function game(t: TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "pm-together-")));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 5 }));
  await write(root, "default.project.json", JSON.stringify({ name: "g", tree: { $className: "DataModel", ServerScriptService: { $path: "server" }, Workspace: { City: { $path: "map/City.rbxmx" } } } }));
  await write(root, FILE, "local a = 1\n");
  return root;
}
const hook = (root: string, name: string, extra: object = { tool_name: "Edit", tool_input: { file_path: FILE } }) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: name, session_id: "s", ...extra }), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  assert.equal(r.status, 0, r.stderr);
  const o = r.stdout ? JSON.parse(r.stdout) : {};
  return String(o.reason ?? o.hookSpecificOutput?.additionalContext ?? "");
};
const answer = (text: string) => ({ tool_name: UNDO, tool_input: { steps: [2] }, tool_response: [{ type: "text", text }] });

test("a problem that an undo brings back is told like one from an edit", async (t) => {
  const root = await game(t), BROKEN = "local shop = nil\nprint(shop.price)\n";
  await new Workspace(root).init();
  hook(root, "PreToolUse");
  await write(root, FILE, BROKEN);
  assert.match(hook(root, "PostToolUse") + hook(root, "Stop"), /script error/);
  hook(root, "PreToolUse");
  await write(root, FILE, "local a = 2\n");
  assert.match(hook(root, "PostToolUse") + hook(root, "Stop"), /1 earlier problem is gone|^(?!.*script error)/s);
  const undo = answer(`Undone: step 2 (Edit ${FILE}).\n- ${FILE}: put back\nChecked on disk: 1 of 1 files match.`);
  hook(root, "PreToolUse", { tool_name: UNDO, tool_input: { steps: [2] } });
  await write(root, FILE, BROKEN);
  const said = hook(root, "PostToolUse", undo) + hook(root, "Stop");
  assert.match(said, /certain high script error, line 2 of the edited file/);
  assert.match(said, /1 serious problem/);
});

test("only the files that oops says it wrote count", async (t) => {
  const root = await game(t), at = (...names: string[]) => names.map((n) => path.join(root, n));
  assert.deepEqual(undone(answer("Undone: step 1 (a: b).\n- a.luau: put back\n- b/c.luau: removed\nand 3 more\n- d.luau: put back"), root), at("a.luau", "b/c.luau"));
  assert.deepEqual(undone({ ...answer(""), tool_name: "mcp__oops__oops_restore", tool_response: { content: [{ type: "text", text: "The files are back as they were before step 2 (x):\n- a.luau: put back" }] } }, root), at("a.luau"));
  for (const text of ["Preview, nothing was changed. Undoing step 1 (x) would touch:\n- a.luau: put back", "Nothing was undone. One file is in the way:\n- a.luau: changed later", ""]) assert.deepEqual(undone(answer(text), root), []);
  assert.deepEqual(undone({ ...answer("Undone: step 1 (x).\n- a.luau: put back"), tool_input: { project: "/other" } }, root), []);
  assert.deepEqual(undone({ ...answer("Undone: step 1 (x).\n- a.luau: put back"), tool_name: "mcp__other__undo" }, root), []);
  // Claude was started in a folder of a bigger repository, and oops counts from its top.
  await fs.mkdir(path.join(root, ".git"));
  assert.deepEqual(undone(answer("Undone: step 1 (x).\n- server/a.luau: put back"), path.join(root, "server")), at("server/a.luau"));
  await new Workspace(root).init();
  assert.equal(hook(root, "PostToolUse", answer("Undone: step 1 (x).\n- ../../etc/passwd.luau: put back")), "", "Files outside are nobody's business here");
  assert.equal(hook(root, "PostToolUse", { tool_name: "Write", tool_input: { file_path: ".cobblecat/cards.json" } }), "", "Map data is not the game");
});

test("a big map is kept after the first look, and a new version of it is read", async (t) => {
  const root = await game(t), file = path.join(root, "map/City.rbxmx");
  const part = '<Item class="Part" referent="R$"><Properties><string name="Name">Wall</string><bool name="Anchored">true</bool><BinaryString name="Tags">U21pdGhSb2Fk</BinaryString></Properties></Item>';
  const city = (n: number, name: string) => `<roblox version="4"><Item class="Model" referent="A"><Properties><string name="Name">${name}</string></Properties>${Array.from({ length: n }, (_, i) => part.replace("$", String(i))).join("")}</Item></roblox>`;
  await write(root, "map/City.rbxmx", city(8000, "One"));
  const first = await readPlaceFile(file), again = await readPlaceFile(file);
  assert.notEqual(first, again);
  assert.deepEqual(again, first);
  assert.deepEqual(again.roots[0]!.k![0]!.t, ["SmithRoad"]);
  const a = await readWorld(root), b = await readWorld(root);
  assert.equal(a.instances, 8004);
  assert.deepEqual(b, a, "Looking at the game once more finds the same game");
  await write(root, "map/City.rbxmx", city(8000, "Two"));
  assert.equal((await readPlaceFile(file)).roots[0]!.n, "Two");
});

test("in a three.js game playermind steps aside, and next to a Roblox game it does not", async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "pm-web-")));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 5 }));
  assert.equal(await otherGame(root), undefined, "An empty folder can still become a Roblox game");
  await write(root, "package.json", JSON.stringify({ dependencies: { three: "^0.188.0" } }));
  await write(root, "public/map/Street-places.json", "{}");
  const ask = async (method: string, params: object = {}) => JSON.stringify(await handle({ jsonrpc: "2.0", id: 1, method, params } as never, root));
  assert.match(await ask("initialize"), /three\.js game, not a Roblox one/);
  assert.equal((await ask("tools/list")).match(/"inputSchema"/g)!.length, 1);
  assert.match(await ask("tools/call", { name: "playermind_init", arguments: {} }), /three\.js game, not a Roblox one/);
  assert.deepEqual((await fs.readdir(root)).sort(), ["package.json", "public"], "Nothing is written there");
  await write(root, "game/default.project.json", "{}");
  assert.equal(await otherGame(root), undefined);
  assert.ok((await ask("tools/list")).match(/"inputSchema"/g)!.length > 20);
  await fs.rm(path.join(root, "game"), { recursive: true });
  await write(root, "package.json", JSON.stringify({ dependencies: { three: "1" }, devDependencies: { "@rbxts/types": "1" } }));
  assert.equal(await otherGame(root), undefined, "roblox-ts");
  await fs.rm(path.join(root, "package.json"));
  await write(root, "project.godot", "");
  assert.equal(await otherGame(root), "Godot");
});
