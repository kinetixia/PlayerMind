// Compare a complete offline matrix + gate with one incremental Autopilot
// review. The optional argument points at a trusted, built older release.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { opAutopilot } from "../dist/autopilot/index.js";
import { Engine } from "../dist/engine.js";
import { ENGINE_VERSION } from "../dist/version.js";
import { SessionCatalog, handle } from "../dist/mcp/server.js";

const repo = fileURLToPath(new URL("../", import.meta.url));
const base = resolve(process.argv[2] ?? repo, "dist");
const load = name => import(pathToFileURL(join(base, name + ".js")).href);
const { ENGINE_VERSION: prior } = await load("version");
const { opMatrix } = await load("matrix");
const { opGate } = await load("gate");
const { Engine: Previous } = await load("engine");
const samples = [];
const session = new SessionCatalog();
process.env.PLAYERMIND_TOOLS = "auto";
async function catalog() {
  const { result } = await handle({ jsonrpc: "2.0", method: "tools/list", id: 1 }, repo, undefined, session);
  return { tools: result.tools.length, tokens: Math.round(JSON.stringify(result).length / 4) };
}
const initial = await catalog();
const clean = r => [r.journey, r.profile, r.level, r.estimate, r.firstItemSeconds];
const round = value => Number(value.toFixed(2));
const timing = async fn => {
  const start = performance.now();
  const result = await fn();
  return { ...result, ms: round(performance.now() - start) };
};

const steps = ["baseline", "unchanged", "save", "regression", "repair", "audio", "price"];
for (let i = 0; i < 5; i++) {
  const root = await fs.mkdtemp(join(tmpdir(), "pm-auto-bench-"));
  try {
    const a = join(root, "matrix"), b = join(root, "auto");
    for (const dir of [a, b]) await fs.cp(join(repo, "test/fixtures/simulator"), dir, { recursive: true });
    await new Previous(a).ws.init();
    await new Engine(b).ws.init();
    for (const step of steps) {
      for (const dir of [a, b]) {
        if (step === "save") await fs.appendFile(join(dir, "src/server/DataService.server.luau"), "\n-- revision\n");
        if (step === "regression" || step === "repair") {
          const path = join(dir, "src/server/DataService.server.luau");
          const original = await fs.readFile(join(repo, "test/fixtures/simulator/src/server/DataService.server.luau"), "utf8");
          await fs.writeFile(path, step === "repair" ? original : original.replace("Players.PlayerRemoving:Connect(save)", ""));
        }
        if (step === "audio") await fs.writeFile(join(dir, "src/client/Chime.client.luau"), 'local chime = Instance.new("Sound")\nchime.Volume = 0.4\n');
        if (step === "price") {
          const path = join(dir, "src/shared/Config.luau");
          await fs.writeFile(path, (await fs.readFile(path, "utf8")).replace("Price = 50", "Price = 5"));
        }
      }
      const manual = () => timing(async () => {
        const m = await opMatrix(a);
        const g = await opGate(a);
        return { rows: m.data.rows.map(clean), gate: g.data.decision, tokens: Math.round((m.text.length + g.text.length) / 4) };
      });
      const auto = () => timing(async () => {
        const r = await opAutopilot(b, { mode: "opus" });
        assert.ok(!r.data.partial);
        if (step === "regression") assert.equal(r.data.introduced, 1);
        if (step === "repair") assert.equal(r.data.absent, 1);
        session.select(r.tools);
        return { rows: r.data.rows.map(clean), gate: r.data.gate, tokens: Math.round(r.text.length / 4) };
      });
      let m, p;
      if (i % 2) { p = await auto(); m = await manual(); }
      else { m = await manual(); p = await auto(); }
      assert.equal(p.gate, m.gate);
      assert.equal(p.rows.length, ({ baseline: 19, unchanged: 0, save: 5, regression: 8, repair: 8, audio: 8, price: 19 })[step]);
      for (const row of p.rows) assert.deepEqual(row, m.rows.find(v => v[0] === row[0] && v[1] === row[1]));
      samples.push({ step, matrix: m.ms, auto: p.ms, matrixTokens: m.tokens, autoTokens: p.tokens, pairs: p.rows.length, catalog: await catalog() });
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
const medians = steps.map(step => {
  const batch = samples.filter(r => r.step === step);
  const median = k => batch.map(r => r[k]).sort((a, b) => a - b)[2];
  return { step, pairs: batch[0].pairs, matrixMs: median("matrix"), autoMs: median("auto"),
    matrixTokens: median("matrixTokens"), autoTokens: median("autoTokens"), catalog: batch[0].catalog };
});
console.log(JSON.stringify({ version: ENGINE_VERSION, prior, node: process.version, platform: process.platform, initial,
  method: "Five alternating rounds. Synthetic simulator edits. Matrix plus gate against incremental review. Matched gate and all recomputed estimates. Reply characters / 4. Catalog costs separate. No model or Studio.",
  medians, samples }, null, 2));
