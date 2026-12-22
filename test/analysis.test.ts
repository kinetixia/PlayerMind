import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { Engine } from "../src/engine.js";
import { parseRojoProject, instancePathFor } from "../src/scan/rojo.js";
import { indexSummary } from "../src/report/markdown.js";
import { fixture, write } from "./helpers.js";

async function analyzed(name: string) {
  const root = await fixture(name);
  const e = new Engine(root);
  await e.ws.init();
  const r = await e.analyze();
  return { root, e, ...r };
}

test("rojo mapping: services, init files, script suffixes", () => {
  const proj = parseRojoProject("default.project.json", JSON.stringify({ name: "G", tree: { $className: "DataModel", ServerScriptService: { Server: { $path: "src/server" } }, ReplicatedStorage: { Lib: { $path: "lib" } } } }));
  assert.equal(instancePathFor("src/server/Shop.server.luau", proj.mappings), "ServerScriptService.Server.Shop");
  assert.equal(instancePathFor("src/server/Pets/init.luau", proj.mappings), "ServerScriptService.Server.Pets");
  assert.equal(instancePathFor("lib/Util.lua", proj.mappings), "ReplicatedStorage.Lib.Util");
  const bad = parseRojoProject("default.project.json", JSON.stringify({ tree: { X: { $path: "../../outside" } } }));
  assert.ok(bad.errors.some((e) => e.includes("escapes")));
});

test("currency evidence cites the stat assignment even when the store has the same name", async (t) => {
  for (const [game, currency, line] of [["tycoon", "Cash", 14], ["broken", "Gems", 17]] as const) {
    const { root, index } = await analyzed(game);
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const item = index.mechanics.find((m) => m.name === currency && m.kind === "currency");
    assert.equal(item?.provenance.sources[0]?.lineStart, line);
  }
});

test("simulator: game type, mechanics with provenance, economy", async () => {
  const { index, journeys } = await analyzed("simulator");
  assert.equal(index.gameType.type, "simulator");
  assert.equal(index.gameType.confidence, "high");
  const coins = index.mechanics.find((m) => m.kind === "currency" && m.name === "Coins")!;
  assert.ok(coins, "Coins currency detected");
  assert.equal(coins.provenance.status, "confirmed");
  assert.equal(coins.provenance.sources[0]!.file, "src/server/Leaderstats.server.luau");
  assert.equal(coins.provenance.sources[0]!.lineStart, 11);
  assert.equal(coins.provenance.sources[0]!.instancePath, "ServerScriptService.Server.Leaderstats");
  // inferred mechanics are labelled as inferred
  const pets = index.mechanics.find((m) => m.kind === "pet")!;
  assert.equal(pets.provenance.status, "inferred");
  // remotes resolved to their instance names
  const remotes = index.mechanics.filter((m) => m.kind === "remote").map((m) => m.name).sort();
  assert.deepEqual(remotes, ["Click", "HatchEgg", "RewardPopup"]);
  // economy from Config.luau, not executed
  const e = index.economy!;
  assert.equal(e.rewardPerAction, 1);
  assert.equal(e.startingAmount, 0);
  assert.deepEqual(e.items.map((i) => [i.name, i.cost]), [["Double Click", 50], ["Basic (Egg)", 100], ["Auto Clicker", 250], ["Golden Hand", 600], ["Candy Island", 2500], ["Rare (Egg)", 5000]]);
  assert.equal(e.items[0]!.source.file, "src/shared/Config.luau");
  assert.equal(e.items[0]!.source.lineStart, 10);
  // requires resolved through Rojo
  assert.ok(index.requires.every((r) => r.status === "resolved"));
  assert.ok(journeys.some((j) => j.id === "J-first-upgrade" && j.levels.includes("B-deterministic")));
});

test("simulator: healthy code produces no static integrity or data findings", async () => {
  const { findings } = await analyzed("simulator");
  assert.deepEqual(findings.filter((f) => f.category === "integrity" || f.category === "data-loss-risk"), []);
});

test("tycoon: passive income model and unsafe DataStore usage", async () => {
  const { index, findings } = await analyzed("tycoon");
  assert.equal(index.gameType.type, "tycoon");
  assert.equal(index.economy!.passiveIncomePerSecond, 2);
  assert.equal(index.economy!.rewardPerAction, undefined, "loop increment is not double-counted as a click reward");
  assert.equal(index.economy!.startingAmount, 10);
  const rules = findings.map((f) => f.rule).sort();
  assert.ok(rules.includes("data/unprotected-datastore-call"));
  assert.ok(rules.includes("data/no-bindtoclose"));
  const getAsync = findings.find((f) => f.rule === "data/unprotected-datastore-call" && f.title.startsWith("GetAsync"))!;
  assert.equal(getAsync.provenance.sources[0]!.lineStart, 18);
  assert.equal(getAsync.provenance.status, "confirmed");
});

