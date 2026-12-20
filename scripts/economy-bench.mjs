// Standalone synthetic flat-income shop. Times the model, not disk or the CLI.
// Pass a trusted local build directory to run the same case on another version.
import { resolve, dirname } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { createHash } from "node:crypto";

const root = resolve(process.argv[2] ?? dirname(fileURLToPath(import.meta.url)) + "/..");
const moduleAt = (file) => import(pathToFileURL(resolve(root, "dist", file)));
const { economyIntel } = await moduleAt("economy/intel.js");
const { BUILTIN_PROFILES } = await moduleAt("profiles/index.js");
const { ENGINE_VERSION } = await moduleAt("version.js");
const results = [];
for (const n of [100, 1000, 5000]) {
  const model = {
    rewardPerAction: 1, passiveIncomePerSecond: 2, startingAmount: 0, notes: [], confidence: "high",
    items: Array.from({ length: n }, (_, i) => ({
      name: "Machine " + i, path: "Items[" + i + "].Cost", cost: 5 + i,
      effect: { kind: "income", key: "Income", value: 1 + (i * 13) % 17 },
      source: { file: "Machines.luau", lineStart: i + 1, lineEnd: i + 1 },
    })),
  };
  const start = performance.now();
  const r = economyIntel(model, BUILTIN_PROFILES);
  const ms = Number((performance.now() - start).toFixed(2));
  if (n === 100) continue;
  const outcome = JSON.stringify([r.profiles, r.items.map((it) => [it.gainPerSecond, it.paybackSeconds, Boolean(it.dominatedBy)])]);
  results.push({ n, ms, profiles: r.profiles.length, checksum: createHash("sha256").update(outcome).digest("hex") });
}
console.log(JSON.stringify({ version: ENGINE_VERSION, results }));
