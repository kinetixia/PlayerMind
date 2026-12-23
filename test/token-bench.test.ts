import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { REPO } from "./helpers.js";
import { TOOLS } from "../src/mcp/tools.js";
import { ENGINE_VERSION } from "../src/version.js";

test("the offline context benchmark compares raw files, filtered reads and the rendered tool replies", () => {
  const script = join(REPO, "scripts/token-bench.mjs");
  const report = JSON.parse(execFileSync(process.execPath, [script, "--json"], { encoding: "utf8", timeout: 60000 }));
  assert.equal(report.version, ENGINE_VERSION);
  const d = report.discovery;
  assert.equal(d.toolCount, TOOLS.length);
  assert.equal(d.coreCount, 9);
  assert.equal(d.studioCount, 21);
  assert.equal(d.adaptiveCount, 5);
  assert.ok(d.adaptiveEntry.chars < d.coreCatalog.chars);
  assert.ok(d.coreCatalog.chars < d.studioCatalog.chars && d.studioCatalog.chars < d.fullCatalog.chars);
  assert.ok(d.coreCatalog.chars < d.fullCatalog.chars / 2);
  assert.ok(d.fullCatalog.chars > d.selectedCatalog.chars);
  let fixtures = 0, expected = 0;
  for (const row of report.cases) {
    const { without, with: pm } = row.overview;
    if (!row.synthetic) {
      fixtures++;
      expected += row.overview.expectedMechanicsShown;
    }
    assert.ok(without.readAll.chars >= without.searchThenRead.chars && without.searchThenRead.chars > 0);
    const first = pm.init.chars + pm.analyze.chars + d.instructions.chars;
    assert.equal(pm.firstFull.chars, first + d.fullCatalog.chars);
    assert.equal(pm.firstCore.chars, first + d.coreCatalog.chars);
    assert.equal(pm.firstStudio.chars, first + d.studioCatalog.chars);
    assert.equal(pm.firstSelected.tokens, Math.round((first + d.selectedCatalog.chars) / 4));
    assert.ok(row.lookup.with.query.chars > 0 && row.lookup.without.assignment.chars > 0);
    assert.ok(row.lookup.without.literal.chars >= row.lookup.without.assignment.chars);
    assert.match(row.lookup.location, /\.luau:\d+$/);
  }
  assert.equal(fixtures, 5);
  assert.equal(expected, 26);
  assert.equal(report.cases.length, 7);
});

test("model A/B pairs match both task and repetition, skipping absent measurements and failed runs", async () => {
  const { pairedUsage } = await import(pathToFileURL(join(REPO, "scripts/ab-bench.mjs")).href);
  const base = { task: 0, rep: 0, ok: true, condition: "without", inputTokens: 50, outputTokens: 20,
    cacheReadTokens: 25, cacheWriteTokens: 5, costUsd: 1 };
  const plugin = { ...base, condition: "with", inputTokens: 25, costUsd: 0.75 };
  const result = pairedUsage([plugin, { ...base, rep: 1 }, { ...plugin, task: 1 },
    { ...plugin, rep: 2, ok: false }, { ...base, rep: 2 }, base,
    { ...base, task: 2, cacheReadTokens: null, costUsd: null }, { ...plugin, task: 2 }]);
  assert.deepEqual(result, { pairs: 5, successfulPairs: 2, tokenPairs: 1, costPairs: 1,
    medianTokensWithout: 100, medianTokensWith: 75, medianTokenDelta: -25,
    medianTokenChangePercent: -25, medianCostDeltaUsd: -0.25 });
  assert.equal(pairedUsage([base]).medianTokenDelta, null);
  assert.equal(pairedUsage([{ ...base, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, plugin]).medianTokenChangePercent, null);
});
