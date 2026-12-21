import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeLuauFile } from "../src/analyze/fileAnalysis.js";
import { Engine } from "../src/engine.js";
import { simulateEconomy } from "../src/economy/simulate.js";
import { BUILTIN_PROFILES } from "../src/profiles/index.js";
import { certaintyOf } from "../src/report/verdict.js";
import { opSecurity } from "../src/ops-intel.js";
import { write } from "./helpers.js";

const facts = (source: string) => analyzeLuauFile("Main.server.luau",source,"server").facts;
const store = 'local store = game:GetService("DataStoreService"):GetDataStore("save")\n';
const grant = "return Enum.ProductPurchaseDecision.PurchaseGranted";
const retry = "return Enum.ProductPurchaseDecision.NotProcessedYet";
const receipt = (body: string) => `MPS.ProcessReceipt = function(info)\n${body}\nend`;
const save = "local function save(p) pcall(function() store:UpdateAsync(p.UserId,function() return 1 end) end) end\n";
const leave = store + save + "game.Players.PlayerRemoving:Connect(save)\n";
const load = "game.Players.PlayerAdded:Connect(function(p) pcall(function() store:GetAsync(p.UserId) end) end)\n";
const close = (body: string) => `game:BindToClose(function()\n${body}\nend)`;

async function project(t: TestContext, source: string) {
  const root = await mkdtemp(join(tmpdir(),"pm-life-"));
  t.after(() => rm(root,{force:true,recursive:true}));
  await write(root,"default.project.json",JSON.stringify({name:"Test",tree:{$className:"DataModel",ServerScriptService:{$path:"src/server"}}}));
  await write(root,"src/server/Main.server.luau",source);
  const engine = new Engine(root);
  await engine.ws.init();
  return {engine,root,...await engine.analyze()};
}

test("comments, normal strings, unrelated fields and dormant functions cannot establish a receipt check",()=>{
  for (const s of ['print("PurchaseId")','print("{info.PurchaseId}")',"-- info.PurchaseId","print(other.PurchaseId)","local function unused() print(info.PurchaseId) end"]) {
    const rc = facts(receipt(s+"\n"+grant)).receipt!;
    assert.equal(rc.readsPurchaseId,false,s);
    assert.equal(rc.observation,"no-id",s);
  }
  for (const s of ['print(info["PurchaseId"])','local id = info.PurchaseId','print(info.PurchaseId)']) {
    assert.equal(facts(receipt(s+"\n"+grant)).receipt?.observation,"id-only");
  }
  assert.equal(facts(receipt(retry)).receipt?.observation,"retry-only");
  assert.equal(facts(receipt(`if busy then ${retry} end return decision`)).receipt?.observation,"unresolved");
});

test("in-memory guards are identified, including aliases and interpolated keys",()=>{
  for (const key of ["info.PurchaseId",'info["PurchaseId"]','`{info.PlayerId}_{info.PurchaseId}`']) {
    const rc = facts("local seen = {}\n"+receipt(`local id = ${key}\nif seen[id] then ${grant} end\nseen[id] = true\n${grant}`)).receipt!;
    assert.equal(rc.observation,"memory-table");
    assert.equal(rc.durability,"NOT_VERIFIED");
  }
});

test("local receipt helpers are followed with a renamed parameter and multiple arguments",()=>{
  const helper = `local function grant(p,r) print(r.PurchaseId) ${grant} end\nlocal function go(x) return grant(player,x) end\n`;
  const rc = facts(helper+receipt("return go(info)")).receipt!;
  assert.equal(rc.delegated,true);
  assert.equal(rc.observation,"id-only");
  assert.equal(rc.grantLine,1);
  assert.equal(facts(`local function award(info) ${grant} end\nMPS["ProcessReceipt"] = award`).receipt?.observation,"no-id");
  assert.equal(facts("local function go(p) return go(p) end\n"+receipt("return go(info)")).receipt?.observation,"unresolved");
});

test("an unresolved delegation is explicitly unverified in contracts, findings and the security report",async t=>{
  const {root,index,findings} = await project(t,'local Shop = require(script.Parent.Shop)\n'+receipt("return Shop.process(info)"));
  assert.equal(index.contracts?.receipts[0]?.observation,"unresolved");
  const f = findings.find(x=>x.rule==="monetization/receipt-durability-unverified")!;
  assert.equal(certaintyOf(f),"NOT_VERIFIED");
  assert.match((await opSecurity(root)).text,/durable deduplication NOT_VERIFIED/);
});

test("UpdateAsync alone cannot verify either a correct or a faulty transaction",async t=>{
  for (const transform of ["if data[id] then return data end data[id]=true data.coins += 1 return data","data[id]=true data.coins += 1 return data"]) {
    const {index,findings} = await project(t,store+receipt(`local id = info.PurchaseId\nlocal ok = pcall(function() store:UpdateAsync(info.PlayerId,function(data) ${transform} end) end)\nif not ok then ${retry} end\n${grant}`));
    const rc = index.contracts!.receipts[0]!;
    assert.equal(rc.observation,"id-in-update");
    assert.equal(rc.updateGuardAndMark,transform.startsWith("if "));
    assert.equal(rc.durability,"NOT_VERIFIED");
    assert.ok(findings.filter(x=>x.rule.startsWith("monetization/receipt-")).every(x=>certaintyOf(x)==="NOT_VERIFIED"));
  }
  const unrelated = facts(store+receipt(`print(info.PurchaseId) store:UpdateAsync("other",function() return 1 end) ${grant}`));
  assert.equal(unrelated.receipt?.observation,"id-only");
});

