// Property and regression tests for untrusted input: the lexer must terminate
// and keep line numbers sane on anything, and nothing a project contains may
// reach a terminal as a control sequence.

import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { tokenize } from "../src/luau/lexer.js";
import { analyzeLuauFile } from "../src/analyze/fileAnalysis.js";
import { scanProject } from "../src/scan/scanner.js";
import { stripControl } from "../src/util/redact.js";
import { REPO, write } from "./helpers.js";

// small deterministic PRNG so failures reproduce
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const PIECES = ["local", "function", "end", "if", "then", "else", "(", ")", "{", "}", "[", "]", "[[", "]]", "[==[", "]==]", "--", "--[[", '"', "'", "`", "\\", "\\z", "\\u{", "\n", " ", "\t", "=", "==", "~=", "+=", ".", ":", ",", "..", "...", "0x", "1e", "5", "x", "remote", "OnServerEvent", "Connect", "require", "script", "Parent", "pcall", "GetAsync", "Value", "ż", "\u0000", "\u001b[31m", "\r\n"];

test("lexer and file analysis terminate with sane line numbers on random input", () => {
  const rand = rng(20261217);
  for (let round = 0; round < 400; round++) {
    let src = "";
    const len = Math.floor(rand() * 200);
    for (let k = 0; k < len; k++) src += PIECES[Math.floor(rand() * PIECES.length)];
    const lines = src.split("\n").length;
    const toks = tokenize(src);
    let prev = 1;
    for (const t of toks) {
      assert.ok(t.line >= prev && t.line <= lines, `line ${t.line} out of order/range for input ${JSON.stringify(src)}`);
      prev = t.line;
    }
    assert.equal(toks[toks.length - 1]!.type, "eof");
    // deterministic
    assert.deepEqual(tokenize(src), toks);
    // the full per-file analysis must not throw either
    analyzeLuauFile("Fuzz.server.luau", src, "server");
  }
});

test("lexer: \\z escapes, numeric escapes, nested interpolation and unterminated strings", () => {
  const toks = tokenize('local a = "x\\z\n   y\\u{48}\\x41\\065" local b = `{`in {c}`} {d}` local e = "open\nlocal f = 1');
  const strs = toks.filter((t) => t.type === "string").map((t) => t.value);
  assert.deepEqual(strs.slice(0, 2), ["xyHAA", "{`in {c}`} {d}"]);
  assert.equal(toks.find((t) => t.value === "b")?.line, 2);
  assert.equal(toks.find((t) => t.value === "f")?.line, 3, "an unterminated string must not swallow the next line");
  // hostile nesting must not overflow the stack
  const deep = tokenize("local a = " + "`{".repeat(200_000) + "\nprint(1)");
  assert.equal(deep.at(-1)?.type, "eof");
});

test("control sequences are stripped from text that leaves PlayerMind", () => {
  assert.equal(stripControl("a\u001b[31mred\u001b[0m\u001b]0;title\u0007b\u0000c\n\td"), "aredbc\n\td");
});

test("the CLI never prints terminal escapes taken from project file names or strings", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pm-esc-"));
  await write(root, "default.project.json", JSON.stringify({ name: "x", tree: { $className: "DataModel", ServerScriptService: { $path: "src/server" } } }));
  await write(root, "src/server/a\u001b[31mRED.server.luau", 'local DataStoreService = game:GetService("DataStoreService")\nlocal s = DataStoreService:GetDataStore("\u001b]0;pwned\u0007")\ns:GetAsync("k")\n');
  const cli = path.join(REPO, "dist", "cli.js");
  execFileSync(process.execPath, [cli, "init", "--root", root]);
  const out = execFileSync(process.execPath, [cli, "friction", "--no-html", "--root", root]).toString();
  assert.ok(out.includes("GetAsync"), out);
  assert.ok(!/[\u001b\u0007]/.test(out), "escape characters reached the terminal");
  const md = await fs.readFile(path.join(root, ".playermind", "reports", "latest.md"), "utf8").catch(async () => {
    const dir = path.join(root, ".playermind", "reports");
    const f = (await fs.readdir(dir)).find((x) => x.endsWith(".md"))!;
    return fs.readFile(path.join(dir, f), "utf8");
  });
  assert.ok(!/[\u001b\u0007]/.test(md), "escape characters reached the Markdown report");
});