test("obby: checkpoints and hazards, no economy journeys", async () => {
  const { index, journeys, findings } = await analyzed("obby");
  assert.equal(index.gameType.type, "obby");
  assert.ok(index.mechanics.some((m) => m.kind === "checkpoint"));
  assert.ok(index.mechanics.some((m) => m.kind === "hazard"));
  assert.ok(index.mechanics.some((m) => m.kind === "leaderstat" && m.name === "Stage"));
  assert.equal(index.economy, null);
  assert.ok(!journeys.some((j) => j.id === "J-first-upgrade"));
  assert.ok(journeys.some((j) => j.id === "J-session-flow"));
  assert.ok(!findings.some((f) => f.rule === "data/unprotected-datastore-call"), "pcall-wrapped calls are recognised");
  assert.ok(index.unknowns.some((u) => u.includes("No economy constants")));
});

test("round-based: multiplayer journey and client-trusting remotes", async () => {
  const { index, journeys, findings } = await analyzed("rounds");
  assert.equal(index.gameType.type, "round-based");
  assert.ok(journeys.some((j) => j.id === "J-multiplayer"));
  const unvalidated = findings.filter((f) => f.rule === "integrity/unvalidated-remote-write");
  assert.deepEqual(unvalidated.map((f) => f.title).sort(), [
    'Client-supplied "amount" is written into server state by AwardWin',
    'Client-supplied "amount" is written into server state by Damage',
  ]);
  assert.ok(unvalidated.every((f) => f.profiles.includes("adversarial") && f.provenance.status === "inferred"));
  assert.ok(findings.some((f) => f.rule === "integrity/reward-remote-no-cooldown"));
  assert.ok(!index.mechanics.some((m) => m.kind === "quest"), "'Intermission' must not be read as a quest");
});

test("broken project: references, dead ends, monetisation, privacy exclusions", async () => {
  const root = await fixture("broken");
  await write(root, ".env", "OPEN_CLOUD_API_KEY=fixture-not-a-real-key-0000\n");
  await write(root, "secrets/credentials.json", '{"token":"fixture-not-a-real-token"}\n');
  const e = new Engine(root);
  await e.ws.init();
  const { index, findings } = await e.analyze();
  const rules = new Set(findings.map((f) => f.rule));
  for (const r of ["reference/unresolved-require", "reference/remote-never-handled", "data/unprotected-datastore-call", "data/loaded-never-saved", "monetization/product-without-receipt"]) {
    assert.ok(rules.has(r), `expected ${r}`);
  }
  const broken = index.requires.filter((r) => r.status === "unresolved").map((r) => r.resolvedTo).sort();
  assert.deepEqual(broken, ["ReplicatedStorage.Shared.Utils", "ServerScriptService.Server.Economy"]);
  // privacy
  const paths = index.files.map((f) => f.path);
  assert.ok(!paths.includes(".env"));
  assert.ok(!paths.some((p) => p.startsWith("secrets/")));
  assert.ok(!paths.some((p) => p.startsWith("ignored/")), ".gitignore is respected");
  assert.ok(!paths.some((p) => p.startsWith("Packages/")), "third-party Wally packages are skipped");
  assert.ok(index.excluded.some((x) => x.path === ".env" && x.reason.startsWith("sensitive")));
  const stored = await fs.readFile(path.join(root, ".playermind", "index.json"), "utf8");
  const cache = await fs.readFile(path.join(root, ".playermind", "cache", "files.json"), "utf8");
  for (const blob of [stored, cache, JSON.stringify(findings)]) {
    assert.ok(!blob.includes("fixture-not-a-real"), "secret values never reach playermind storage");
  }
});

test("user exclusions from config and .playermindignore", async () => {
  const root = await fixture("simulator");
  const e = new Engine(root);
  await e.ws.init();
  await write(root, ".playermind/config.json", JSON.stringify({ version: 1, exclude: ["src/client/"] }));
  await write(root, ".playermindignore", "src/server/Inventory.luau\n");
  const { index } = await e.analyze();
  assert.ok(!index.files.some((f) => f.path.startsWith("src/client/")));
  assert.ok(!index.files.some((f) => f.path === "src/server/Inventory.luau"));
});

test("incremental indexing reuses unchanged files and re-reads changed ones", async () => {
  const root = await fixture("simulator");
  const e = new Engine(root);
  await e.ws.init();
  const cold = await e.analyze();
  assert.equal(cold.index.stats.filesReused, 0);
  const first = await e.analyze();
  assert.equal(first.index.stats.filesReused, first.index.stats.filesScanned - 1, "only the Rojo project is always re-read");
  await write(root, "src/shared/Config.luau", (await fs.readFile(path.join(root, "src/shared/Config.luau"), "utf8")).replace("Price = 50", "Price = 75"));
  const second = await e.analyze();
  assert.equal(second.index.stats.filesReused, second.index.stats.filesScanned - 2);
  assert.equal(second.index.economy!.items[0]!.cost, 75);
});

test("compact summary is far smaller than the source it describes", async () => {
  const { index, journeys } = await analyzed("simulator");
  const summary = indexSummary(index, journeys);
  const sourceBytes = index.files.reduce((n, f) => n + f.size, 0);
  assert.ok(summary.length < sourceBytes, `summary ${summary.length} chars vs ${sourceBytes} source bytes`);
  assert.ok(summary.includes("Coins") && summary.includes("src/shared/Config.luau"));
});