test("an empty shutdown callback cannot make a full load and leave path pass",async t=>{
  const {engine,index,findings} = await project(t,leave+load+close(""));
  assert.equal(index.contracts?.persistence.shutdown,"no-write");
  assert.equal(index.contracts?.persistence.savesOnLeave,true);
  assert.equal(certaintyOf(findings.find(f=>f.rule==="data/shutdown-save-unverified")!),"NOT_VERIFIED");
  const {run} = await engine.experiment({journeyId:"J-session-flow",profileId:"progression"});
  assert.equal(run.outcome,"inconclusive");
  assert.ok(run.resolveBy?.some(s=>s.includes("NOT_VERIFIED")));
});

test("registration, visible save, background save and completion are separate observations",async t=>{
  const state = (body: string) => facts(leave+close(body)).shutdown?.[0]?.observation;
  assert.equal(state("local function unused() save(p) end"),"no-write");
  assert.equal(state("local function cleanup() print('save') end cleanup()"),"no-write");
  assert.equal(state("task.wait(2)"),"no-write");
  assert.equal(state("Store.finish()"),"unknown");
  assert.equal(state("task.spawn(save,p)"),"detached");
  assert.equal(state("task.delay(1,function() save(p) end)"),"detached");
  assert.equal(state("task.defer(function() save(p) end)"),"detached");
  assert.equal(state("pcall(save,p)"),"write-observed");
  assert.equal(state("pcall(function() save(p) end)"),"write-observed");
  assert.equal(facts(leave+'local BindToClose = "BindToClose"').bindToClose,false);
  assert.equal(facts(leave+'other:BindToClose(save)').bindToClose,false);
  assert.equal(facts(leave+"game:BindToClose(save)").shutdown?.[0]?.observation,"write-observed");
  const {index,findings} = await project(t,leave+load+close("for _,p in game.Players:GetPlayers() do save(p) end"));
  assert.equal(index.contracts?.persistence.completion,"NOT_VERIFIED");
  assert.equal(index.contracts?.persistence.shutdown,"write-observed");
  assert.ok(!findings.some(f=>f.rule==="data/shutdown-save-unverified" || f.rule==="data/no-bindtoclose"));
});

test("an additional cleanup handler does not erase a visible shutdown save",async t=>{
  const {index,findings} = await project(t,leave+close("print('bye')")+"\n"+close("save(p)"));
  assert.equal(index.contracts?.persistence.shutdown,"write-observed");
  assert.ok(!findings.some(f=>f.rule==="data/shutdown-save-unverified"));
});

test("temporary storage and an unrelated save elsewhere are insufficient evidence",()=>{
  const memory = 'local mem = game:GetService("MemoryStoreService"):GetSortedMap("items")\n';
  assert.equal(facts(leave+memory+close("mem:SetAsync('a',1,5)")).shutdown?.[0]?.observation,"unknown");
  assert.equal(facts(store+save+"game.Players.PlayerRemoving:Connect(function() end)").leave?.[0]?.observation,"no-write");
});

test("first purchase distinguishes complete actions and passive accrual",()=>{
  const profile = BUILTIN_PROFILES[0]!;
  const calc = (cost: number, reward=10, passive=0, start=0, apm=60) => simulateEconomy({
    startingAmount:start,rewardPerAction:reward,passiveIncomePerSecond:passive,confidence:"high",notes:[],
    items:[{path:"Boost",name:"Boost",cost,source:{file:"prices.luau",lineStart:1,lineEnd:1}}],
  },{...profile,params:{...profile.params,actionsPerMinute:apm}});
  assert.equal(calc(11).actionsToFirstItem,2);
  assert.equal(calc(11).secondsToFirstItem,1.1);
  assert.equal(calc(11).discreteSecondsToFirstItem,2);
  assert.equal(calc(11).schedule[0]?.atSecond,1.1);
  assert.equal(calc(11,10,0,1).discreteSecondsToFirstItem,1);
  assert.equal(calc(11,10,0,11).discreteSecondsToFirstItem,0);
  assert.equal(calc(11,10,0,0,0).discreteSecondsToFirstItem,null);
  assert.equal(calc(11,10,2,0,0).discreteSecondsToFirstItem,5.5);
  assert.equal(calc(11,10,2).discreteSecondsToFirstItem,1);
  assert.equal(calc(13,10,2).discreteSecondsToFirstItem,1.5);
  assert.equal(calc(1,10,2).discreteSecondsToFirstItem,.5);
  assert.equal(calc(11,10,0,0,30).discreteSecondsToFirstItem,4);
});
