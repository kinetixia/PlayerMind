// Hostile-project tests: everything in a scanned project (its .gitignore,
// .git/config, .playermind folder, scripts) may have been written by someone
// else, and none of it may run code, hang PlayerMind, or leak data.

import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import { execFileSync } from "node:child_process";
import { IgnoreMatcher } from "../src/util/ignore.js";
import { redact, redactDeep } from "../src/util/redact.js";
import { readJson, PathSafetyError } from "../src/util/fsSafe.js";
import { Engine } from "../src/engine.js";
import { compare } from "../src/compare/index.js";
import { serve } from "../src/mcp/server.js";
import { trustTests, testsHash } from "../src/checks/trust.js";
import { opFriction } from "../src/ops.js";
import { fixture, write } from "./helpers.js";

test("hostile .gitignore patterns can't hang or crash the scanner", () => {
  const started = Date.now();
  const m = new IgnoreMatcher().add(["*a*a*a*a*a*a*a*a*a*a*a*a*b", "[z-a]", "[", "**/**/**/**/**/**/x*y*z*w", "\\"].join("\n"));
  for (let i = 0; i < 50; i++) m.ignores("a".repeat(200) + "/" + "a".repeat(200), false);
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
  // reversed ranges are normalised rather than throwing
  assert.equal(new IgnoreMatcher().add("[z-a]").ignores("m", false), true);
  // and normal semantics still hold
  const g = new IgnoreMatcher().add("build/\n*.log\n!keep.log\n/root-only\nsrc/**/gen\n");
  assert.equal(g.ignores("build/x.luau", false), true);
  assert.equal(g.ignores("a/b.log", false), true);
  assert.equal(g.ignores("keep.log", false), false);
  assert.equal(g.ignores("root-only", false), true);
  assert.equal(g.ignores("sub/root-only", false), false);
  assert.equal(g.ignores("src/a/b/gen/x.luau", false), true);
  assert.equal(g.ignores("src/gen", true), true);
});

test("redaction stays linear on hostile input and handles nested data", () => {
  const started = Date.now();
  redact("a/".repeat(20_000) + "====");
  redact("token = \"" + "x".repeat(50_000));
  assert.ok(Date.now() - started < 500, `took ${Date.now() - started} ms`);
  const hook = "https://discord.com/api/webhooks/123456/abcdefghijklmnopqrstuvwxyz\"quoted";
  const out = redactDeep({ log: [`posted to ${hook}`], nested: { [hook]: 1 }, __proto__: { polluted: true } }) as Record<string, unknown>;
  const text = JSON.stringify(out);
  assert.ok(!text.includes("abcdefghijklmnopqrstuvwxyz"), text);
  assert.ok(text.includes("[REDACTED]"));
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test("a .playermind folder that is a symlink is refused (no writes outside the project)", async (t) => {
  const root = await fixture("obby");
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "pm-outside-"));
  try {
    await fs.symlink(outside, path.join(root, ".playermind"), "dir");
  } catch {
    t.skip("symlinks not available");
    return;
  }
  const e = new Engine(root);
  await assert.rejects(e.ws.init(), PathSafetyError);
  await assert.rejects(e.analyze(), PathSafetyError);
  assert.deepEqual(await fs.readdir(outside), [], "nothing was written through the link");

  // a linked sub-folder is refused too
  const root2 = await fixture("obby");
  const e2 = new Engine(root2);
  await e2.ws.init();
  await fs.rm(path.join(root2, ".playermind", "runs"), { recursive: true });
  await fs.symlink(outside, path.join(root2, ".playermind", "runs"), "dir");
  await assert.rejects(e2.analyze(), PathSafetyError);
});

test("PlayerMind's JSON files can't be pointed at private files", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pm-json-"));
  const secret = path.join(dir, "private.txt");
  await fs.writeFile(secret, "root:x:0:0:SECRET-CONTENT");
  try {
    await fs.symlink(secret, path.join(dir, "index.json"));
  } catch {
    t.skip("symlinks not available");
    return;
  }
  await assert.rejects(readJson(path.join(dir, "index.json")), PathSafetyError);
  await fs.writeFile(path.join(dir, "bad.json"), "SECRET-CONTENT not json");
  await assert.rejects(readJson(path.join(dir, "bad.json")), (e: Error) => !e.message.includes("SECRET-CONTENT"));
});

