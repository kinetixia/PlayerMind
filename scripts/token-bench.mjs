// Compare text available to a reviewer with and without PlayerMind, offline.
// No model is called. No source text is saved. The fixture set is fixed.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { addFiller } from "./bench-fixtures.mjs";
import { handle } from "../dist/mcp/server.js";

const repo = fileURLToPath(new URL("../", import.meta.url));
const truth = JSON.parse(await fs.readFile(join(repo, "scripts/bench-expected.json"), "utf8"));
const targets = { simulator: "Coins", tycoon: "Cash", obby: "Stage", rounds: "Wins", broken: "Gems" };
const size = (chars) => ({ chars, tokens: Math.round(chars / 4) });

// Direct in-process MCP calls use the same rendered text as tools/call.
// Do not estimate the reply from the shorter internal index summary.
async function request(root, method, params = {}) {
  const reply = await handle({ jsonrpc: "2.0", id: 1, method, params }, root);
  if (!reply?.result || reply.result.isError) throw Error(`MCP failure in ${params.name ?? method}`);
  return reply.result;
}

async function call(root, name, args = {}) {
  const result = await request(root, "tools/call", { name: "playermind_" + name, arguments: args });
  return result.content.map((c) => c.text).join("\n");
}

// Two discovery scenarios. A host may defer tools and may rewrite their
// names and descriptions. These are payload sizes, not client billing data.
process.env.PLAYERMIND_TOOLS = "auto";
const { tools: adaptive } = await request(repo, "tools/list");
process.env.PLAYERMIND_TOOLS = "core";
const { tools: core } = await request(repo, "tools/list");
process.env.PLAYERMIND_TOOLS = "studio";
const { tools: studio } = await request(repo, "tools/list");
process.env.PLAYERMIND_TOOLS = "all";
const { instructions, serverInfo } = await request(repo, "initialize");
const { tools } = await request(repo, "tools/list");
const selected = tools.filter((t) => ["playermind_init", "playermind_analyze"].includes(t.name));
assert.equal(selected.length, 2);
const discovery = {
  toolCount: tools.length, coreCount: core.length, coreCatalog: size(JSON.stringify({ tools: core }).length),
  adaptiveCount: adaptive.length, adaptiveEntry: size(JSON.stringify({ tools: adaptive }).length),
  studioCount: studio.length, studioCatalog: size(JSON.stringify({ tools: studio }).length),
  instructions: size(instructions.length),
  fullCatalog: size(JSON.stringify({ tools }).length),
  selectedCatalog: size(JSON.stringify({ tools: selected }).length),
};
for (const name of ["init", "analyze"]) {
  const markdown = await fs.readFile(join(repo, "skills", name, "SKILL.md"), "utf8");
  discovery[name + "SkillFile"] = size(markdown.length);
}

// Use independent file enumeration to keep PlayerMind out of the baseline.
// Select whole files via a fixed systems vocabulary, never via plugin hits.
const systems = /leaderstats|datastore|remoteevent|remotefunction|checkpoint|round|upgrade|price|reward|marketplace|inventory|hatch|tycoon|tutorial/i;
async function readSources(root, rel = "") {
  const files = [];
  for (const name of (await fs.readdir(join(root, rel))).sort()) {
    if (name.startsWith(".") || name === "node_modules") continue;
    const path = rel ? rel + "/" + name : name;
    const file = join(root, path);
    const stat = await fs.lstat(file);
    if (stat.isDirectory()) files.push(...await readSources(root, path));
    else if (stat.isFile() && /\.(?:lua[u]?|project\.json)$/.test(name)) {
      files.push({ path, body: await fs.readFile(file, "utf8") });
    }
  }
  return files;
}

const reading = (files) => size(files.map(({ path, body }) => path + "\n" + body).join("\n").length);

