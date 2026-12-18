// Economy intelligence: every number here was worked out by hand first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { economyIntel, economyIntelFindings } from "../src/economy/intel.js";
import { BUILTIN_PROFILES } from "../src/profiles/index.js";
import { Engine } from "../src/engine.js";
import { write } from "./helpers.js";
import type { EconomyModel } from "../src/types.js";

const src = (line: number) => ({ file: "src/shared/Config.luau", lineStart: line, lineEnd: line });

const MODEL: EconomyModel = {
  currency: "Coins",
  startingAmount: 0,
  rewardPerAction: 10,
  items: [
    { path: "Upgrades[1].Price", name: "Gloves", cost: 100, effect: { kind: "multiplier", value: 2, key: "Multiplier" }, source: src(3) },
    { path: "Upgrades[2].Price", name: "Belt", cost: 300, effect: { kind: "multiplier", value: 2, key: "Multiplier" }, source: src(4) },
    { path: "Upgrades[3].Price", name: "Dropper", cost: 1000, effect: { kind: "income", value: 5, key: "Income" }, source: src(5) },
    { path: "Upgrades[4].Price", name: "Crown", cost: 5000, effect: { kind: "multiplier", value: 3, key: "Multiplier" }, source: src(6) },
  ],
  confidence: "high",
  notes: [],
  extras: {
    paid: [{ path: "Passes.Double.RobuxPrice", name: "2x Coins", robux: 199, effect: { kind: "multiplier", value: 2, key: "Multiplier" }, source: src(20) }],
    sells: [{ path: "Swords[1].SellPrice", name: "Sword", sell: 120, cost: 100, source: src(10) }],
    odds: [{ group: "Eggs.Basic.Pets", entries: [{ name: "Cat", weight: 90, path: "a" }, { name: "Fox", weight: 9, path: "b" }, { name: "Dragon", weight: 1, path: "c" }], price: 50, source: src(30) }],
  },
};

test("economy intel: payback, useless and dominated upgrades, loops, odds and free-to-play", () => {
  const x = economyIntel(MODEL, BUILTIN_PROFILES);
  // progression pace: 45 actions/min x 10 = 7.5 coins/s
  const gloves = x.items.find((i) => i.name === "Gloves")!;
  assert.equal(gloves.gainPerSecond, 7.5);
  assert.equal(gloves.paybackSeconds, 13.33);
  const belt = x.items.find((i) => i.name === "Belt")!;
  assert.match(belt.useless ?? "", /not higher than the x2/);
  // multipliers may stack or apply to different things: no "dominated" verdict for them
  assert.equal(belt.dominatedBy, undefined);
  assert.equal(x.items.find((i) => i.name === "Dropper")!.paybackSeconds, 200);
  assert.equal(x.items.find((i) => i.name === "Crown")!.paybackSeconds, 666.67);
  assert.deepEqual(x.loops.map((l) => [l.name, l.cost, l.sell]), [["Sword", 100, 120]]);
  const egg = x.odds[0]!;
  assert.equal(egg.scale, "percent");
  assert.equal(egg.rarest.name, "Dragon");
  assert.equal(egg.rarest.expectedOpens, 100);
  assert.equal(egg.expected!.currency, 5000);
  assert.equal(egg.expected!.secondsByProfile.progression, 666.67);
  assert.equal(x.freeVsPaid?.multiplier, 2);
  const prog = x.freeVsPaid!.byProfile.find((b) => b.profileId === "progression")!;
  assert.ok(prog.paid! < prog.free!, JSON.stringify(prog));
  // shop order at 7.5/s: Gloves at 13.33 s, then 15/s: Belt +20 s, Dropper +66.67 s (20/s after), Crown +250 s
  const p = x.profiles.find((q) => q.profileId === "progression")!;
  assert.equal(p.allItemsAt, 350);
  const rules = economyIntelFindings(x).map((f) => f.rule).sort();
  // everything is owned after 350 s, under a quarter of the 30 min progression session;
  // "adds nothing" stays a calculation in the report, not a finding (wrong 8 of 8 times on real games)
  assert.deepEqual(rules, ["economy/content-runs-out", "economy/sell-loop"]);
});

