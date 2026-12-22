import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { TOOLS, validate } from "../src/mcp/tools.js";
import { handle } from "../src/mcp/server.js";
import { main } from "../src/cli.js";
import { REPO, fixture } from "./helpers.js";

test("plugin manifest, marketplace and MCP entry point are consistent", async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(REPO, ".claude-plugin", "plugin.json"), "utf8"));
  assert.match(manifest.name, /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
  assert.equal(manifest.name, "playermind");
  const server = manifest.mcpServers.playermind;
  assert.equal(server.command, "node");
  const entry = server.args[0].replace("${CLAUDE_PLUGIN_ROOT}", REPO);
  await fs.access(entry);
  assert.equal(manifest.icon, undefined);
  const market = JSON.parse(await fs.readFile(path.join(REPO, ".claude-plugin", "marketplace.json"), "utf8"));
  assert.equal(market.plugins[0].name, manifest.name);
  assert.equal(market.plugins[0].version, manifest.version);
  const pkg = JSON.parse(await fs.readFile(path.join(REPO, "package.json"), "utf8"));
  assert.equal(pkg.version, manifest.version);
  assert.deepEqual(pkg.dependencies ?? {}, {}, "no runtime dependencies");
});

test("every skill has valid frontmatter and only references real tools", async () => {
  const dir = path.join(REPO, "skills");
  const names = (await fs.readdir(dir)).sort();
  assert.deepEqual(names, ["autopilot", "economy", "experiment", "lab-rules", "play", "security", "senses", "start", "verify"]);
  const toolNames = new Set(TOOLS.map((t) => t.name));
  // A command named in any text the creator can see has to exist, with its topic.
  const topics = new Map<string, string[]>();
  for (const n of names) topics.set(n, (await fs.readdir(path.join(dir, n, "references")).catch(() => [] as string[])).map((f) => f.replace(/\.md$/, "")));
  const texts = (await fs.readdir(REPO, { recursive: true })).filter((f) => /^(src|skills|docs)[\\/].*\.(ts|md)$|^[A-Z]+\.md$/.test(f) && !/^(CHANGELOG|AUDIT)/.test(f));
  assert.ok(texts.length > 100);
  for (const f of texts) for (const m of (await fs.readFile(path.join(REPO, f), "utf8")).matchAll(/\/playermind:([a-z-]+)/g)) assert.ok(topics.has(m[1]!), `${f}: /playermind:${m[1]} does not exist`);
  for (const [n, list] of topics) if (n !== "lab-rules") {
    const main = await fs.readFile(path.join(dir, n, "SKILL.md"), "utf8");
    for (const topic of list) {
      assert.ok(main.includes("`references/" + topic + ".md`"), `${n} never points to ${topic}`);
      const text = await fs.readFile(path.join(dir, n, "references", topic + ".md"), "utf8");
      for (const m of text.matchAll(/`(playermind_\w+)`/g)) assert.ok(toolNames.has(m[1]!), `${n}/${topic}: unknown tool ${m[1]}`);
      for (const m of text.matchAll(/`(\.\.\/\.\.\/lab-rules\/[\w/.-]+)`/g)) await fs.access(path.join(dir, n, "references", m[1]!));
    }
  }
  for (const n of names) {
    const text = await fs.readFile(path.join(dir, n, "SKILL.md"), "utf8");
    const fm = /^---\n([\s\S]*?)\n---\n/.exec(text);
    assert.ok(fm, `${n}: frontmatter`);
    assert.match(fm![1]!, new RegExp(`^name: ${n}$`, "m"));
    assert.match(fm![1]!, /^description: .{20,}/m);
    for (const m of text.matchAll(/mcp__plugin_playermind_playermind__(\w+)/g)) assert.ok(toolNames.has(m[1]!), `${n}: unknown tool ${m[1]}`);
    for (const m of text.matchAll(/`(playermind_\w+)`/g)) assert.ok(toolNames.has(m[1]!), `${n}: unknown tool ${m[1]}`);
    for (const m of text.matchAll(/`(\.\.\/lab-rules\/[\w/.-]+|references\/[\w.-]+)`/g)) {
      await fs.access(path.join(dir, n, m[1]!));
    }
  }
});

test("MCP tool schemas are strict and well-formed", () => {
  const seen = new Set<string>();
  for (const t of TOOLS) {
    assert.match(t.name, /^playermind_[a-z_]+$/);
    assert.ok(!seen.has(t.name));
    seen.add(t.name);
    assert.equal(t.inputSchema.type, "object");
    assert.equal(t.inputSchema.additionalProperties, false);
    assert.ok(t.description.length > 30);
    for (const r of t.inputSchema.required ?? []) assert.ok(t.inputSchema.properties?.[r], `${t.name}: required ${r} not in properties`);
    assert.equal(t.annotations.openWorldHint, false, "no tool reaches outside the machine");
  }
  const exp = TOOLS.find((t) => t.name === "playermind_experiment")!;
  assert.deepEqual(validate(exp.inputSchema, { journey_id: "J-x", profile_id: "casual" }), []);
  assert.ok(validate(exp.inputSchema, { journey_id: "J-x" }).some((e) => e.includes("profile_id")));
  assert.ok(validate(exp.inputSchema, { journey_id: "J-x", profile_id: "c", level: "Z" }).length > 0);
  assert.ok(validate(exp.inputSchema, { journey_id: "J-x", profile_id: "c", overrides: { a: "1" } }).length > 0);
  assert.ok(validate(exp.inputSchema, { journey_id: "J-x", profile_id: "c", sneaky: 1 }).some((e) => e.includes("not allowed")));
});

