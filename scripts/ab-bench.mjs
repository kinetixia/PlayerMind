#!/usr/bin/env node
// A/B benchmark: Claude Code without PlayerMind vs. Claude Code with PlayerMind,
// on the same projects, the same questions, the same model and the same limits.
//
//   ANTHROPIC_API_KEY=... node scripts/ab-bench.mjs --tasks scripts/ab-tasks.example.json \
//       [--reps 3] [--model <id>] [--budget 0.50] [--seed 1] [--out ab-results.json] [--dry-run]
//
// Each run gets a fresh copy of the project, so nothing PlayerMind writes leaks into the
// run without it. Both conditions use `claude --bare` (no hooks, no CLAUDE.md, no other
// plugins) with the same read-only tools; the only difference is `--plugin-dir`.
// Runs are interleaved in a seeded random order so drift over time hits both sides.
//
// What is scored automatically: for each ground-truth issue, whether the answer names its
// file and either a line within +-3 or one of its keywords. Tokens, cost, time and turns
// come from Claude Code's JSON output. False positives and fix quality need a person:
// every answer is written to <out>.grading.csv with empty columns for that.
//
// Nothing in BENCHMARKS.md comes from this script until someone runs it and records the output.

import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function args() {
  const a = { reps: 3, budget: 0.5, seed: 1, out: "ab-results.json", dryRun: false, model: undefined, tasks: undefined };
  const v = process.argv.slice(2);
  for (let i = 0; i < v.length; i++) {
    const k = v[i];
    if (k === "--dry-run") a.dryRun = true;
    else if (k === "--tasks") a.tasks = v[++i];
    else if (k === "--reps") a.reps = Number(v[++i]);
    else if (k === "--model") a.model = v[++i];
    else if (k === "--budget") a.budget = Number(v[++i]);
    else if (k === "--seed") a.seed = Number(v[++i]);
    else if (k === "--out") a.out = v[++i];
    else throw new Error(`unknown argument ${k}`);
  }
  if (!a.tasks) throw new Error("--tasks <file.json> is required");
  if (!(a.reps >= 1 && a.reps <= 20)) throw new Error("--reps must be 1-20");
  if (!(a.budget > 0 && a.budget <= 20)) throw new Error("--budget must be a dollar amount above 0 and at most 20");
  return a;
}

// small seeded PRNG so the order can be reproduced
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function shuffle(list, rand) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const READ_ONLY_TOOLS = ["Read", "Grep", "Glob"];
const PLUGIN_TOOLS = "mcp__plugin_playermind_playermind";

function claudeArgs(task, condition, a) {
  const tools = condition === "with" ? [...READ_ONLY_TOOLS, PLUGIN_TOOLS] : READ_ONLY_TOOLS;
  return [
    "--bare",
    "-p", task.question,
    "--output-format", "json",
    "--no-session-persistence",
    "--max-budget-usd", String(a.budget),
    "--allowedTools", tools.join(","),
    "--disallowedTools", "Bash,Edit,Write,NotebookEdit,WebFetch,WebSearch",
    ...(a.model ? ["--model", a.model] : []),
    ...(condition === "with" ? ["--plugin-dir", REPO] : []),
  ];
}

/** An issue is found when the answer names its file and a nearby line or one of its keywords. */
export function scoreAnswer(answer, truth) {
  const text = answer.toLowerCase();
  return truth.map((t) => {
    const base = path.basename(t.file).toLowerCase();
    const mentionsFile = text.includes(base) || text.includes(base.replace(/\.(server|client)?\.?luau?$/, ""));
    const lineHit = t.line !== undefined && [...text.matchAll(new RegExp(`${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^\\n]{0,40}?(\\d+)`, "g"))].some((m) => Math.abs(Number(m[1]) - t.line) <= 3);
    const keywordHit = (t.keywords ?? []).some((k) => text.includes(k.toLowerCase()));
    return { id: t.id, found: mentionsFile && (lineHit || keywordHit) };
  });
}

