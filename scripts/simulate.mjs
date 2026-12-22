// End-to-end simulation of a Claude Code session with the playermind plugin.
//
// For each project folder given on the command line it starts the plugin's
// MCP server exactly the way Claude Code does (node dist/mcp/server.js over
// stdio with CLAUDE_PROJECT_DIR), drives a full session through JSON-RPC and
// measures every call: wall time, response size and the server's peak memory.
//
//   node scripts/simulate.mjs <project-dir> [...]      -> JSON on stdout
//
// Source edits and .playermind data live in an isolated temporary copy.
// --keep prints the copy's location on stderr for manual inspection.
// Nothing is sent over the network. Token counts are estimates (chars / 4).

import { spawn } from "node:child_process";
import { promises as fs, readFileSync } from "node:fs";
import * as path from "node:path";
import { tmpdir } from "node:os";
import { scanProject } from "../dist/scan/scanner.js";
import { Workspace } from "../dist/workspace.js";
import { resolveInside, writeJsonAtomic } from "../dist/util/fsSafe.js";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER = path.join(REPO, "dist", "mcp", "server.js");
const args = process.argv.slice(2);
const keep = args.includes("--keep");
const projects = args.filter((a) => !a.startsWith("--"));

function peakRssKb(pid) {
  try {
    const m = /VmHWM:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, "utf8"));
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

class Session {
  constructor(root) {
    this.child = spawn(process.execPath, [SERVER], { env: { ...process.env, PLAYERMIND_OFFLINE: "1", PLAYERMIND_TOOLS: "all", CLAUDE_PROJECT_DIR: root }, stdio: ["pipe", "pipe", "pipe"] });
    this.buf = "";
    this.waiting = new Map();
    this.nextId = 1;
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (c) => {
      this.buf += c.toString("utf8");
      let nl;
      while ((nl = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, nl);
        this.buf = this.buf.slice(nl + 1);
        const msg = JSON.parse(line);
        this.waiting.get(msg.id)?.resolve(msg);
        this.waiting.delete(msg.id);
      }
    });
    this.child.stderr.resume();
    this.closed = new Promise((resolve) => this.child.once("close", resolve));
    const fail = (error) => {
      for (const { reject } of this.waiting.values()) reject(error);
      this.waiting.clear();
    };
    this.child.on("error", fail);
    this.child.stdin.on("error", fail);
    this.closed.then(() => fail(new Error("MCP server exited before replying")));
  }
  request(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }
  async tool(name, args = {}) {
    const t0 = process.hrtime.bigint();
    const res = await this.request("tools/call", { name, arguments: args });
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const text = res.result?.content?.[0]?.text ?? JSON.stringify(res.error);
    return { name, ms: Math.round(ms * 10) / 10, chars: text.length, tokens: Math.round(text.length / 4), error: !!(res.error || res.result?.isError), text };
  }
  peak() {
    return peakRssKb(this.child.pid);
  }
  close() {
    this.child.stdin.end();
    return this.closed;
  }
}

async function simulate(project) {
  const ws = new Workspace(project);
  await ws.assertSafe();
  const config = await ws.config();
  const root = await fs.mkdtemp(path.join(tmpdir(), "pm-session-"));
  let session;
  try {
    const scan = await scanProject(ws.root, config);
    let chars = 0, files = 0;
    for (const f of scan.files) {
      const dest = resolveInside(root, f.path);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, f.text ?? "", { flag: "wx" });
      if (f.kind === "luau" || f.kind === "test") {
        chars += f.text.length;
        files++;
      }
    }
    // Preserve Rojo resolution without copying data, private files or history.
    for (const file of scan.dataFiles) {
      const dest = resolveInside(root, file);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, "", { flag: "wx" });
    }
    const copy = new Workspace(root);
    await copy.init();
    await writeJsonAtomic(copy.p("config.json"), { ...config, tests: [] });
    session = new Session(root);
    const result = await runSession(root, session);
    return { project: path.basename(ws.root), source: { files, chars, tokens: Math.round(chars / 4) }, ...result };
  } finally {
    if (session) await session.close();
    if (keep) process.stderr.write(`Kept benchmark copy in ${root}\n`);
    else await fs.rm(root, { recursive: true, force: true });
  }
}

