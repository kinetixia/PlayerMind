import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { ENGINE_VERSION } from "../src/version.js";
import { Updates } from "../src/updates/manager.js";
import { parseManifest, verifyRelease, newer, releaseId, type Manifest } from "../src/updates/manifest.js";
import { sha256 } from "../src/util/hash.js";
import { REPO, fixture } from "./helpers.js";

const [major, minor, patch] = ENGINE_VERSION.split(".").map(Number);
const next = `${major}.${minor}.${patch! + 1}`;
const newerRelease = `${major}.${minor! + 1}.0`;
const installed = async () => parseManifest(await fs.readFile(path.join(REPO, "updates/runtime.json")));

async function laboratory(t: TestContext) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "pm-update-home-"));
  const game = await fixture("simulator");
  t.after(async () => { for (const dir of [home, game]) await fs.rm(dir, { recursive: true, force: true }); });
  const dir = path.join(home, ".playermind-updates", sha256(await fs.realpath(REPO)));
  const files = new Map<string, Buffer>();
  let time = 1700000000000;
  let m: Manifest;
  const requests: string[] = [];
  async function publish(version: string) {
    m = await installed();
    m.version = version;
    for (const file of m.files.filter((f) => ["dist/version.js", "package.json", ".claude-plugin/plugin.json", ".claude-plugin/marketplace.json"].includes(f.path))) {
      const body = await fs.readFile(path.join(REPO, file.path), "utf8");
      const content = Buffer.from(body.replaceAll(ENGINE_VERSION, version));
      file.sha256 = sha256(content);
      file.bytes = content.length;
      files.set(file.path, content);
    }
    files.set("updates/runtime.json", Buffer.from(JSON.stringify(m)));
    return m;
  }
  const load = async (name: string) => {
    requests.push(name);
    const file = files.get(name);
    if (!file) throw new Error("offline fixture does not contain " + name);
    return file;
  };
  await publish(next);
  const env = { ...process.env, HOME: home, USERPROFILE: home, PLAYERMIND_OFFLINE: "1" };
  const cli = (...args: string[]) => execFileSync(process.execPath, [path.join(REPO, "dist/cli.js"), ...args, "--root", game], { env, encoding: "utf8" });
  return { dir, game, env, cli, requests, files, publish, load, advance: () => { time += 86_400_001; },
    manager: new Updates(REPO, dir, load, () => time, false) };
}
type TestContext = import("node:test").TestContext;

