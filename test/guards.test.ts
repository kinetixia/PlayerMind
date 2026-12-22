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

const REGISTRY = "local Remote = game.ReplicatedStorage.Pick\nRemote.OnServerEvent:Connect(function(player, id, other)\nBODY\nend)";
const handler = (body: string) => analyzeLuauFile("a.server.luau", REGISTRY.replace("BODY", body), "server").facts.remoteHandlers[0]!;
const target = (body: string) => handler(body).writeEvidence!.filter((w) => w.param === "id");
test("an entry in a table says that a key is known, never that the player may use it", () => {
  for (const body of [
    "if not Plots[id] then return end\nPlots[id].Coins.Value = 5",
    "if Plots[id] then Plots[id].Coins.Value = 5 end",
    "if Plots[id] ~= nil then\nPlots[id].Coins.Value = 5\nend",
    "local plot = Plots[id]\nif not plot then return end\nPlots[id].Coins.Value = 5",
    "local plot: Plot? = Plots[id]\nif not plot then return end\nplot.Coins.Value = 5",
    "local plot = Plots[id] if not plot then return end plot:Destroy()",
    "local plot = Plots:FindFirstChild(id)\nif not plot then return end\nplot:Destroy()",
    "local plot = Plots[id]\nif not plot then return end\nplot.Data.Coins += 5",
    "local plot = Plots[id]\nif not plot then return end\nplot:SetAttribute(\"Coins\", 5)",
    // An owner is compared, but not the caller, not this entry or not on every way to the write.
    "local plot = Plots[id]\nif plot.Owner == other then plot:Destroy() end",
    "if Plots[other].Owner ~= player then return end\nPlots[id].Coins.Value = 5",
    "local plot = Plots[id]\nif plot.Owner == player then print(1) end\nplot:Destroy()",
    "local plot = Plots[id]\nif plot.Owner ~= player then print(1) end\nplot:Destroy()",
    "local plot = Plots[id]\nif plot.Visitor == player then plot:Destroy() end",
    "local plot = Plots[id] or Plots[player]\nif plot.Owner ~= player then return end\nPlots[id].Coins.Value = 5",
    "local plot = Plots[id]\nid = other\nif plot.Owner ~= player then return end\nPlots[id].Coins.Value = 5",
    // The caller's own table, but not of things that are the caller's.
    "if not Banned[player][id] then return end\nPlots[id].Coins.Value = 5",
    "local party = Party.get(player)\nif not party.Members[id] then return end\nPlots[id].Coins.Value = 5",
    "local data = Data[other]\nif not data.Pets[id] then return end\nlocal data = Data[player]\ndata.Pets[id].Coins.Value = 5",
  ]) {
    const rows = target(body);
    assert.ok(rows.length && rows.every((w) => !w.authorized && w.unknown), body + JSON.stringify(rows));
    assert.equal(handler(body).allChecked, false, body);
  }
});
test("an entry that names the caller, or lies in the caller's own data, does count", () => {
  for (const body of [
    "local plot = Plots[id]\nif not plot or plot.Owner ~= player then return end\nplot:Destroy()",
    "local plot = Plots:FindFirstChild(id)\nif plot and plot:GetAttribute(\"OwnerId\") == player.UserId then plot:Destroy() end",
    "if Plots[id] ~= player then return end\nPlots[id].Coins.Value = 5",
    "if player.UserId ~= Plots[id].OwnerId then return end\nPlots[id].Coins.Value = 5",
    "local owner = Plots[id].Owner.Value\nif owner ~= player then return end\nPlots[id].Coins.Value = 5",
    "if not Owned[player][id] then return end\nPets[id].Level.Value = 5",
    "if not Owned[player.UserId].Pets[id] then return end\nPets[id].Level.Value = 5",
    "local data = Data.get(player)\nlocal pet = data.Pets[id]\nif not pet then return end\npet.Level.Value = 5",
    "local data = Data[player]\nif data.Pets[id] == nil then return end\ndata.Pets[id].Level.Value = 5",
  ]) assert.ok(target(body).every((w) => w.authorized) && target(body).length, body + JSON.stringify(target(body)));
});
test("a table lookup alone is reported where it guards the same table, and an allow-list still limits the choice", async (t) => {
  const root = await fixture("simulator");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const e = new Engine(root);
  await e.ws.init();
  const run = async (body: string) => {
    await write(root, "src/server/Pick.server.luau", REGISTRY.replace("BODY", body));
    const { index } = await e.analyze();
    const found = (await e.frictionFindings()).findings.filter((f) => f.rule === "integrity/client-chosen-target" && f.provenance.sources[0]!.file.includes("Pick"));
    return { found, writes: index.contracts!.writes!.filter((w) => w.file.includes("Pick")), gate: (await opGate(root, { severity: "critical" })).text };
  };
  const steal = await run("if not Plots[id] then return end\nPlots[id].Coins.Value = 5");
  assert.deepEqual(steal.found.map((f) => f.severity), ["medium"]);
  assert.match(JSON.stringify(steal.found[0]), /not that it belongs to the player/);
  assert.match(steal.gate, /Pick\.server\.luau.*only checks that the entry exists/);
  const listed = await run("if not ALLOWED[id] then return end\nplayer.leaderstats[id].Value += 1");
  assert.deepEqual(listed.found, []);
  assert.ok(listed.writes.some((w) => w.existsOnly && w.unknown));
});
