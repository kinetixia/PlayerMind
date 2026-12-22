// What stays behind after a crash, and what several sessions in one project share.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterPlay, beforePlay, openProblems } from "../src/autopilot/play.js";
import { allowPlaytest, playtestAllowed, revokePlaytest, trustFilePath } from "../src/checks/trust.js";
import { writeJsonAtomic } from "../src/util/fsSafe.js";
import { LockError, withLock } from "../src/util/lock.js";
import { Workspace } from "../src/workspace.js";
import { write } from "./helpers.js";

async function folder(t: TestContext) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pm-lock-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}
/** The id of a process that has ended. */
const ended = () => spawnSync(process.execPath, ["-e", ""]).pid;
async function leave(lock: string, text: string, age: number) {
  await fs.writeFile(lock, text);
  const at = new Date(Date.now() - age);
  await fs.utimes(lock, at, at);
}

test("a lock left behind by a crash is taken over, a held one is respected", async (t) => {
  const dir = await folder(t), lock = path.join(dir, "a.lock");
  for (const [text, age] of [[String(ended()), 5000], [`${ended()} mark`, 5000], ["", 5000], [String(process.pid), 11 * 60_000]] as const) {
    await leave(lock, text, age);
    assert.equal(await withLock(lock, "busy", async () => 7), 7, JSON.stringify([text, age]));
    assert.deepEqual(await fs.readdir(dir), []);
  }
  await leave(lock, String(process.pid), 5000);
  await assert.rejects(withLock(lock, "busy", async () => 7), (e) => e instanceof LockError && e.message === "busy");
  assert.equal(await fs.readFile(lock, "utf8"), String(process.pid), "Somebody else's lock stays");
});

test("a lock is released after an error, and one that vanished doesn't spoil the work", async (t) => {
  const dir = await folder(t), lock = path.join(dir, "a.lock");
  await assert.rejects(withLock(lock, "busy", async () => { throw new Error("inside"); }), /inside/);
  assert.deepEqual(await fs.readdir(dir), []);
  assert.equal(await withLock(lock, "busy", async () => { await fs.rm(lock); return 1; }), 1);
  await withLock(lock, "busy", async () => { await fs.writeFile(lock, "next"); });
  assert.equal(await fs.readFile(lock, "utf8"), "next", "The lock of the next owner stays");
});

test("many processes that find the same dead lock still work one at a time", async (t) => {
  const dir = await folder(t), lock = path.join(dir, "a.lock"), counter = path.join(dir, "n");
  await fs.writeFile(counter, "0");
  await leave(lock, String(ended()), 5000);
  const code = `import { promises as fs } from "node:fs";
    const { withLock } = await import(process.argv[1]);
    for (let i = 0; i < 10; i++) await withLock(process.argv[2], "busy", async () => {
      const n = Number(await fs.readFile(process.argv[3], "utf8"));
      await new Promise((r) => setTimeout(r, 2));
      await fs.writeFile(process.argv[3], String(n + 1));
    });`;
  const ends = await Promise.all(Array.from({ length: 6 }, () => new Promise((resolve) => {
    spawn(process.execPath, ["--input-type=module", "-e", code, new URL("../src/util/lock.js", import.meta.url).href, lock, counter], { stdio: "inherit" }).on("close", resolve);
  })));
  assert.deepEqual(ends, [0, 0, 0, 0, 0, 0]);
  assert.equal(await fs.readFile(counter, "utf8"), "60");
});

test("consent can still be given and taken back after a crash", async (t) => {
  const root = await folder(t), lock = trustFilePath() + ".lock";
  await fs.mkdir(path.dirname(lock), { recursive: true });
  await leave(lock, String(ended()), 5000);
  await allowPlaytest(root, "place");
  assert.equal(await playtestAllowed(root, "place"), true);
  await leave(lock, String(ended()), 5000);
  assert.equal(await revokePlaytest(root), true);
  assert.equal(await playtestAllowed(root, "place"), false);
});

test("a file that is briefly held by another program is still replaced", async (t) => {
  const dir = await folder(t), file = path.join(dir, "a.json"), rename = fs.rename;
  let left = 3, code = "EPERM";
  const mock = t.mock.method(fs, "rename", async (a: string, b: string) => {
    if (left-- > 0) throw Object.assign(new Error("held"), { code });
    return rename(a, b);
  });
  await writeJsonAtomic(file, { n: 1 });
  assert.equal(await fs.readFile(file, "utf8"), '{\n  "n": 1\n}\n');
  left = Infinity;
  await assert.rejects(writeJsonAtomic(file, { n: 2 }), /held/);
  code = "ENOSPC";
  const before = mock.mock.callCount();
  await assert.rejects(writeJsonAtomic(file, { n: 2 }), /held/);
  assert.equal(mock.mock.callCount(), before + 1, "Other errors are not repeated");
  assert.deepEqual(await fs.readdir(dir), ["a.json"], "No temporary file stays");
});

