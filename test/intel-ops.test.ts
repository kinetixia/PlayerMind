// Security report, system map, update impact and player swarm, end to end on small projects.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Engine } from "../src/engine.js";
import { opSecurity, opMap, opImpact, opSwarm, opEconomy } from "../src/ops-intel.js";
import { write } from "./helpers.js";

const ROJO = JSON.stringify({ name: "ops", tree: { $className: "DataModel", ServerScriptService: { $path: "src/server" }, ReplicatedStorage: { $path: "src/shared" }, StarterPlayer: { StarterPlayerScripts: { $path: "src/client" } } } });

const FILES: Record<string, string> = {
  "src/shared/Config.luau": "return {\n  CoinsPerClick = 5,\n  Upgrades = {\n    { Name = \"Gloves\", Price = 50, Multiplier = 2 },\n    { Name = \"Boots\", Price = 400, Multiplier = 3 },\n  },\n}\n",
  "src/shared/Wallet.luau": "local Wallet = {}\nfunction Wallet.add(player, amount)\n  player.leaderstats.Coins.Value += amount\nend\nreturn Wallet\n",
  "src/server/Remotes.server.luau": 'local RS = game:GetService("ReplicatedStorage")\nlocal Wallet = require(RS.Wallet)\nRS:WaitForChild("Collect").OnServerEvent:Connect(function(player, amount)\n  Wallet.add(player, amount)\nend)\n',
  "src/client/Hud.client.luau": 'local RS = game:GetService("ReplicatedStorage")\nscript.Parent.MouseButton1Click:Connect(function()\n  RS:WaitForChild("Collect"):FireServer(5)\nend)\n',
};

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" } }).toString();
}

async function project(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pm-ops-"));
  await write(root, "default.project.json", ROJO);
  for (const [rel, text] of Object.entries(FILES)) await write(root, rel, text);
  const e = new Engine(root);
  await e.ws.init();
  return root;
}

test("security report keeps confirmed, possible and live apart and never claims a reproduction", async () => {
  const root = await project();
  const r = await opSecurity(root);
  assert.match(r.text, /Nothing below was reproduced in a running game/);
  assert.match(r.text, /## Possible[^\n]*\(1\)/);
  assert.match(r.text, /Wallet\.add\(\)/);
  assert.match(r.text, /attacker needs: /);
  assert.equal((r.data as { live: number }).live, 0);
  await fs.rm(root, { recursive: true, force: true });
});

test("system map follows a remote from the client to the module that writes, and lists dependents", async () => {
  const root = await project();
  const m = await opMap(root);
  assert.match(m.text, /Collect: fired from src\/client\/Hud\.client\.luau:3 \| handled at src\/server\/Remotes\.server\.luau:3 \| unchecked client arguments/);
  assert.match(m.text, /reaches Wallet\.add\(\) -> writes server state at src\/shared\/Wallet\.luau:3/);
  const f = await opMap(root, { file: "src/shared/Wallet.luau" });
  assert.match(f.text, /Required by \(1\): src\/server\/Remotes\.server\.luau/);
  // Wallet -> Remotes (require) -> Hud (shared remote name)
  assert.deepEqual((f.data as { affected: string[] }).affected, ["src/client/Hud.client.luau", "src/server/Remotes.server.luau", "src/shared/Wallet.luau"]);
  await assert.rejects(opMap(root, { file: "nope.luau" }), /isn't in the index/);
  await fs.rm(root, { recursive: true, force: true });
});

test("update impact: a fix in one module resolves the exploit, a price change shows up, git is untouched", async () => {
  const root = await project();
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  await write(root, "src/shared/Wallet.luau", 'local Wallet = {}\nfunction Wallet.add(player, amount)\n  if typeof(amount) ~= "number" or amount ~= amount or amount < 1 or amount > 10 then return end\n  player.leaderstats.Coins.Value += amount\nend\nreturn Wallet\n');
  await write(root, "src/shared/Config.luau", FILES["src/shared/Config.luau"]!.replace("Price = 400", "Price = 300"));
  const r = await opImpact(root);
  const d = r.data as { modified: string[]; reach: string[]; resolved: string[]; introduced: string[]; priceChanges: string[] };
  assert.deepEqual(d.modified.sort(), ["src/shared/Config.luau", "src/shared/Wallet.luau"]);
  assert.ok(d.reach.includes("src/client/Hud.client.luau"), JSON.stringify(d.reach));
  assert.match(r.text, /## Security: 1 resolved, 0 new/);
  assert.deepEqual(d.priceChanges, ["Boots: 400 -> 300"]);
  assert.equal(git(root, "rev-list", "--count", "HEAD").trim(), "1");
  await assert.rejects(opImpact(root, { base: "--output=/tmp/x" }), /must not start with|invalid git revision/);
  await fs.rm(root, { recursive: true, force: true });
});

test("player swarm: six agents, every conclusion tagged, exploit hunter sees the chain", async () => {
  const root = await project();
  const r = await opSwarm(root);
  const reports = r.data as { agent: string; conclusions: { tag: string; text: string }[] }[];
  assert.deepEqual(reports.map((x) => x.agent), ["New player", "Casual player", "Competitive player", "Exploit hunter", "Free-to-play player", "Advanced player"]);
  for (const rep of reports) for (const c of rep.conclusions) assert.ok(["code", "calculated", "hypothesis", "live test needed"].includes(c.tag));
  assert.ok(reports.find((x) => x.agent === "Exploit hunter")!.conclusions.some((c) => /Wallet\.add/.test(c.text)));
  // 5 coins x 20 actions/min = 100/min: the first upgrade (50) after 30 s
  assert.ok(reports.find((x) => x.agent === "New player")!.conclusions.some((c) => c.tag === "calculated" && /Gloves, 50\) after 30 s/.test(c.text)), JSON.stringify(reports[0]));
  const eco = await opEconomy(root);
  assert.match(eco.text, /Gloves \(50, multiplier 2/);
  await fs.rm(root, { recursive: true, force: true });
});
