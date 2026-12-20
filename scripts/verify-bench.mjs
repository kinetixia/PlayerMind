// Reproduce a full offline verify after a source edit on an isolated fixture.
// Optional argument: an existing, trusted local PlayerMind build to measure.
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const built = resolve(process.argv[2] ?? repo, "dist");
const { Engine } = await import(pathToFileURL(join(built, "engine.js")));
const { ENGINE_VERSION } = await import(pathToFileURL(join(built, "version.js")));
const dir = await fs.mkdtemp(join(tmpdir(), "pm-verify-bench-"));
try {
  await fs.cp(join(repo, "test/fixtures/simulator"), dir, { recursive: true, filter: (file) => !file.endsWith(".playermind") });
  const e = new Engine(dir);
  await e.ws.init();
  const { journeys } = await e.analyze();
  for (const j of journeys) await e.experiment({ journeyId: j.id, profileId: j.profiles[0] ?? "first-time" });
  await fs.appendFile(join(dir, "src/shared/Config.luau"), "\n-- measured edit\n");
  let scans = 0;
  const analyze = e.analyze.bind(e);
  e.analyze = (opts) => { scans++; return analyze(opts); };
  const t = performance.now();
  const result = await e.verify();
  const ms = Math.round(performance.now() - t);
  if (!journeys.length || result.rerun.length !== journeys.length) throw new Error("Missing experiment replays");
  console.log(JSON.stringify({ version: ENGINE_VERSION, rerun: result.rerun.length, scans, ms }));
} finally {
  await fs.rm(dir, { recursive: true, force: true });
}
