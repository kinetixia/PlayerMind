// Does PlayerMind find bugs that real authors had to fix? Reads each bug at the commit before
// its fix and at the fix. The projects are downloaded as data and never run.
//
//   npm run build && node scripts/real-bugs.mjs [--dir /tmp/real-bugs]
import { spawnSync } from "node:child_process";
import { promises as fs, existsSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Engine } = await import(path.join(REPO, "dist", "engine.js"));
const at = process.argv.indexOf("--dir");
const dir = path.resolve(at > 0 ? process.argv[at + 1] : path.join(os.tmpdir(), "playermind-real-bugs"));
const { bugs } = JSON.parse(await fs.readFile(path.join(REPO, "bench", "real-bugs.json"), "utf8"));
const git = (...a) => {
  const r = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...a], { maxBuffer: 1e9, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  if (r.status !== 0) throw new Error(String(r.stderr).trim().split("\n")[0]);
  return r.stdout;
};
await fs.mkdir(dir, { recursive: true });

async function rules(clone, revision, file) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "pm-bug-"));
  try {
    const names = git("-C", clone, "ls-tree", "-r", "--name-only", "-z", revision).toString().split("\0").filter((n) => /\.(?:luau?|project\.json)$/.test(n));
    for (const n of names) {
      const to = path.join(tmp, n);
      if (!to.startsWith(tmp + path.sep)) continue;
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.writeFile(to, git("-C", clone, "show", `${revision}:${n}`));
    }
    const e = new Engine(tmp);
    await e.ws.init();
    // Read only. A rehearsal would run this code.
    await fs.writeFile(e.ws.p("config.json"), JSON.stringify({ version: 1, rehearsal: "off" }));
    await e.analyze();
    return (await e.frictionFindings()).findings.filter((f) => f.provenance.sources[0]?.file.endsWith(file)).map((f) => f.rule);
  } finally { await fs.rm(tmp, { recursive: true, force: true }); }
}
let found = 0;
for (const b of bugs) {
  const clone = path.join(dir, b.repo.replace(/^https:\/\/|\.git$/g, "").replaceAll("/", "__"));
  if (!existsSync(clone)) git("clone", "-q", "--no-checkout", b.repo, clone);
  const before = await rules(clone, b.fix + "^", b.file), after = await rules(clone, b.fix, b.file);
  const ok = before.includes(b.rule) && !after.includes(b.rule);
  if (ok) found++;
  console.log(`${ok ? "found " : "MISSED"} · ${b.how.padEnd(6)} · ${b.rule} · ${b.what}`);
}
console.log(`${found} of ${bugs.length} found before the fix and gone after it.`);
process.exit(found === bugs.length ? 0 : 1);
