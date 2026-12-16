// Repeatable offline benchmark over the fixtures. Prints a Markdown table.
// Token figures are ESTIMATES (characters / 4); no model is called here.
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { Engine } from "../dist/engine.js";
import { indexSummary } from "../dist/report/markdown.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const expected = JSON.parse(await fs.readFile(path.join(here, "bench-expected.json"), "utf8"));
const est = (chars) => Math.round(chars / 4);

const rows = [];
// A synthetic larger project: the simulator plus 150 generated utility modules
// (plain helper code with no player-facing mechanics). Labelled as synthetic.
async function addFiller(dir, count) {
  const body = (i) => `--!strict\n-- generated helper ${i}\nlocal M = {}\n\nfunction M.lerp(a: number, b: number, t: number): number\n\treturn a + (b - a) * t\nend\n\nfunction M.clampIndex(i: number, n: number): number\n\tif i < 1 then return 1 end\n\tif i > n then return n end\n\treturn i\nend\n\nfunction M.format${i}(v: number): string\n\treturn string.format("%.2f", v)\nend\n\nfunction M.shuffle<T>(list: { T }): { T }\n\tlocal out = table.clone(list)\n\tfor j = #out, 2, -1 do\n\t\tlocal k = math.random(1, j)\n\t\tout[j], out[k] = out[k], out[j]\n\tend\n\treturn out\nend\n\nreturn M\n`;
  await fs.mkdir(path.join(dir, "src", "shared", "Util"), { recursive: true });
  for (let i = 0; i < count; i++) await fs.writeFile(path.join(dir, "src", "shared", "Util", `Helper${i}.luau`), body(i));
}

for (const name of ["simulator", "tycoon", "obby", "rounds", "broken", "simulator+150 (synthetic)"]) {
  const base = name.split("+")[0];
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `pm-bench-${base}-`));
  await fs.cp(path.join(repo, "test", "fixtures", base), dir, { recursive: true });
  if (name.includes("+150")) await addFiller(dir, 150);
  const e = new Engine(dir);
  await e.ws.init();
  let t = performance.now();
  const cold = await e.analyze();
  const coldMs = performance.now() - t;
  t = performance.now();
  const warm = await e.analyze();
  const warmMs = performance.now() - t;
  const sourceFiles = cold.index.files.filter((f) => f.kind === "luau" || f.kind === "rojo-project");
  const sourceChars = sourceFiles.reduce((n, f) => n + f.size, 0);
  const summary = indexSummary(cold.index, cold.journeys);
  const exp = expected[base];
  const found = exp.mechanics.filter(([k, n]) => cold.index.mechanics.some((m) => m.kind === k && m.name === n)).length;
  const rules = new Set(cold.findings.map((f) => f.rule));
  const rulesFound = exp.rules.filter((r) => rules.has(r)).length;
  const repeatable = JSON.stringify(cold.findings.map((f) => f.id)) === JSON.stringify(warm.findings.map((f) => f.id)) && JSON.stringify(cold.index.economy) === JSON.stringify(warm.index.economy);
  rows.push({
    name,
    files: sourceFiles.length,
    srcTok: est(sourceChars),
    sumTok: est(summary.length),
    gameType: `${cold.index.gameType.type === exp.gameType ? "yes" : "NO"} (${cold.index.gameType.type})`,
    mech: `${found}/${exp.mechanics.length}`,
    rules: exp.rules.length ? `${rulesFound}/${exp.rules.length}` : "n/a",
    extra: cold.findings.filter((f) => !exp.rules.includes(f.rule)).length,
    coldMs: coldMs.toFixed(0),
    warmMs: warmMs.toFixed(0),
    reused: `${warm.index.stats.filesReused}/${warm.index.stats.filesScanned}`,
    repeatable: repeatable ? "yes" : "NO",
  });
  await fs.rm(dir, { recursive: true, force: true });
}

console.log(`Node ${process.version}, ${os.platform()}-${os.arch()}, ${new Date().toISOString().slice(0, 10)}\n`);
console.log("| fixture | source files | source tokens (est.) | summary tokens (est.) | game type right | expected mechanics found | expected rules fired | other findings | cold ms | warm ms | files reused (warm) | repeatable |");
console.log("|---|---|---|---|---|---|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.name} | ${r.files} | ${r.srcTok} | ${r.sumTok} | ${r.gameType} | ${r.mech} | ${r.rules} | ${r.extra} | ${r.coldMs} | ${r.warmMs} | ${r.reused} | ${r.repeatable} |`);
