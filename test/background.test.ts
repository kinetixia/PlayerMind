// The game is played apart from the hooks: nobody waits for it after an edit, and nothing gets lost.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { owe, owed, settled } from "../src/sim/background.js";
import { codeOf, rehearse } from "../src/sim/index.js";
import { readWorld } from "../src/sim/place.js";
import { Workspace } from "../src/workspace.js";
import { REPO, write } from "./helpers.js";

const FILE = "server/Main.server.luau", HOOK = path.join(REPO, "dist/autopilot/hook.js");
async function game(t: TestContext, code: string) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "pm-apart-")));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 5 }));
  await write(root, "default.project.json", JSON.stringify({ name: "g", tree: { $className: "DataModel", ServerScriptService: { $path: "server" } } }));
  await write(root, FILE, code);
  return root;
}
const hook = (root: string, name: string) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: name, session_id: "s", tool_name: "Edit", tool_input: { file_path: FILE } }), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  assert.equal(r.status, 0, r.stderr);
  const o = r.stdout ? JSON.parse(r.stdout) : {};
  return String(o.reason ?? o.hookSpecificOutput?.additionalContext ?? "");
};
/** Work that keeps the simulator busy for longer than a hook waits. */
const BUSY = `game:GetService("RunService").Heartbeat:Connect(function() for i = 1, 20000 do end end)\n`;

test("an edit doesn't wait for a slow run, and what it broke is told before Claude finishes", async (t) => {
  const root = await game(t, "local a = 1\n");
  await new Workspace(root).init();
  assert.equal(hook(root, "PreToolUse"), "");
  await write(root, FILE, BUSY + "local shop = nil\nprint(shop.price)\n");
  const said = hook(root, "PostToolUse");
  assert.match(said, /played in the background/);
  assert.match(said, /doesn't count the run yet/);
  const late = hook(root, "Stop");
  assert.match(late, /certain high script error, line 3 of the edited file/);
  assert.match(late, /1 serious problem/);
  assert.equal(hook(root, "Stop"), "", "Said once");
});
test("a quick run is told right after the edit", async (t) => {
  const root = await game(t, "local a = 1\n");
  await new Workspace(root).init();
  hook(root, "PreToolUse");
  await write(root, FILE, "local shop = nil\nprint(shop.price)\n");
  // On a loaded machine the answer may come one step later. It must come.
  assert.match(hook(root, "PostToolUse") + hook(root, "Stop"), /certain high script error, line 2 of the edited file/);
});
test("nobody waits for a process that died, and only a real folder is used", async (t) => {
  const root = await game(t, "local a = 1\n"), dir = path.join(root, ".playermind", "background"), code = codeOf(await readWorld(root));
  await fs.mkdir(dir, { recursive: true });
  const pid = spawnSync(process.execPath, ["-e", ""]).pid;
  await fs.writeFile(path.join(dir, "after"), `${code} ${pid}`);
  assert.equal(await settled(root, ".playermind", ".rocore", "0123456789ab", 5000), true);
  await fs.writeFile(path.join(dir, "after"), `${code} ${process.pid}`);
  assert.equal(await settled(root, ".playermind", ".rocore", "0123456789ab", 0), false);
  await owe(root, ".playermind", "0123456789ab", { files: ["a"], open: true });
  assert.deepEqual(await owed(root, ".playermind", "0123456789ab"), { files: ["a"], open: true });
  await fs.writeFile(path.join(dir, "owed-0123456789ab.json"), `{"files":"all","open":1}`);
  assert.deepEqual(await owed(root, ".playermind", "0123456789ab"), { files: [], open: false });
  const elsewhere = await fs.mkdtemp(path.join(os.tmpdir(), "pm-elsewhere-"));
  t.after(() => fs.rm(elsewhere, { recursive: true, force: true }));
  await fs.rm(dir, { recursive: true });
  await fs.symlink(elsewhere, dir, "junction");
  await assert.rejects(owe(root, ".playermind", "0123456789ab", { files: [], open: false }), /real folders/);
  assert.deepEqual(await fs.readdir(elsewhere), []);
});
test("a run that was cut short is not reused by someone who has more time", async (t) => {
  const root = await game(t, BUSY.replace("20000", "60000"));
  await fs.mkdir(path.join(root, ".playermind"));
  const first = await rehearse(root, ".playermind", ".rocore", { seconds: 1 });
  assert.ok(first?.raw.timeout);
  assert.equal((await rehearse(root, ".playermind", ".rocore", { seconds: 1 }))?.reused, true);
  assert.equal((await rehearse(root, ".playermind", ".rocore", { saved: true }))?.reused, true);
  assert.equal((await rehearse(root, ".playermind", ".rocore", { seconds: 2 }))?.reused, false);
});