test("MCP handler: initialize, list, call, errors", async () => {
  const root = await fixture("simulator");
  const init = (await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, root)) as { result: { protocolVersion: string; capabilities: object } };
  assert.equal(init.result.protocolVersion, "2025-06-18");
  const unknownVer = (await handle({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } }, root)) as { result: { protocolVersion: string } };
  assert.equal(unknownVer.result.protocolVersion, "2025-11-25");
  assert.equal(await handle({ jsonrpc: "2.0", method: "notifications/initialized" }, root), null);
  const list = (await handle({ jsonrpc: "2.0", id: 3, method: "tools/list" }, root)) as { result: { tools: { name: string; run?: unknown }[] } };
  assert.equal(list.result.tools.length, TOOLS.length);
  assert.ok(list.result.tools.every((t) => t.run === undefined));
  const call = (name: string, args: object = {}) => handle({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name, arguments: args } }, root) as Promise<{ result: { content: { text: string }[]; isError?: boolean } }>;
  const before = await call("playermind_status");
  assert.match(before.result.content[0]!.text, /not initialised/);
  const initRes = await call("playermind_init");
  assert.ok(!initRes.result.isError);
  const exp = await call("playermind_experiment", { journey_id: "J-first-upgrade", profile_id: "first-time" });
  // a calculation is not a test that ran: it must not be shown as PASS (0.6.0)
  assert.match(exp.result.content[0]!.text, /test status \*\*NOT_VERIFIED\*\* \(nothing was executed; the economy calculation says pass\)/);
  assert.doesNotMatch(exp.result.content[0]!.text, /\bPASS\b/);
  const bad = await call("playermind_experiment", { journey_id: "J-first-upgrade" });
  assert.equal(bad.result.isError, true);
  const err = await call("playermind_experiment", { journey_id: "J-nope", profile_id: "first-time" });
  assert.equal(err.result.isError, true);
  assert.match(err.result.content[0]!.text, /unknown journey/);
  const nf = (await handle({ jsonrpc: "2.0", id: 5, method: "resources/list" }, root)) as { error: { code: number } };
  assert.equal(nf.error.code, -32601);
});

test("MCP server over stdio (as Claude Code launches it)", async () => {
  const root = await fixture("obby");
  const child = spawn(process.execPath, [path.join(REPO, "dist", "mcp", "server.js")], { env: { ...process.env, CLAUDE_PROJECT_DIR: root }, stdio: ["pipe", "pipe", "pipe"] });
  const lines: string[] = [];
  let buf = "";
  child.stdout.on("data", (c: Buffer) => {
    buf += c.toString();
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      lines.push(buf.slice(0, i));
      buf = buf.slice(i + 1);
    }
  });
  const send = (o: object) => child.stdin.write(JSON.stringify(o) + "\n");
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } } });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "playermind_init", arguments: {} } });
  child.stdin.write("not json\n");
  child.stdin.end();
  await new Promise((r) => child.on("close", r));
  const msgs = lines.map((l) => JSON.parse(l));
  assert.equal(msgs[0].id, 1);
  assert.equal(msgs[1].id, 2);
  assert.match(msgs[1].result.content[0].text, /Game type: obby/);
  assert.equal(msgs[2].error.code, -32700);
  await fs.access(path.join(root, ".playermind", "index.json"));
});

test("CLI: help, errors and a full offline session", async () => {
  const root = await fixture("tycoon");
  const out: string[] = [];
  const orig = process.stdout.write.bind(process.stdout);
  const origErr = process.stderr.write.bind(process.stderr);
  (process.stdout as unknown as { write: (s: string) => boolean }).write = (s: string) => (out.push(String(s)), true);
  (process.stderr as unknown as { write: (s: string) => boolean }).write = (s: string) => (out.push(String(s)), true);
  try {
    assert.equal(await main(["--help"]), 0);
    assert.equal(await main(["analyze", "--root", root]), 1, "not initialised yet");
    assert.equal(await main(["init", "--root", root]), 0);
    assert.equal(await main(["experiment", "J-first-upgrade", "first-time", "--root", root]), 0);
    assert.equal(await main(["experiment", "J-first-upgrade", "first-time", "--level", "Q", "--root", root]), 1);
    assert.equal(await main(["compare", "--set", "Lemon Dropper=5", "--metric", "secondsToFirstItem", "--expect", "decrease", "--root", root]), 0);
    assert.equal(await main(["status", "--root", root, "--json"]), 0);
    assert.equal(await main(["doctor", "--root", root]), 0);
    assert.equal(await main(["bogus"]), 2);
  } finally {
    (process.stdout as unknown as { write: typeof orig }).write = orig;
    (process.stderr as unknown as { write: typeof origErr }).write = origErr;
  }
  const all = out.join("");
  assert.match(all, /Usage: playermind/);
  assert.match(all, /not initialised/);
  assert.match(all, /SUPPORTS/);
  assert.match(all, /unknown command: bogus/);
});
