import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeLuauFile } from "../src/analyze/fileAnalysis.js";
import { buildEconomy } from "../src/analyze/project.js";
import { validateConfig } from "../src/workspace.js";
import { aggregateMetrics, calibrate } from "../src/metrics.js";
import { BUILTIN_PROFILES } from "../src/profiles/index.js";
import { metricReport } from "../src/report/metrics.js";

const config = analyzeLuauFile("Config.luau",`return {
  ClickReward=2,Shop={Price=20,Currency="Coins",Multiplier=2},
  Craft={Cost=3,Currency="Wood"}, Rebirth={Cost=7,Currency="Gems"},
  Potion={Cost=5},VIP={Price=50,PassId=123},Boost={Price=40,ProductId=45},
  Second={Price=5,RequiredLevel=4}
}`,"module");
const server = analyzeLuauFile("Main.server.luau","local t = require(script.Parent.Config)\nplayer.Energy.Value -= t.Potion.Cost","server");
const edges = [{from:server.path,alias:"t",status:"resolved" as const,resolvedTo:config.path,expression:"require(script.Parent.Config)",line:1}];
const model = buildEconomy([config,server],[],"auto",edges)!;
test("debits, currency, effects, paid items and unlock conditions stay separate",()=>{
  assert.deepEqual(model.costs!.map(c=>[c.kind,c.currency,c.timed]),[
    ["shop","Coins",true],["craft","Wood",false],["rebirth","Gems",false],
    ["energy","Energy",false],["gamepass","Robux",false],["product","Robux",false],["shop",undefined,false],
  ]);
  assert.equal(model.costs![3]!.use?.lineStart,2);
  assert.equal(model.costs![6]!.unlock,"RequiredLevel 4");
  assert.deepEqual(model.items.map(i=>i.effect?.value),[2]);
  assert.deepEqual(model.extras!.paid.map(p=>p.robux),[50,40]);
});
test("mixed currencies, conflicting debits and validated creator corrections",()=>{
  const a=analyzeLuauFile("Two.luau",'return {A={Price=1,Currency="Coins"},B={Price=2,Currency="Gems"}}',"module");
  assert.equal(buildEconomy([a],[])!.items.length,0);
  const correction={file:"Two.luau",path:"A.Price",kind:"craft",currency:"Wood"};
  const cfg = validateConfig({economyReview:{currency:"Gems",costs:[correction]}});
  const revised = buildEconomy([a],[],"auto",[],cfg.economyReview)!;
  assert.equal(revised.costs![0]!.basis,"creator");
  assert.deepEqual(revised.items.map(i=>i.path),["B.Price"]);
  for (const costs of [[correction,correction],[{...correction,kind:"fake"}],[null]]) {
    assert.throws(()=>validateConfig({economyReview:{costs}}),/economyReview/);
  }
  const both = {...server,debits:[...server.debits!,{...server.debits![0]!,currency:"Gems"}]};
  assert.equal(buildEconomy([config,both],[],"auto",edges)!.costs![3]!.kind,"unknown");
});
const header="cohort,players,buyers,first_purchase_seconds,tutorial_completions,apm_p25,apm_p50,apm_p75,sessions,session_seconds\n";
test("10 actions at 20/min take 30 seconds. Buyer average is 40 seconds",()=>{
  const result = aggregateMetrics(header+"2026-01-01,10,5,200,7,10,20,30,10,450",new Set());
  const preview = calibrate(result,model,BUILTIN_PROFILES[0])!;
  assert.equal(result.calibration!.tutorial!.rate,.7);
  assert.equal(preview.drift,-10);
  assert.deepEqual(preview.scenarios.map(s=>[s.seconds,s.withinSession]),[[60,false],[30,true],[20,true]]);
  assert.match(metricReport(result,undefined,undefined,preview),/model minus observed -10.00/);
  for (const row of ["10,0,20,8,1,2,3","10,1,30,11,1,2,3","10,1,30,6,3,2,1"]) {
    assert.throws(()=>aggregateMetrics(header+"2026-01-01,"+row+",3,40",new Set()));
  }
});
test("typed local debits preserve custom wallets and refuse contradictory or stale corrections",()=>{
  const catalog=analyzeLuauFile("Config.luau",'return { Ferry={EntryFee=12}, Idle={Price=14} }',"module");
  const source="local t = require(script.Parent.Config)\nlocal fare: number = t.Ferry.EntryFee\n";
  const script=analyzeLuauFile(server.path,source+"player.Tickets.Value -= fare","server");
  const base=buildEconomy([catalog,script],[],"auto",edges)!;
  assert.equal(base.costs![0]!.currency,"Tickets");
  assert.equal(base.costs![0]!.use!.lineStart,3);
  assert.equal(analyzeLuauFile(server.path,source+"fare = 0\nplayer.Tickets.Value -= fare","server").debits?.length ?? 0,0);
  for (const cfg of [{expectedAmount:10},{currency:"Gems"}]) {
    const review=validateConfig({economyReview:{costs:[{file:catalog.path,path:"Ferry.EntryFee",kind:"shop",...cfg}]}}).economyReview;
    const model=buildEconomy([catalog,script],[],"auto",edges,review)!;
    assert.equal(model.costs![0]!.timed,false);
    assert.equal(model.confidence,"low");
    assert.ok(model.notes.some(note=>note.includes("override")));
  }
});