test("economy intel: dominated only for flat income with different names; low-confidence configs don't claim content runs out", () => {
  const items = [
    { path: "D[1].Price", name: "Dropper", cost: 1000, effect: { kind: "income" as const, value: 5, key: "Income" }, source: src(5) },
    { path: "D[2].Price", name: "Rusty Dropper", cost: 1200, effect: { kind: "income" as const, value: 4, key: "Income" }, source: src(6) },
    { path: "D[3].Price", name: "Dropper", cost: 1500, effect: { kind: "income" as const, value: 5, key: "Income" }, source: src(7) },
  ];
  const x = economyIntel({ ...MODEL, items, extras: undefined }, BUILTIN_PROFILES);
  assert.equal(x.items[1]!.dominatedBy, "Dropper");
  // two levels of the same item aren't "a cheaper option"
  assert.equal(x.items[2]!.dominatedBy, undefined);
  const low = economyIntel({ ...MODEL, confidence: "medium" }, BUILTIN_PROFILES);
  assert.ok(!economyIntelFindings(low).some((f) => f.rule === "economy/content-runs-out"));
});

test("economy intel: Robux prices stay out of the timeline; sell values, odds and passes are read from config", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pm-intel-"));
  await write(root, "default.project.json", JSON.stringify({ name: "x", tree: { $className: "DataModel", ServerScriptService: { $path: "src/server" }, ReplicatedStorage: { $path: "src/shared" } } }));
  await write(root, "src/shared/Config.luau", `return {
  StartingCoins = 0,
  CoinsPerClick = 10,
  Upgrades = {
    { Name = "Gloves", Price = 100, Multiplier = 2 },
    { Name = "Crown", Price = 5000, Multiplier = 3 },
    { Name = "Coolant", Price = 300, DrainPerSecond = 2 },
  },
  Boosts = {
    { Name = "Lucky Hour", Price = 99 },
  },
  Swords = {
    { Name = "Sword", Price = 100, SellPrice = 150 },
  },
  Passes = {
    { Name = "2x Coins", GamePassId = 123456, Price = 199, Multiplier = 2 },
    { Name = "VIP", RobuxPrice = 499 },
  },
  Eggs = {
    Basic = {
      Price = 50,
      Pets = {
        { Name = "Cat", Chance = 90 },
        { Name = "Fox", Chance = 9 },
        { Name = "Dragon", Chance = 1 },
      },
    },
  },
}
`);
  await write(root, "src/server/Main.server.luau", 'local Config = require(game:GetService("ReplicatedStorage").Config)\nprint(Config)\n');
  const e = new Engine(root);
  await e.ws.init();
  const { index } = await e.analyze();
  await fs.rm(root, { recursive: true, force: true });
  const eco = index.economy!;
  assert.ok(!eco.items.some((i) => i.name === "2x Coins" || i.name === "VIP"), JSON.stringify(eco.items.map((i) => i.name)));
  // a plain Price under Boosts/GamePasses/Products is Robux, not in-game currency
  assert.deepEqual(eco.extras!.paid.map((p) => [p.name, p.robux]).sort(), [["2x Coins", 199], ["Lucky Hour", 99], ["VIP", 499]]);
  // a drain per second is not income
  assert.equal(eco.items.find((i) => i.name === "Coolant")?.effect, undefined);
  assert.deepEqual(eco.extras!.sells.map((s) => [s.name, s.sell, s.cost]), [["Sword", 150, 100]]);
  const egg = eco.extras!.odds[0]!;
  assert.equal(egg.price, 50);
  assert.deepEqual(egg.entries.map((x) => x.name), ["Cat", "Fox", "Dragon"]);
});
