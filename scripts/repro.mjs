// Reproduce a benchmark set: clone each game at its pinned commit, analyse it, and
// compare the findings with the ones stored in the manifest.
//
//   npm run build
//   node scripts/repro.mjs bench/set6.json [--dir /tmp/games] [--update]
//
// Games are read as untrusted data: cloned with hooks off, never built or run,
// analysed on a copy without .git. --update rewrites the expected findings (only
// after a deliberate rule change, and say so in BENCHMARKS.md).
// Exit code 0 when every game matches, 1 otherwise.

import { spawnSync } from "node:child_process";
import { promises as fs, existsSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Engine } = await import(path.join(REPO, "dist", "engine.js"));
const { ENGINE_VERSION } = await import(path.join(REPO, "dist", "version.js"));

const args = process.argv.slice(2);
const manifestPath = path.resolve(args.find((a) => !a.startsWith("--")) ?? "bench/set6.json");
const di = args.indexOf("--dir");
const gamesDir = path.resolve(di >= 0 ? args[di + 1] : path.join(os.tmpdir(), "playermind-bench-games"));
const update = args.includes("--update");
const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));

const git = (cwd, ...a) => spawnSync("git", ["-c", "core.hooksPath=" + (process.platform === "win32" ? "NUL" : "/dev/null"), "-c", "core.fsmonitor=false", ...a], { cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });

async function checkout(g) {
  const dir = path.join(gamesDir, g.repo.replace("/", "__"));
  if (existsSync(path.join(dir, ".git")) && git(dir, "rev-parse", "HEAD").stdout.trim() === g.commit) return dir;
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  git(dir, "init", "-q");
  const f = git(dir, "fetch", "-q", "--depth", "1", `https://github.com/${g.repo}.git`, g.commit);
  if (f.status !== 0) throw new Error(`fetch failed: ${(f.stderr || "").trim().split("\n")[0]}`);
  git(dir, "checkout", "-q", "FETCH_HEAD");
  return dir;
}

const key = (f) => `${f.rule}@${f.provenance.sources[0]?.file ?? ""}:${f.provenance.sources[0]?.lineStart ?? 0}`;
let bad = 0;
const rows = [];
for (const g of manifest.games) {
  let got;
  try {
    const src = await checkout(g);
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "pm-repro-"));
    await fs.cp(src, tmp, { recursive: true, filter: (s) => !/[\\/]\.git([\\/]|$)/.test(s) });
    const e = new Engine(tmp);
    await e.ws.init();
    await e.analyze();
    got = (await e.frictionFindings()).findings.map(key).sort();
    await fs.rm(tmp, { recursive: true, force: true });
  } catch (err) {
    rows.push(`| ${g.repo} | ${g.commit.slice(0, 10)} | error: ${err.message} |`);
    bad++;
    continue;
  }
  if (update) g.expected = got;
  const exp = g.expected ?? [];
  const missing = exp.filter((x) => !got.includes(x));
  const extra = got.filter((x) => !exp.includes(x));
  const ok = !missing.length && !extra.length;
  if (!ok) bad++;
  rows.push(`| ${g.repo} | ${g.commit.slice(0, 10)} | ${exp.length} | ${got.length} | ${ok ? "same" : `-${missing.length} +${extra.length}`} |`);
  for (const m of missing) rows.push(`|  | | missing | | ${m} |`);
  for (const x of extra) rows.push(`|  | | new | | ${x} |`);
}
if (update) {
  manifest.expectedFrom = ENGINE_VERSION;
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
}
console.log(`PlayerMind ${ENGINE_VERSION}, ${manifest.name}: expected findings from ${manifest.expectedFrom}\n`);
console.log("| game | commit | expected | got | |\n|---|---|---|---|---|");
console.log(rows.join("\n"));
console.log(`\n${manifest.games.length - bad} of ${manifest.games.length} games match.`);
process.exit(bad ? 1 : 0);
