// Scaling test: how long does analysis take, and how much memory does it use,
// as a project grows? Builds synthetic projects by copying a real project's
// scripts into N renamed folders (so content is realistic but every file is
// distinct), then times a cold and a warm analysis in a fresh Node process
// and reports its peak memory (maxRSS).
//
//   node scripts/scale.mjs <source-project> <file-count> [...more counts]

import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [source, ...counts] = process.argv.slice(2);

async function luauFiles(root) {
  const out = [];
  async function walk(d) {
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if ([".git", "node_modules", "Packages", "ServerPackages", "DevPackages", ".playermind"].includes(e.name)) continue;
        await walk(path.join(d, e.name));
      } else if (/\.(luau|lua)$/.test(e.name)) out.push(path.join(d, e.name));
    }
  }
  await walk(root);
  return out;
}

const runner = `
const { Engine } = await import(${JSON.stringify(path.join(REPO, "dist", "engine.js"))});
const e = new Engine(process.argv[1]);
await e.ws.init();
const t0 = performance.now();
const cold = await e.analyze({ force: true });
const t1 = performance.now();
await e.analyze();
const t2 = performance.now();
console.log(JSON.stringify({ files: cold.index.stats.filesScanned, mechanics: cold.index.mechanics.length, findings: cold.findings.length, coldMs: Math.round(t1 - t0), warmMs: Math.round(t2 - t1), maxRssMb: Math.round(process.resourceUsage().maxRSS / 1024) }));
`;

const src = await luauFiles(path.resolve(source));
const results = [];
for (const c of counts.map(Number)) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `pm-scale-${c}-`));
  await fs.writeFile(path.join(dir, "default.project.json"), JSON.stringify({ name: "scale", tree: { $className: "DataModel", ServerScriptService: { $path: "src/server" }, ReplicatedStorage: { Shared: { $path: "src/shared" } } } }));
  for (let i = 0; i < c; i++) {
    const from = src[i % src.length];
    const copy = Math.floor(i / src.length);
    const side = i % 2 ? "server" : "shared";
    const to = path.join(dir, "src", side, `copy${copy}`, `${i}_${path.basename(from)}`);
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.copyFile(from, to);
  }
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", runner, dir], { encoding: "utf8", maxBuffer: 1 << 26 });
  const line = r.stdout.trim().split("\n").pop();
  results.push({ requested: c, ...(line ? JSON.parse(line) : { error: r.stderr.slice(-400) }) });
  await fs.rm(dir, { recursive: true, force: true });
}
process.stdout.write(JSON.stringify({ node: process.version, cpu: os.cpus()[0]?.model, cores: os.cpus().length, source: path.basename(source), results }, null, 2) + "\n");