test("the published manifest covers the complete plugin runtime and excludes project files", async () => {
  const m = await installed();
  assert.equal(m.version, ENGINE_VERSION);
  assert.ok(m.files.some((f) => f.path === "skills/start/references/updates.md"));
  assert.ok(m.files.every((f) => !/node_modules|\.playermind\/|^test\/|^src\//.test(f.path)));
  await verifyRelease(REPO, m);
});

test("clean runtime excludes graphics and the legacy index reuses just the previous icon", async () => {
  const clean = await installed();
  assert.ok(clean.files.every(f => !f.path.startsWith("assets/") && !f.path.endsWith(".png")));
  const old = JSON.parse(await fs.readFile(path.join(REPO, "updates/stable.json"), "utf8")) as Manifest;
  assert.equal(old.version, clean.version);
  assert.deepEqual(old.files.filter(f => f.path !== "assets/icon.png"), clean.files);
  assert.deepEqual(old.files.filter(f => f.path === "assets/icon.png"), [{"path": "assets/icon.png", "bytes": 17857, "sha256": "209d8bf93d7c2c70f22d5a753d3633c5932be78fc809f5a7dc013ef53a1b707e"}]);
});

test("stable versions compare numerically and malformed, duplicate or unsafe entries fail closed", async () => {
  assert.ok(newer("0.10.0", "0.9.1"));
  assert.equal(newer("1.0.0", "1.0.0"), false);
  for (const value of ["0.9.0-rc", "0.9", "01.0.0", "a.b.c", "0.1.2.3"]) assert.throws(() => newer(value, ENGINE_VERSION));
  const m = await installed();
  const entry = m.files[0]!;
  for (const name of ["dist/../secret.js", "dist\\file.js", "dist/NUL.js", "/dist/test.js", "skills/start/other.md", "dist/CLI.js", "dist/cli.js"]) {
    assert.throws(() => parseManifest(Buffer.from(JSON.stringify({ ...m, files: [...m.files, { ...entry, path: name }] }))));
  }
  assert.throws(() => parseManifest(Buffer.alloc(100_001)));
  assert.throws(() => parseManifest(Buffer.from(JSON.stringify({ ...m, files: m.files.slice(1) }))));
});

test("opt-in is local, daily checks are throttled, unchanged files reused and rollback pauses updates", async (t) => {
  const { manager, requests, advance, publish } = await laboratory(t);
  assert.equal((await manager.run("auto")).enabled, false);
  await manager.run("enable");
  assert.deepEqual(requests, []);
  assert.equal((await manager.run("auto")).version, next);
  assert.equal(requests.length, 5);
  await manager.run("auto");
  assert.equal(requests.length, 5);
  advance();
  await publish(newerRelease);
  assert.equal((await manager.run("auto")).version, newerRelease);
  const restored = await manager.run("rollback");
  assert.equal(restored.version, next);
  assert.equal(restored.enabled, false);
  assert.equal((await manager.run("rollback")).version, ENGINE_VERSION);
  await assert.rejects(manager.run("rollback"), /No earlier/);
});

test("a check never installs, an earlier version never downgrades, offline mode makes zero requests", async (t) => {
  const { manager, requests, publish, dir, load } = await laboratory(t);
  const check = await manager.run("check");
  assert.equal(check.version, ENGINE_VERSION);
  assert.equal(check.available, true);
  assert.equal(requests.length, 1);
  await manager.run("apply");
  await publish("0.7.0");
  assert.equal((await manager.run("apply")).version, next);
  const offline = new Updates(REPO, dir, load, Date.now, true);
  const old = requests.length;
  await offline.run("enable");
  await offline.run("auto");
  await assert.rejects(offline.run("check"), /offline/);
  assert.equal(requests.length, old);
});

test("incomplete or inconsistent downloads leave the active slot and the game intact", async (t) => {
  const { manager, dir, files, publish, game } = await laboratory(t);
  const initial = await manager.run("apply");
  const source = path.join(game, "src/shared/Config.luau");
  const before = await fs.readFile(source);
  const fake = await publish(newerRelease);
  files.set("dist/version.js", Buffer.from("incorrect"));
  await assert.rejects(manager.run("apply"), /preserved/);
  assert.equal((await manager.status()).root, initial.root);
  files.delete("dist/version.js");
  await assert.rejects(manager.run("apply"), /preserved/);
  const bad = await publish(newerRelease);
  bad.version = `${major}.${minor! + 1}.1`;
  files.set("updates/runtime.json", Buffer.from(JSON.stringify(bad)));
  await assert.rejects(manager.run("apply"), /preserved/);
  assert.ok(!(await fs.readdir(dir)).some((name) => name.startsWith(".staging-") || name === releaseId(fake)));
  assert.deepEqual(await fs.readFile(source), before);
  assert.equal((await manager.status()).version, next);
});

test("broken or linked runtime files cannot be activated and a second writer cannot overlap", async (t) => {
  const { manager, dir } = await laboratory(t);
  const active = await manager.run("apply");
  await fs.writeFile(path.join(dir, "writer.lock"), "busy");
  await assert.rejects(manager.run("enable"), /in progress/);
  const file = path.join(active.root, "dist/version.js");
  await fs.appendFile(file, "\n// changed");
  assert.equal((await manager.status()).version, ENGINE_VERSION);
  if (process.platform !== "win32") {
    await fs.unlink(file);
    await fs.symlink(path.join(REPO, "dist/version.js"), file);
    assert.ok((await manager.status()).warnings.length);
  }
});

test("a damaged copy is repaired only after the new download verifies", async (t) => {
  const { manager, dir, files, publish } = await laboratory(t);
  const target = await manager.run("apply");
  const file = path.join(target.root, "dist/version.js");
  await fs.writeFile(file, "damaged");
  files.delete("dist/version.js");
  await assert.rejects(manager.run("apply"), /preserved/);
  assert.equal(await fs.readFile(file, "utf8"), "damaged");
  assert.equal((await manager.status()).version, ENGINE_VERSION);
  await publish(next);
  assert.equal((await manager.run("apply")).version, next);
  const backup = (await fs.readdir(dir)).find((p) => p.startsWith(".damaged-"));
  assert.ok(backup);
  assert.equal(await fs.readFile(path.join(dir, backup, path.basename(target.root), "dist/version.js"), "utf8"), "damaged");
  await publish(newerRelease);
  await manager.run("apply");
  await fs.appendFile(file, "damage");
  assert.equal((await manager.run("rollback")).version, ENGINE_VERSION);
  assert.equal((await manager.status()).enabled, false);
});

test("the actual CLI and stdio server boot from a verified newer slot and roll back offline", async (t) => {
  const { manager, cli, game, env } = await laboratory(t);
  await manager.run("apply");
  assert.equal(JSON.parse(cli("updates", "status", "--json")).version, next);
  cli("init");
  const status = cli("status");
  assert.ok(status.includes("PlayerMind " + next), status);
  const req = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + "\n";
  const response = execFileSync(process.execPath, [path.join(REPO, "dist/mcp/server.js"), "--root", game], { env, input: req, encoding: "utf8", timeout: 5000 });
  assert.equal(JSON.parse(response).result.serverInfo.version, next);
  cli("updates", "rollback");
  assert.ok(cli("status").includes("PlayerMind " + ENGINE_VERSION));
});

test("launchers check the fixed HTTPS channel on demand and activate only on the next MCP start", async (t) => {
  const { dir, game, env, cli, files } = await laboratory(t);
  const home = path.dirname(path.dirname(dir));
  const loader = path.join(home, "mock-release.mjs");
  const calls = path.join(home, "calls.txt");
  const replies = Object.fromEntries([...files].map(([key, value]) => [key, value.toString("base64")]));
  // Replace the built-in transport before importing the compiled entry point.
  // This child never opens a socket, even for an unexpected URL.
  await fs.writeFile(loader, `
    import https from "node:https";
    import { EventEmitter } from "node:events";
    import { Readable } from "node:stream";
    import { appendFileSync } from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const files = ${JSON.stringify(replies)};
    const origin = "https://raw.githubusercontent.com/kinetixia/PlayerMind/main/";
    https.get = (url, opts, callback) => {
      if (!url.startsWith(origin) || opts.rejectUnauthorized !== true || !opts.signal) throw Error("unexpected channel");
      const name = url.slice(origin.length);
      appendFileSync(${JSON.stringify(calls)}, name + "\\n");
      const bytes = Buffer.from(files[name], "base64");
      const res = Object.assign(Readable.from([bytes]), {statusCode: 200, complete: true, headers: {}});
      queueMicrotask(() => callback(res));
      return new EventEmitter();
    };
    syncBuiltinESMExports();
  `);
  cli("init");
  cli("updates", "enable");
  const input = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + "\n";
  const invoke = (file: string, ...args: string[]) => execFileSync(process.execPath, ["--import", pathToFileURL(loader).href,
    path.join(REPO, "dist", file), ...args, "--root", game], {
    env: { ...env, PLAYERMIND_OFFLINE: "0" }, input, encoding: "utf8", timeout: 10000,
  });
  assert.equal(JSON.parse(invoke("mcp/server.js")).result.serverInfo.version, ENGINE_VERSION);
  assert.equal(JSON.parse(invoke("mcp/server.js")).result.serverInfo.version, next);
  assert.ok(invoke("cli.js", "status").includes("PlayerMind " + next));
  assert.equal((await fs.readFile(calls, "utf8")).trim().split("\n").length, 5);
  cli("updates", "rollback");
  cli("updates", "enable");
  assert.ok(invoke("cli.js", "status").includes("PlayerMind " + next));
  assert.equal((await fs.readFile(calls, "utf8")).trim().split("\n").length, 6);
});

test("incomplete releases with matching file hashes are not activated", async (t) => {
  const { manager, publish, files } = await laboratory(t);
  const m = await publish(next);
  m.files = m.files.filter((f) => f.path !== "dist/engine.js");
  files.set("updates/runtime.json", Buffer.from(JSON.stringify(m)));
  await assert.rejects(manager.run("apply"), /preserved/);
  assert.equal((await manager.status()).version, ENGINE_VERSION);
});

test("failed automatic checks retain the installation and wait one day before retrying", async (t) => {
  const { manager, files, requests, advance, publish } = await laboratory(t);
  await manager.run("enable");
  files.delete("updates/runtime.json");
  await assert.rejects(manager.run("auto"), /preserved/);
  await publish(next);
  const unchanged = await manager.run("auto");
  assert.equal(unchanged.failed, true);
  assert.equal(requests.length, 1);
  advance();
  assert.equal((await manager.run("auto")).version, next);
});

test("managed updates reject extra root files and a linked assets directory", async (t) => {
  const { manager } = await laboratory(t);
  const target = await manager.run("apply");
  const extra = path.join(target.root, "extra.json");
  await fs.writeFile(extra, "{}");
  assert.equal((await manager.status()).version, ENGINE_VERSION);
  await fs.unlink(extra);
  assert.equal((await manager.status()).version, next);
  if (process.platform !== "win32") {
    const assets = path.join(target.root, "assets");
    await fs.mkdir(path.join(manager.directory, "moved-assets"));
    await fs.symlink(path.join(manager.directory, "moved-assets"), assets, "dir");
    assert.equal((await manager.status()).version, ENGINE_VERSION);
  }
});

test("inconsistent launch arguments fail even if the manifest matches the files", async (t) => {
  const { manager, publish, files } = await laboratory(t);
  const manifest = await publish(next);
  const name = ".claude-plugin/plugin.json";
  const plugin = JSON.parse(files.get(name)!.toString());
  plugin.mcpServers.playermind.args.push("--extra");
  const content = Buffer.from(JSON.stringify(plugin));
  files.set(name, content);
  const entry = manifest.files.find((f) => f.path === name)!;
  entry.bytes = content.length;
  entry.sha256 = sha256(content);
  files.set("updates/runtime.json", Buffer.from(JSON.stringify(manifest)));
  await assert.rejects(manager.run("apply"), /preserved/);
  assert.equal((await manager.status()).version, ENGINE_VERSION);
});
