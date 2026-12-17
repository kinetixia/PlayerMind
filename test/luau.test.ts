import { test } from "node:test";
import assert from "node:assert/strict";
import { tokenize } from "../src/luau/lexer.js";
import { extractModuleConstants, flatten, lookup } from "../src/luau/table.js";

test("lexer skips comments and keeps string contents out of code tokens", () => {
  const src = `-- require(script.Fake)\n--[[ multi\nline require(x) ]]\nlocal s = "require(y)"\nlocal t = [==[\nlong ]] string\n]==]\nlocal n = 0x1F + 1_000`;
  const toks = tokenize(src);
  const names = toks.filter((t) => t.type === "name").map((t) => t.value);
  assert.ok(!names.includes("require"), "require inside comments/strings must not become a name token");
  const strs = toks.filter((t) => t.type === "string").map((t) => t.value);
  assert.deepEqual(strs, ["require(y)", "long ]] string\n"]);
  const nums = toks.filter((t) => t.type === "number").map((t) => t.value);
  assert.deepEqual(nums, ["0x1F", "1_000"]);
  const local = toks.find((t) => t.value === "n");
  assert.equal(local?.line, 8, "line numbers survive long comments and long strings");
});

test("lexer handles escapes and interpolated strings", () => {
  const toks = tokenize('local a = "a\\"b" local b = `x{1}y`');
  assert.deepEqual(toks.filter((t) => t.type === "string").map((t) => t.value), ['a"b', "x{1}y"]);
});

test("constant extraction: returned table, arithmetic, field assignments, locals", () => {
  const src = `
local BASE = 10
local Config = {}
Config.Reward = BASE * 2
Config.Items = {
  { Name = "Sword", Price = BASE + 5 },
  { Name = "Shield", Price = -(-30) },
}
Config.Nested = { Deep = { Value = 2 ^ 3 } }
Config.Fn = function() return 1 end
Config.Dynamic = math.random(1, 2)
return Config`;
  const mc = extractModuleConstants(src);
  assert.equal(mc.returnedName, "Config");
  const flat = Object.fromEntries(flatten(mc.returned!).map((f) => [f.path, f.value]));
  assert.deepEqual(flat["Reward"], { kind: "number", value: 20, line: 4 });
  assert.equal((flat["Items[1].Price"] as { value: number }).value, 15);
  assert.equal((flat["Items[2].Price"] as { value: number }).value, 30);
  assert.equal((flat["Nested.Deep.Value"] as { value: number }).value, 8);
  assert.equal(flat["Dynamic"]!.kind, "expr", "calls stay opaque instead of being guessed");
  assert.equal(flat["Fn"]!.kind, "expr");
});

test("constant extraction never executes code and survives malformed input", () => {
  const mc = extractModuleConstants(`local t = { a = 1, b = ( , c = 3 } return t`);
  assert.ok(mc.returned);
  assert.equal((lookup(mc.returned!, "a") as { value: number }).value, 1);
});

test("tables that reference themselves or each other are flattened once, quickly", () => {
  const src = `local Shared = { Price = 10 }\nlocal M = { A = Shared, B = Shared, Shop = { { Name = "Sword", Price = 25 } } }\nM.self = M\nreturn M\n`;
  const mc = extractModuleConstants(src);
  const started = Date.now();
  const leaves = flatten(mc.returned!);
  assert.ok(Date.now() - started < 200);
  assert.ok(leaves.length < 20);
  assert.ok(leaves.some((l) => l.path === "Shop[1].Price"));
});