test("remote handlers: aliases, Once/ConnectParallel, table-field handlers and typed params are followed", () => {
  const head = 'local Remote = game:GetService("ReplicatedStorage"):WaitForChild("Buy")\n';
  const handler = (body: string) => {
    const f = analyzeLuauFile("H.server.luau", head + body, "server");
    assert.equal(f.facts.remoteHandlers.length, 1, body);
    return f.facts.remoteHandlers[0]!;
  };
  // missed before: the client's value reached Coins through an alias, another connect method or a table field
  for (const body of [
    "Remote.OnServerEvent:Connect(function(player, amount)\n  local n = amount\n  player.leaderstats.Coins.Value += n\nend)",
    "Remote.OnServerEvent:Connect(function(player, amount)\n  local n = amount :: number\n  player.leaderstats.Coins.Value += n\nend)",
    "Remote.OnServerEvent:Once(function(player, amount)\n  player.leaderstats.Coins.Value += amount\nend)",
    "Remote.OnServerEvent:ConnectParallel(function(player, amount)\n  player.leaderstats.Coins.Value += amount\nend)",
    "local Shop = {}\nfunction Shop.onBuy(player, amount)\n  player.leaderstats.Coins.Value += amount\nend\nRemote.OnServerEvent:Connect(Shop.onBuy)",
    "local Shop = {}\nShop.onBuy = function(player, amount)\n  player.leaderstats.Coins.Value += amount\nend\nRemote.OnServerEvent:Connect(Shop.onBuy)",
    "local Shop = {}\nfunction Shop:onBuy(player, amount)\n  player.leaderstats.Coins.Value += amount\nend\nRemote.OnServerEvent:Connect(function(...) Shop:onBuy(...) end)",
    "local function give(player, amount)\n  player.leaderstats.Coins.Value += amount\nend\nRemote.OnServerEvent:Connect(function(player, ...) return give(player, ...) end)",
  ]) {
    const h = handler(body);
    assert.ok(h.unvalidatedWrites.length > 0, `missed: ${body}`);
  }
  // a check on the original carries over to the alias; tonumber alone is a type check, not a bound
  const checked = handler("Remote.OnServerEvent:Connect(function(player, amount)\n  if typeof(amount) ~= \"number\" or amount ~= amount or amount < 1 or amount > 10 then return end\n  local n = amount\n  player.leaderstats.Coins.Value += n\nend)");
  assert.deepEqual(checked.unvalidatedWrites, []);
  assert.deepEqual(checked.unboundedNumbers ?? [], []);
  const toNum = handler("Remote.OnServerEvent:Connect(function(player, raw)\n  local amount = tonumber(raw)\n  if not amount then return end\n  player.leaderstats.Coins.Value -= amount\nend)");
  assert.equal(toNum.unboundedNumbers?.[0]?.param, "amount");
  assert.equal(toNum.unboundedNumbers?.[0]?.noFloor, true);
  // complex type annotations don't create fake parameters
  const typed = handler("Remote.OnServerEvent:Connect(function(player: Player, items: {string}, cb: (number) -> (), opts: {[string]: number}?)\nend)");
  assert.deepEqual(typed.params, ["player", "items", "cb", "opts"]);
  // a target picked inside the player's own data is reported as such; one rooted at a client value is not
  const own = handler("Remote.OnServerEvent:Connect(function(plr, slot, skill)\n  plr.CharInfo.HotbarSkills[slot].Value = skill\nend)");
  assert.deepEqual(own.clientTargets?.map((t) => [t.param, !!t.ownScope]), [["slot", true]]);
  const other = handler("Remote.OnServerEvent:Connect(function(plr, target, slot, v)\n  target.CharInfo.Slots[slot].Value = v\nend)");
  assert.ok(other.clientTargets?.every((t) => !t.ownScope));
  // math.clamp passes NaN through in Luau, so it bounds the value but doesn't make it NaN-safe
  const clamped = handler("Remote.OnServerEvent:Connect(function(player, amount)\n  if typeof(amount) ~= \"number\" then return end\n  amount = math.clamp(amount, 1, 10)\n  player.leaderstats.Coins.Value -= amount\n  if amount > 5 then end\nend)");
  assert.deepEqual(clamped.unboundedNumbers ?? [], [], "clamp still counts as both bounds");
});

test("the total-size cap stops at the same file on a cold and a warm scan", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pm-cap-"));
  for (let i = 0; i < 20; i++) await write(root, `src/server/F${String(i).padStart(2, "0")}.server.luau`, `print(${i})\n` + "-- padding\n".repeat(20));
  const cold = await scanProject(root, { exclude: [], maxFileBytes: 1_000_000, maxTotalBytes: 2_000 });
  assert.ok(cold.excluded.some((x) => /more than/.test(x.reason)), "cap hit");
  const previous = new Map(cold.files.map((f) => [f.path, f]));
  const warm = await scanProject(root, { exclude: [], maxFileBytes: 1_000_000, maxTotalBytes: 2_000, previous });
  assert.deepEqual(warm.files.map((f) => f.path).sort(), cold.files.map((f) => f.path).sort());
  assert.ok(warm.files.every((f) => f.reused), "nothing new is read on the warm run");
});