function median(xs) {
  const v = xs.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((p, q) => p - q);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

// Include each usage bucket once. Missing measurements are unknown, even
// when the command itself succeeded. Billing for cached inputs can differ.
function totalTokens(run) {
  const values = [run.inputTokens, run.outputTokens, run.cacheReadTokens, run.cacheWriteTokens];
  return values.every((n) => Number.isSafeInteger(n) && n >= 0)
    ? values.reduce((a, b) => a + b, 0) : null;
}

// Pair by question and repetition, regardless of execution order. Compare
// only successful matches so a missing high-cost run cannot skew the delta.
export function pairedUsage(results) {
  const groups = new Map();
  for (const run of results) {
    const key = JSON.stringify([run.task, run.rep]);
    if (!groups.has(key)) groups.set(key, {});
    groups.get(key)[run.condition] = run;
  }
  const both = [...groups.values()].filter((p) => p.with?.ok && p.without?.ok);
  const tokens = both.map((p) => [totalTokens(p.without), totalTokens(p.with)])
    .filter(([a, b]) => a !== null && b !== null);
  const costs = both.filter((p) => Number.isFinite(p.without.costUsd) && Number.isFinite(p.with.costUsd));
  return {
    pairs: groups.size, successfulPairs: both.length, tokenPairs: tokens.length, costPairs: costs.length,
    medianTokensWithout: median(tokens.map(([a]) => a)),
    medianTokensWith: median(tokens.map(([, b]) => b)),
    medianTokenDelta: median(tokens.map(([a, b]) => b - a)),
    medianTokenChangePercent: median(tokens.map(([a, b]) => a > 0 ? 100 * (b - a) / a : null)),
    medianCostDeltaUsd: median(costs.map((p) => p.with.costUsd - p.without.costUsd)),
  };
}

function csvCell(s) {
  return `"${String(s ?? "").replace(/"/g, '""')}"`;
}

async function main() {
  const a = args();
  const tasks = JSON.parse(await fs.readFile(a.tasks, "utf8"));
  if (!Array.isArray(tasks) || !tasks.length) throw new Error("the tasks file must be a non-empty array");
  for (const t of tasks) {
    if (typeof t.project !== "string" || typeof t.question !== "string" || !Array.isArray(t.truth)) throw new Error("each task needs project, question and truth[]");
  }
  const runs = [];
  for (const [ti] of tasks.entries()) for (let r = 0; r < a.reps; r++) for (const condition of ["without", "with"]) runs.push({ ti, rep: r, condition });
  const order = shuffle(runs, rng(a.seed));

  if (a.dryRun) {
    console.log(`${order.length} runs (${tasks.length} tasks x ${a.reps} reps x 2 conditions), budget $${a.budget} each, at most $${(order.length * a.budget).toFixed(2)} in total.`);
    for (const r of order.slice(0, 6)) console.log(["claude", ...claudeArgs(tasks[r.ti], r.condition, a)].map((x) => (/\s/.test(x) ? JSON.stringify(x) : x)).join(" "));
    return;
  }
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set. --bare only reads the key from the environment. Use --dry-run to see the plan.");

  const results = [];
  for (const [n, r] of order.entries()) {
    const task = tasks[r.ti];
    const work = await fs.mkdtemp(path.join(os.tmpdir(), "pm-ab-"));
    await fs.cp(path.resolve(task.project), work, { recursive: true, filter: (src) => !src.split(path.sep).includes(".playermind") && !src.split(path.sep).includes(".git") });
    const started = Date.now();
    const p = spawnSync("claude", claudeArgs(task, r.condition, a), { cwd: work, env: { ...process.env, PLAYERMIND_OFFLINE: "1" }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60 * 1000 });
    const wall = Date.now() - started;
    let out = {};
    try {
      out = JSON.parse(p.stdout);
    } catch {
      out = { is_error: true, result: (p.stderr || p.stdout || "").slice(0, 2000) };
    }
    const u = out.usage ?? {};
    const answer = typeof out.result === "string" ? out.result : "";
    const score = scoreAnswer(answer, task.truth);
    results.push({
      task: r.ti, project: task.project, question: task.question, rep: r.rep, condition: r.condition,
      ok: p.status === 0 && !out.is_error,
      inputTokens: u.input_tokens ?? null, outputTokens: u.output_tokens ?? null,
      cacheReadTokens: u.cache_read_input_tokens ?? null, cacheWriteTokens: u.cache_creation_input_tokens ?? null,
      costUsd: out.total_cost_usd ?? null, durationMs: out.duration_ms ?? wall, turns: out.num_turns ?? null,
      found: score.filter((s) => s.found).map((s) => s.id), missed: score.filter((s) => !s.found).map((s) => s.id),
      answer,
    });
    await fs.rm(work, { recursive: true, force: true });
    console.error(`[${n + 1}/${order.length}] task ${r.ti} ${r.condition} rep ${r.rep}: ${results.at(-1).ok ? "ok" : "error"}, found ${results.at(-1).found.length}/${task.truth.length}`);
  }

  const summary = {};
  for (const c of ["without", "with"]) {
    const rs = results.filter((x) => x.condition === c && x.ok);
    const truthTotal = rs.reduce((s, x) => s + tasks[x.task].truth.length, 0);
    summary[c] = {
      runs: rs.length,
      failedRuns: results.filter((x) => x.condition === c && !x.ok).length,
      recall: truthTotal ? rs.reduce((s, x) => s + x.found.length, 0) / truthTotal : null,
      medianTokens: median(rs.map(totalTokens)),
      medianInputTokens: median(rs.map((x) => x.inputTokens)),
      medianOutputTokens: median(rs.map((x) => x.outputTokens)),
      medianCacheReadTokens: median(rs.map((x) => x.cacheReadTokens)),
      medianCacheWriteTokens: median(rs.map((x) => x.cacheWriteTokens)),
      medianCostUsd: median(rs.map((x) => x.costUsd)),
      medianSeconds: median(rs.map((x) => x.durationMs / 1000)),
      medianTurns: median(rs.map((x) => x.turns)),
    };
  }
  summary.paired = pairedUsage(results);
  summary.byTask = tasks.map((_, i) => pairedUsage(results.filter((r) => r.task === i)));
  const pluginVersion = JSON.parse(await fs.readFile(path.join(REPO, ".claude-plugin/plugin.json"), "utf8")).version;
  const meta = { date: new Date().toISOString(), pluginVersion, node: process.version, model: a.model ?? "default", reps: a.reps, seed: a.seed, budgetUsd: a.budget };
  await fs.writeFile(a.out, JSON.stringify({ meta, summary, results }, null, 2));
  const csv = [["task", "condition", "rep", "found", "missed", "false_positives (fill in)", "fix_quality_0_to_3 (fill in)", "answer"].map(csvCell).join(",")];
  for (const x of results) csv.push([x.task, x.condition, x.rep, x.found.join(" "), x.missed.join(" "), "", "", x.answer].map(csvCell).join(","));
  await fs.writeFile(a.out.replace(/\.json$/, "") + ".grading.csv", csv.join("\n") + "\n");
  console.log(JSON.stringify({ meta, summary }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}
