import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs, readFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Engine } from "../src/engine.js";
import { opGate } from "../src/gate.js";
import { opSecurity } from "../src/ops-intel.js";
import { REPO, write } from "./helpers.js";

const cases = JSON.parse(readFileSync(path.join(REPO,"test/luau-corpus.json"),"utf8")) as {source:string; expect:string; name:string}[];
const writeState = "player.leaderstats.Coins.Value = amount";
const checked = 'if typeof(amount) ~= "number" or amount ~= amount or amount < 1 or amount > 10 then return end\n  ' + writeState;
for (const c of cases) test("callback corpus · " + c.name, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"pm-callback-"));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const body = c.source.replaceAll("EVENT","OnServerEvent").replaceAll("BODY",writeState).replaceAll("SAFE",checked);
  await write(root,"src/server/Shop.server.luau",'local rs = game:GetService("ReplicatedStorage"):WaitForChild("Buy")\n'+body);
  await write(root,"default.project.json",JSON.stringify({name:"shop",tree:{$className:"DataModel",ServerScriptService:{$path:"src/server"}}}));
  const e = new Engine(root);
  await e.ws.init();
  const {index,findings} = await e.analyze();
  const r = index.contracts!;
  assert.equal(findings.some(f=>f.rule==="integrity/unvalidated-remote-write"),c.expect==="hit");
  assert.equal(!!r.coverage?.reasons.length,c.expect==="unknown");
  if (c.expect==="unknown") {
    assert.match((await opSecurity(root)).text,/UNKNOWN .*Shop\.server\.luau:\d+/);
    assert.match((await opGate(root,{severity:"critical"})).text,/HOLD/);
  }
  if (c.name==="safe table") {
    assert.equal(r.remotes.followed,1);
    assert.match((await opGate(root,{requireCritical:true})).text,/NOT_VERIFIED/);
  }
});
test("indexed invoke callbacks and transitive unknown dependencies", async t=>{
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"pm-invoke-"));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  await write(root,"default.project.json",JSON.stringify({name:"shop",tree:{$className:"DataModel",ServerScriptService:{$path:"src/server"}}}));
  await write(root,"src/server/Adapter.luau","return require(choose())");
  await write(root,"src/server/Main.server.luau",`local remote = game.ReplicatedStorage.Buy
local adapter = require(script.Parent.Adapter)
local key = "OnServerInvoke"
local jobs = { buy = function(player, amount)
  ${writeState}
end }
remote[key] = jobs["buy"]`);
  const engine = new Engine(root);
  await engine.ws.init();
  const {index,findings} = await engine.analyze();
  assert.ok(findings.some(f=>f.rule==="integrity/unvalidated-remote-write"));
  assert.equal(index.contracts!.coverage!.criticalUnknown,1);
  assert.match((await opGate(root)).text,/Adapter\.luau:1/);
});

test("unknown persistence is held even when no issue reaches the selected threshold",async t=>{
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"pm-unknown-"));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  await write(root,"src/server/Main.server.luau","game:BindToClose(external.save)");
  const engine = new Engine(root);
  await engine.ws.init();
  await engine.analyze();
  const result = await opGate(root,{severity:"critical"});
  assert.match(result.text,/HOLD/);
  assert.match(result.text,/NOT_VERIFIED/);
});
