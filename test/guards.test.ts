import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeLuauFile } from "../src/analyze/fileAnalysis.js";
import { Engine } from "../src/engine.js";
import { opGate } from "../src/gate.js";
import { fixture,write } from "./helpers.js";
import { promises as fs } from "node:fs";

const writeValue = "player.leaderstats.Coins.Value = amount";
const source = (body:string)=>"local pulse: RBXScriptSignal = Remote.OnServerEvent\npulse:Connect(function(player, amount)\n"+body.replaceAll("WRITE",writeValue)+"\nend)";
const read = (body:string)=>analyzeLuauFile("a.server.luau",source(body),"server").facts.remoteHandlers[0]!;
const numeric = 'typeof(amount) == "number"';
test("observing a condition or relying on a check outside its branch cannot certify a write",()=>{
  for (const body of [
    `if ${numeric} then print("number") end\nWRITE`,
    `print(${numeric})\nWRITE`,
    `if ${numeric} then return end\nWRITE`,
    `if ${numeric} or ok then\nWRITE\nend`,
    `if not (${numeric}) and ok then return end\nWRITE`,
    `if check then if not (${numeric}) then return end end\nWRITE`,
    `if ${numeric} then print(1) else\nWRITE\nend`,
    `WRITE\nif not (${numeric}) then return end`,
    `if not (${numeric}) then return end\namount = readOther()\nWRITE`,
  ]) {
    const h=read(body);
    assert.equal(h.allChecked,false,body);
    assert.equal(h.writeEvidence![0]!.typeChecked,false,body);
    assert.equal(h.unvalidatedWrites.length,1,body);
  }
});
test("report independent type, finiteness, bounds and server origin at each write",()=>{
  const h=read(`if not (${numeric}) then return end\nWRITE\nif amount ~= amount or amount < 1 or amount > 10 then return end\nWRITE`);
  assert.deepEqual(h.writeEvidence!.map(w=>[w.typeChecked,w.finiteChecked,w.boundsChecked,w.authorized]),[[true,false,false,false],[true,true,true,false]]);
  const scoped=read(`if ${numeric} and amount >= 1 and amount <= 10 then\nWRITE\nend\nWRITE`);
  assert.deepEqual(scoped.writeEvidence!.map(w=>w.finiteChecked),[true,false]);
  assert.equal(read("if not isValid(amount) then return end\nWRITE").writeEvidence![0]!.customValidator,true);
  const local=read("player.leaderstats.Coins.Value = 5");
  assert.equal(local.writeEvidence![0]!.serverDerived,true);
  assert.equal(local.unvalidatedWrites.length,0);
});
test("type checks, limited ranges and opaque validators do not authorize rewards",async t=>{
  const root=await fixture("simulator");
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const e=new Engine(root);
  await e.ws.init();
  for(const body of [
    'if typeof(amount) ~= "number" then return end\nWRITE',
    `if ${numeric} then print("number") end\nWRITE`,
    `if ${numeric} and amount >= 1 and amount <= 10 then\nWRITE\nend`,
    "if not validAmount(amount) then return end\nWRITE",
  ]) {
    await write(root,"src/server/Bonus.server.luau",source(body));
    const {index}=await e.analyze();
    assert.ok(index.contracts!.unverifiedWrites);
    const result=await opGate(root,{severity:"critical"});
    assert.match(result.text,/HOLD/);
    assert.match(result.text,/NOT_VERIFIED .*Bonus\.server\.luau/);
  }
});
test("typed local amounts preserve the original source and earlier guards",()=>{
  const h=read('if typeof(amount) ~= "number" then return end\nlocal n: number = amount\nplayer.leaderstats.Coins.Value = n');
  assert.equal(h.writeEvidence![0]!.typeChecked,true);
  assert.equal(h.writeEvidence![0]!.authorized,false);
  assert.equal(h.allChecked,false);
});
test("sensitive writes follow wrapped expressions and stop before separate statements", () => {
  for (const statement of [
    "player.leaderstats.Coins.Value =\n amount",
    "profile.Data.Coins += (\n amount\n )",
    "player.leaderstats.Coins.Value = 5\n + amount",
    "profile.Data.Coins = math.max(\n 0, amount\n )",
    "player.leaderstats.Coins.Value = if active then\n 5\n else\n amount",
  ]) {
    const handler = read('if typeof(amount) ~= "number" then return end\n' + statement);
    assert.equal(handler.allChecked, false, statement);
    assert.deepEqual(handler.writeEvidence?.map(w => [w.param, w.unknown]), [["amount", true]], statement);
  }
  for (const separator of ["; ", "\n"]) {
    const handler = read("player.leaderstats.Coins.Value = 5" + separator + "print(amount)");
    assert.deepEqual(handler.writeEvidence?.map(w => w.serverDerived), [true]);
  }
});