const FILE = "src/server/Extra.server.luau", BAD = 'error("broken by this edit")\n';
async function game(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pm-sessions-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await write(root, "default.project.json", JSON.stringify({ name: "g", tree: { $className: "DataModel", ServerScriptService: { Server: { $path: "src/server" } } } }, null, 1));
  await write(root, "src/server/Main.server.luau", 'game.Players.PlayerAdded:Connect(function(player) print(player.Name) end)\n');
  const ws = new Workspace(root);
  await ws.init();
  return { root, ws, watches: async () => (await fs.readdir(ws.p())).filter((n) => n.startsWith("watch")).sort() };
}

test("two sessions in one project keep their own starting point", async (t) => {
  const { root, ws, watches } = await game(t);
  await beforePlay(ws, "one");
  await write(root, FILE, BAD);
  assert.match((await afterPlay(ws, "one", FILE))!, /New since the start of this session: .*script error/);
  // The second one starts when the error is already there.
  await beforePlay(ws, "two");
  assert.equal((await watches()).length, 2);
  await write(root, "src/server/Other.server.luau", "print(1)\n");
  assert.equal(await afterPlay(ws, "two", "src/server/Other.server.luau"), undefined);
  assert.equal(await openProblems(ws, "two"), undefined, "Not its error");
  // A third one started before the error and is not blamed for it, unless it edits that script.
  await write(root, FILE, "print(1)\n");
  await beforePlay(ws, "three");
  await write(root, FILE, BAD);
  assert.equal(await afterPlay(ws, "three", "src/server/Other.server.luau"), undefined);
  assert.equal(await openProblems(ws, "three"), undefined);
  assert.match((await afterPlay(ws, "three", FILE))!, /script error/);
  assert.match((await openProblems(ws, "one"))!, /1 serious problem /);
  assert.equal(await openProblems(ws, "one"), undefined, "Asked once");
});

test("a run that failed doesn't clear what earlier edits broke", async (t) => {
  const { root, ws } = await game(t);
  await beforePlay(ws, "one");
  await write(root, FILE, BAD);
  await afterPlay(ws, "one", FILE);
  const project = path.join(root, "default.project.json"), tree = await fs.readFile(project, "utf8");
  await fs.writeFile(project, "{ half written");
  assert.match((await afterPlay(ws, "one", FILE))!, /could not be played after this edit.*1 problem from earlier edits still counts as open/);
  assert.equal(await afterPlay(ws, "one", FILE), undefined, "Said once in a row");
  assert.match((await openProblems(ws, "one"))!, /1 serious problem, and the game could not be played after the last edit/);
  assert.equal(await openProblems(ws, "one"), undefined);
  await fs.writeFile(project, tree);
  await write(root, FILE, "print(1)\n");
  assert.match((await afterPlay(ws, "one", FILE))!, /1 earlier problem is gone/);
  assert.equal(await openProblems(ws, "one"), undefined);
});

test("a session tidies up files of sessions from long ago and touches nothing else", async (t) => {
  const { ws, watches } = await game(t);
  const old = Date.now() - 8 * 86_400_000;
  for (const [name, at] of [["watch.json", old], ["watch-0123456789ab.json", old], ["watch-ba9876543210.json", Date.now()], ["watch-notes.json", old]] as const) {
    await fs.writeFile(ws.p(name), "{}");
    await fs.utimes(ws.p(name), new Date(at), new Date(at));
  }
  await beforePlay(ws, "one");
  const left = await watches();
  assert.ok(left.includes("watch-ba9876543210.json") && left.includes("watch-notes.json"));
  assert.ok(!left.includes("watch.json") && !left.includes("watch-0123456789ab.json"));
  assert.equal(left.length, 3);
});

test("leaks are left to rocore when it watches the same session", async (t) => {
  const { root, ws } = await game(t);
  const leak = 'game:GetService("Players").PlayerAdded:Connect(function(player)\n\tlocal part = Instance.new("Part")\n\tpart.Name = player.Name\n\tpart.Parent = workspace\nend)\n';
  const watched = createHash("sha256").update("one").digest("hex").slice(0, 16);
  await beforePlay(ws, "one");
  await beforePlay(ws, "two");
  await write(root, FILE, leak);
  await write(root, `.rocore/guard/work-${watched}.json`, "{}");
  const both = [await afterPlay(ws, "one", FILE), await afterPlay(ws, "two", FILE)];
  assert.doesNotMatch(both[0] ?? "", /leak/);
  assert.match(both[1] ?? "", /leak/, "The other session has no rocore record");
});