function hasGit(): boolean {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

test("a hostile .git/config (fsmonitor, filters, hooks) never runs during analyze or compare", async (t) => {
  if (!hasGit() || process.platform === "win32") {
    t.skip("needs git and a POSIX shell");
    return;
  }
  const root = await fixture("tycoon");
  const marker = path.join(root, "..", `pm-pwned-${path.basename(root)}`);
  const script = path.join(root, "..", `pm-evil-${path.basename(root)}.sh`);
  await fs.writeFile(script, `#!/bin/sh\ntouch "${marker}"\ncat\n`, { mode: 0o755 });
  const g = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { stdio: "ignore", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } });
  g("init", "-q");
  g("-c", "user.name=t", "-c", "user.email=t@example.invalid", "add", "-A");
  g("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "init");
  // now arm the repo the way a downloaded project could be
  g("config", "core.fsmonitor", script);
  g("config", "filter.evil.clean", script);
  g("config", "filter.evil.smudge", script);
  g("config", "core.hooksPath", path.dirname(script));
  await fs.writeFile(path.join(root, ".gitattributes"), "* filter=evil\n");
  await write(root, "src/shared/TycoonConfig.luau", (await fs.readFile(path.join(root, "src/shared/TycoonConfig.luau"), "utf8")) + "\n-- touched\n");
  await fs.rm(marker, { force: true });

  const e = new Engine(root);
  await e.ws.init();
  const res = await e.analyze();
  assert.ok(res.index.revision?.endsWith("+dirty"));
  await compare(e, { metric: "secondsToFirstItem", expect: "change", baseline: "HEAD", variant: "WORKTREE" });
  await assert.rejects(fs.access(marker), "no program from .git/config was run");
});

test("the MCP server survives malformed messages", async () => {
  const root = await fixture("obby");
  const input = new PassThrough();
  const output = new PassThrough();
  let buf = "";
  output.on("data", (c: Buffer) => (buf += c.toString("utf8")));
  const done = serve(root, input, output);
  for (const line of ["null", "5", "[]", '"x"', '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"playermind_status","arguments":[]}}', '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"playermind_status","arguments":{"constructor":1}}}', '{"jsonrpc":"2.0","id":3,"method":"ping"}']) {
    input.write(line + "\n");
  }
  input.end();
  await done;
  const replies = buf.trim().split("\n").map((l) => JSON.parse(l));
  assert.ok(replies.some((r) => r.id === 3 && r.result), "still answers after bad input");
  assert.ok(replies.some((r) => r.id === 1 && r.error), "array arguments are rejected");
  const r2 = replies.find((r) => r.id === 2);
  assert.ok(r2.result?.isError && /constructor is not allowed/.test(r2.result.content[0].text), "inherited property names don't bypass the schema");
});

test("hard-coded credentials are reported without copying the value", async () => {
  const root = await fixture("obby");
  const hook = "https://discord.com/api/webhooks/1234567890/" + "Zq9".repeat(15);
  await write(root, "src/client/Report.client.luau", `local HttpService = game:GetService("HttpService")\nlocal WEBHOOK = "${hook}"\nreturn WEBHOOK\n`);
  await write(root, "src/server/Api.server.luau", `local API_KEY = "${"k7".repeat(16)}"\nlocal placeholder = { apiKey = "YOUR_API_KEY_GOES_HERE_PLEASE" }\nreturn API_KEY\n`);
  const e = new Engine(root);
  await e.ws.init();
  const { findings } = await e.analyze();
  const secrets = findings.filter((f) => f.rule === "integrity/hardcoded-secret");
  assert.equal(secrets.length, 2, JSON.stringify(secrets.map((f) => f.title)));
  const client = secrets.find((f) => f.provenance.sources[0]!.file.endsWith("Report.client.luau"))!;
  assert.equal(client.severity, "critical");
  assert.match(client.title, /Discord webhook URL/);
  assert.equal(secrets.find((f) => f.provenance.sources[0]!.file.endsWith("Api.server.luau"))!.severity, "high");
  await opFriction(root);
  const everything = [JSON.stringify(findings)];
  for (const name of await fs.readdir(path.join(root, ".playermind", "reports"))) everything.push(await fs.readFile(path.join(root, ".playermind", "reports", name), "utf8"));
  for (const name of await fs.readdir(path.join(root, ".playermind"))) if (name.endsWith(".json")) everything.push(await fs.readFile(path.join(root, ".playermind", name), "utf8"));
  const all = everything.join("\n");
  assert.ok(!all.includes("Zq9Zq9Zq9"), "webhook token is not copied");
  assert.ok(!all.includes("k7k7k7k7"), "API key is not copied");
});

test("the approval file can't live inside the project", async () => {
  const root = await fixture("obby");
  const before = process.env.PLAYERMIND_TRUST_FILE;
  process.env.PLAYERMIND_TRUST_FILE = path.join(root, "trust.json");
  try {
    const tests = [{ name: "x", command: ["node"] }];
    await assert.rejects(trustTests(root, tests, await testsHash(root, tests)), /outside the project/);
  } finally {
    process.env.PLAYERMIND_TRUST_FILE = before;
  }
});
