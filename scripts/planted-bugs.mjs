// Plant typical mistakes one by one into a well-made game, play it without Studio and see which
// ones show up. Also counts false alarms in the untouched game.
//
//   npm run build && node scripts/planted-bugs.mjs [words from a name]
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sim = (f) => import(path.join(REPO, "dist", "sim", f));
const [{ readWorld }, { runWorld }, { judge }] = await Promise.all(["place.js", "run.js", "judge.js"].map(sim));
const { game, bugs } = JSON.parse(await fs.readFile(path.join(REPO, "bench", "planted-bugs.json"), "utf8"));
const words = process.argv.slice(2).join(" ");
const list = bugs.filter((b) => b.name.includes(words));
const play = async (dir) => { const w = await readWorld(dir), raw = await runWorld(w); return { problems: judge(raw, w), ms: raw.wall }; };

const clean = await play(path.join(REPO, game)), known = new Set(clean.problems.map((p) => p.key));
console.log(`Untouched game · ${clean.problems.length} problems reported · ${(clean.ms / 1000).toFixed(1)} s`);
const rows = [];
async function plant(b) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pm-planted-"));
  try {
    await fs.cp(path.join(REPO, game), dir, { recursive: true });
    for (const [file, from, to] of b.edits) {
      const p = path.join(dir, file), text = await fs.readFile(p, "utf8");
      if (!text.includes(from)) throw new Error(`"${b.name}" doesn't fit ${file} any more.`);
      await fs.writeFile(p, text.replace(from, () => to));
    }
    const hit = (await play(dir)).problems.find((p) => !known.has(p.key) && p.kind === b.kind);
    rows.push({ name: b.name, hit });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
const queue = [...list];
await Promise.all(Array.from({ length: Math.min(4, os.cpus().length) }, async () => { for (let b; (b = queue.shift());) await plant(b); }));
for (const { name, hit } of rows.sort((a, b) => a.name.localeCompare(b.name))) console.log(`${hit ? "found " : "MISSED"} · ${name}${hit ? ` · ${hit.certainty} · ${hit.title}` : ""}`);
const found = rows.filter((r) => r.hit).length;
console.log(`${found} of ${rows.length} found.`);
process.exit(found === rows.length && !clean.problems.length ? 0 : 1);
