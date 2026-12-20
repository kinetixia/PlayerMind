// Compare the cost of obtaining the same offline estimates. Individual
// experiments also save evidence, whereas the matrix is an unsaved preview.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
import { opMatrix } from "../dist/matrix.js";
import { ENGINE_VERSION } from "../dist/version.js";

const repo = fileURLToPath(new URL("../", import.meta.url));
const before = resolve(process.argv[2] ?? repo);
const { Engine } = await import(pathToFileURL(join(before, "dist/engine.js")));
const { ENGINE_VERSION: baseline } = await import(pathToFileURL(join(before, "dist/version.js")));
const results = [];

async function run(batch) {
  const temp = await fs.mkdtemp(join(tmpdir(), "pm-matrix-bench-"));
  try {
    await fs.cp(join(repo, "test/fixtures/simulator"), temp, {
      recursive: true, filter: (p) => !p.split(/[\\/]/).includes(".playermind"),
    });
    const e = new Engine(temp);
    await e.ws.init();
    const start = performance.now();
    const cells = [];
    if (batch) {
      const { rows } = (await opMatrix(temp)).data;
      for (const r of rows) cells.push([r.journey, r.profile, r.level, r.estimate, r.firstItemSeconds]);
    } else {
      const { journeys } = await e.analyze();
      for (const j of journeys) {
        for (const profileId of j.profiles) {
          const { run } = await e.experiment({ journeyId: j.id, profileId, fresh: true });
          cells.push([j.id, profileId, run.level, run.outcome === "pass" ? "supported" :
            run.outcome === "fail" ? "risk" : "unknown", run.metrics.secondsToFirstItem ?? null]);
        }
      }
    }
    const ms = Number((performance.now() - start).toFixed(2));
    return { ms, cells };
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}

for (let i = 0; i < 5; i++) {
  const a = await run(i % 2 !== 0);
  const b = await run(i % 2 === 0);
  assert.ok(a.cells.length > 0);
  assert.deepEqual(a.cells, b.cells);
  results.push({ pairs: a.cells.length, individualMs: i % 2 ? b.ms : a.ms, matrixMs: i % 2 ? a.ms : b.ms });
}
console.log(JSON.stringify({ baseline, version: ENGINE_VERSION, results }, null, 2));