async function runSession(root, s) {
  const calls = [];
  const t0 = Date.now();
  await s.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "simulate", version: "1" } });
  calls.push(await s.tool("playermind_init"));
  calls.push({ ...(await s.tool("playermind_analyze", { force: true })), name: "playermind_analyze (cold)" });
  calls.push({ ...(await s.tool("playermind_analyze")), name: "playermind_analyze (warm)" });
  calls.push(await s.tool("playermind_journeys"));
  const index = JSON.parse(await fs.readFile(path.join(root, ".playermind", "index.json"), "utf8"));
  const findingsFile = JSON.parse(await fs.readFile(path.join(root, ".playermind", "findings.json"), "utf8"));
  const journeys = JSON.parse(await fs.readFile(path.join(root, ".playermind", "journeys.json"), "utf8"));
  const runs = [];
  for (const j of journeys) {
    const c = await s.tool("playermind_experiment", { journey_id: j.id, profile_id: j.profiles[0] ?? "first-time" });
    calls.push({ ...c, name: "playermind_experiment" });
    const id = /^# Run (run-[\w-]+)/.exec(c.text)?.[1];
    if (!id) throw new Error(`Missing experiment result for ${j.id}`);
    const run = JSON.parse(await fs.readFile(path.join(root, ".playermind", "runs", id + ".json"), "utf8"));
    runs.push({ journey: j.id, level: run.level, outcome: run.outcome, ms: c.ms });
  }
  // second identical run: should be reused, not recomputed
  if (journeys[0]) calls.push({ ...(await s.tool("playermind_experiment", { journey_id: journeys[0].id, profile_id: journeys[0].profiles[0] ?? "first-time" })), name: "playermind_experiment (reuse)" });
  let compare = null;
  const items = index.economy?.items ?? [];
  if (items.length && (index.economy.rewardPerAction || index.economy.passiveIncomePerSecond)) {
    const item = items[0];
    const c = await s.tool("playermind_compare", { metric: "secondsToFirstItem", expect: "decrease", baseline: "WORKTREE", variant: "WORKTREE", set: { [item.source.file + ":" + item.path]: Math.max(1, Math.round(item.cost / 2)) } });
    calls.push(c);
    compare = { item: item.path, verdict: /Verdict: \*\*(\w[\w-]*)\*\*/.exec(c.text)?.[1] ?? "?" };
  }
  calls.push(await s.tool("playermind_friction"));
  calls.push(await s.tool("playermind_status"));
  // simulate an edit, then verify
  const edited = index.files.find((f) => f.kind === "luau");
  let verify = null;
  if (edited) {
    const p = path.join(root, edited.path);
    const before = await fs.readFile(p);
    await fs.writeFile(p, Buffer.concat([before, Buffer.from("\n-- playermind simulation edit\n")]));
    try {
      const c = await s.tool("playermind_verify");
      calls.push(c);
      verify = { rerun: /Re-ran (\d+)/.exec(c.text)?.[1] ?? "?" };
    } finally {
      await fs.writeFile(p, before);
    }
  }
  const peakKb = s.peak();
  const totalMs = Date.now() - t0;
  const findings = findingsFile.findings;
  const bySeverity = {};
  const byRule = {};
  for (const f of findings) {
    bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
    byRule[f.rule] = (byRule[f.rule] ?? 0) + 1;
  }
  return {
    filesScanned: index.stats.filesScanned,
    luauFiles: index.stats.luauFiles,
    gameType: `${index.gameType.type} (${index.gameType.confidence})`,
    mechanics: index.mechanics.length,
    mechanicKinds: [...new Set(index.mechanics.map((m) => m.kind))].sort(),
    economyItems: items.length,
    economyIncome: !!(index.economy && (index.economy.rewardPerAction || index.economy.passiveIncomePerSecond)),
    findings: findings.length,
    bySeverity,
    byRule,
    findingList: findings.map((f) => ({ id: f.id, rule: f.rule, severity: f.severity, title: f.title, where: f.provenance.sources.slice(0, 2).map((x) => `${x.file}:${x.lineStart}`), status: f.provenance.status })),
    journeys: journeys.length,
    runs,
    compare,
    verify,
    calls: calls.map(({ text, ...c }) => c),
    totalMs,
    peakRssMb: peakKb ? Math.round(peakKb / 102.4) / 10 : null,
    analyzeColdMs: calls.find((c) => c.name === "playermind_analyze (cold)").ms,
    analyzeWarmMs: calls.find((c) => c.name === "playermind_analyze (warm)").ms,
    analyzeTokens: calls.find((c) => c.name === "playermind_analyze (cold)").tokens,
  };
}

const out = [];
for (const p of projects) {
  process.stderr.write(`simulating ${p}\n`);
  out.push(await simulate(p));
}
process.stdout.write(JSON.stringify({ node: process.version, platform: `${process.platform}-${process.arch}`, date: new Date().toISOString(), results: out }, null, 2) + "\n");