async function measure(base, expansion) {
  const root = await fs.mkdtemp(join(tmpdir(), "pm-tokens-"));
  try {
    await fs.cp(join(repo, "test/fixtures", base), root, {
      recursive: true,
      filter: (src) => !src.split(/[\\/]/).includes(".playermind"),
    });
    if (expansion === "helpers") await addFiller(root, 150);
    if (expansion === "upgrades") {
      const dir = join(root, "src/shared/Upgrades");
      await fs.mkdir(dir, { recursive: true });
      for (let i = 1; i <= 150; i++) {
        const body = `--!strict\nreturn {\n\tName = "Workshop ${i}",\n\tPrice = ${i * 50},\n\tIncomePerSecond = ${i * 2},\n}\n`;
        await fs.writeFile(join(dir, `Machine${i}.luau`), body);
      }
    }

    const files = await readSources(root);
    const focused = files.filter(({ path, body }) => path.endsWith(".project.json") || systems.test(body));
    const stat = targets[base];
    const matches = [];
    for (const { path, body } of files) {
      body.split(/\r?\n/).forEach((line, i) => {
        if (line.includes(stat)) matches.push({ location: `${path}:${i + 1}`, line });
      });
    }
    const exact = matches.filter(({ line }) => line.includes(`.Name = "${stat}"`));
    assert.equal(exact.length, 1, `${base} needs one unambiguous stat assignment`);
    const { location } = exact[0];
    assert.ok(focused.some(({ path }) => location.startsWith(path + ":")));
    const grep = (entries) => size(entries.map(({ location, line }) => location + ":" + line).join("\n").length);

    const init = await call(root, "init");
    const analysis = await call(root, "analyze");
    const query = await call(root, "query", { text: stat });
    const expected = truth[base];
    assert.ok(analysis.includes(`Game type: ${expected.gameType} (`), base);
    for (const [kind, name] of expected.mechanics) {
      assert.ok(analysis.split("\n").some((line) => line.startsWith(`- ${kind}: `) && line.includes(`${name} [`)), `${base}: missing ${kind}/${name}`);
    }
    for (const result of [analysis, query]) {
      assert.ok(result.includes(stat) && result.split(/\s+/).includes(location), `${base}: wrong location for ${stat}, expected ${location}`);
    }
    const first = init.length + analysis.length + instructions.length;
    return {
      project: expansion ? `${base}+150 ${expansion}` : base,
      synthetic: Boolean(expansion), files: files.length, selectedFiles: focused.length,
      overview: {
        without: { readAll: reading(files), searchThenRead: reading(focused) },
        with: {
          init: size(init.length), analyze: size(analysis.length),
          firstSelected: size(first + discovery.selectedCatalog.chars),
          firstCore: size(first + discovery.coreCatalog.chars),
          firstStudio: size(first + discovery.studioCatalog.chars),
          firstFull: size(first + discovery.fullCatalog.chars),
        },
        gameType: expected.gameType, expectedMechanicsShown: expected.mechanics.length,
      },
      lookup: { stat, location, without: { literal: grep(matches), assignment: grep(exact) }, with: { query: size(query.length) } },
    };
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

const cases = [];
for (const name of Object.keys(targets)) cases.push(await measure(name));
for (const expansion of ["helpers", "upgrades"]) cases.push(await measure("simulator", expansion));
const output = {
  version: serverInfo.version,
  unit: "Estimated context tokens, rounded UTF-16 code units / 4. No model or billed usage.",
  overview: "Review game type and core mechanics. Compare full reads and whole-file keyword selection with the MCP overview.",
  filter: systems.source,
  firstUse: "init + analyze replies + server instructions + two, core, Studio or all tool schemas. Skill file sizes reported separately.",
  lookup: "Locate the named stat assignment. Compare case-sensitive line matches or an exact assignment search with a query on an indexed project.",
  discovery, cases,
};

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(output, null, 2));
} else {
  console.log(`\nPlayerMind ${output.version} vs no plugin. Estimated context tokens (characters / 4), no model calls.`);
  console.log("| Project | Read all | Search then read | MCP analyze | First use, 2 tools | First use, core | First use, Studio | First use, all tools |");
  console.log("|---|---:|---:|---:|---:|---:|---:|---:|");
  for (const { project, overview: o } of cases) {
    console.log(`| ${project} | ${o.without.readAll.tokens} | ${o.without.searchThenRead.tokens} | ${o.with.analyze.tokens} | ${o.with.firstSelected.tokens} | ${o.with.firstCore.tokens} | ${o.with.firstStudio.tokens} | ${o.with.firstFull.tokens} |`);
  }
  console.log(`\n${output.firstUse} Catalog of ${tools.length} tools: ~${discovery.fullCatalog.tokens} tokens. Both +150 cases are synthetic.\n`);
  console.log("| Project | Stat | Literal search | Assignment search | MCP query |");
  console.log("|---|---|---:|---:|---:|");
  for (const { project, lookup: l } of cases.filter((c) => !c.synthetic)) {
    console.log(`| ${project} | ${l.stat} | ${l.without.literal.tokens} | ${l.without.assignment.tokens} | ${l.with.query.tokens} |`);
  }
}
