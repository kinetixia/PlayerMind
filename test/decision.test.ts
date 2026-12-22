import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { Engine } from "../src/engine.js";
import { opAutopilot } from "../src/autopilot/index.js";
import { comparePace, validPace } from "../src/autopilot/pace.js";
import { BUILTIN_PROFILES } from "../src/profiles/index.js";
import { fixture, write } from "./helpers.js";

const config = "src/shared/Config.luau";
async function game(t:TestContext) {
  const root=await fixture("simulator");
  t.after(()=>rm(root,{recursive:true,force:true}));
  const e=new Engine(root);
  await e.ws.init();
  const original=await readFile(join(root,config),"utf8");
  const price=(n:number)=>write(root,config,original.replace("Price = 50","Price = "+n));
  return {root,e,price};
}

// Simulated records exercise the evidence protocol. No Studio session runs.
async function record(e:Engine, journeyId:string, profileId:string, outcome:"pass"|"fail",seconds?:number) {
  const {run}=await e.experiment({journeyId,profileId,level:"C",fresh:true});
  await e.recordObservation(run.id,{source:"test fixture",summary:"Synthetic observation"});
  return e.finishRun(run.id,outcome,"Synthetic record",seconds===undefined?undefined:{secondsToFirstItem:seconds});
}

test("a price edit crossing a profile window selects a specific comparison",async t=>{
  const {root,price}=await game(t);
  await opAutopilot(root);
  await price(80);
  const a=await opAutopilot(root);
  assert.equal(a.data.decision.action,"compare");
  assert.deepEqual(a.data.decision.target,{journey:"J-first-upgrade",profile:"first-time"});
  const p=a.data.pace.find(p=>p.profile==="first-time")!;
  assert.deepEqual([p.prior,p.seconds,p.limit,p.affordableBalance,p.shortfall,p.crossed],[150,240,180,60,20,true]);
  assert.match(a.text,/150 → 240s/);
  assert.ok(a.tools.includes("economy"));
  assert.equal((await opAutopilot(root)).data.pace.length,0);
});

test("several automatic checks preserve the original comparison for one manual handoff",async t=>{
  const {root,price,e}=await game(t);
  await opAutopilot(root);
  for (const n of [55,80]) {
    await price(n);
    const r=await opAutopilot(root,{fromEdit:true});
    assert.doesNotMatch(r.summary,/Config|\.luau|Double Click/);
  }
  const a=await opAutopilot(root);
  assert.equal(a.data.rows.length,0);
  assert.match(a.data.decision.reason,/150 → 240s/);
  const b=await opAutopilot(root);
  assert.equal(b.data.pace.length,0);
  assert.doesNotMatch(await readFile(e.ws.p("autopilot.json"),"utf8"),/Config|\.luau|Double Click/);
});

test("an observed failure takes priority over an edit, an inconclusive rerun cannot clear it",async t=>{
  const {root,e}=await game(t);
  await opAutopilot(root);
  await record(e,"J-shop","casual","fail");
  const {run}=await e.experiment({journeyId:"J-shop",profileId:"casual",level:"C",fresh:true});
  await e.finishRun(run.id,"inconclusive");
  const result=await opAutopilot(root,{focus:"audio"});
  assert.equal(result.data.decision.action,"review-failure");
  assert.equal(result.data.decision.target?.profile,"casual");
  assert.ok(result.tools.includes("memory"));
  assert.equal(result.data.gate,"HOLD");
  await record(e,"J-shop","casual","pass");
  const next=await opAutopilot(root,{focus:"audio"});
  assert.equal(next.data.decision.tool,"senses");
  assert.equal(next.data.decision.target?.journey,"J-first-reward");
});

test("a recorded current pass moves the retest to an uncovered profile",async t=>{
  const {root,e}=await game(t);
  await record(e,"J-shop","first-time","pass");
  const a=await opAutopilot(root,{focus:"shop"});
  assert.equal(a.data.decision.target?.journey,"J-shop");
  assert.notEqual(a.data.decision.target?.profile,"first-time");
  assert.equal(a.data.retests.find(r=>r.journey==="J-shop")?.profile,a.data.decision.target?.profile);
});

test("current first-purchase timing challenges the model and expires with changed source",async t=>{
  const {root,e,price}=await game(t);
  await record(e,"J-first-upgrade","first-time","pass",290);
  const a=await opAutopilot(root,{focus:"economy"});
  assert.deepEqual(a.data.timing,[{profile:"first-time",modelSeconds:150,observedSeconds:290,difference:140,investigate:true}]);
  assert.match(a.data.decision.reason,/Studio record is 290s/);
  await price(65);
  const b=await opAutopilot(root,{focus:"economy"});
  assert.equal(b.data.timing.length,0);
  assert.doesNotMatch(b.data.decision.reason,/290s/);
});

test("a receipt in an opaque module routes to evidence gathering even without a new edit",async t=>{
  const {root}=await game(t);
  // Reading only: when run, the made-up names in this handler are errors of their own.
  await write(root,".playermind/config.json",JSON.stringify({version:1,rehearsal:"off"}));
  await write(root,"src/server/Receipts.server.luau",'local S = require(getServiceModule())\nMPS.ProcessReceipt = function(r) return S.handle(r) end');
  await opAutopilot(root);
  const r=await opAutopilot(root);
  assert.equal(r.data.decision.tool,"security");
  assert.ok(r.tools.includes("security"));
  assert.match(r.data.decision.reason,/unresolved/);
  assert.doesNotMatch(r.text,/Suggested live retest/);
});

test("a broken required dependency is prioritized over advice on its opaque result",async t=>{
  const {root}=await game(t);
  await write(root,"src/server/Receipts.server.luau",'local S = require(script.Parent.Missing)\nMPS.ProcessReceipt = function(r) return S.handle(r) end');
  const r=await opAutopilot(root);
  assert.equal(r.data.decision.tool,"rehearse");
  assert.equal(r.data.gate,"HOLD");
});

test("a partial scan suppresses game edits and directs the catalog to diagnostics",async t=>{
  const {root}=await game(t);
  await write(root,".playermind/config.json",'{"maxFileBytes":10}');
  const a=await opAutopilot(root);
  assert.equal(a.data.decision.action,"restore-coverage");
  assert.equal(a.data.decision.tool,"doctor");
  assert.ok(a.tools.includes("doctor"));
  assert.doesNotMatch(a.text,/Suggested live retest/);
});

test("price history never crosses items or profile settings, low confidence suppresses price arithmetic",()=>{
  const p=BUILTIN_PROFILES[0]!;
  const model={startingAmount:0,rewardPerAction:1,items:[{name:"Boost",path:"boost",cost:50,source:{file:"prices.luau",lineStart:1,lineEnd:1}}],notes:[],confidence:"low" as const};
  const row={journey:"J-first-upgrade",profile:p.id,discreteSeconds:150};
  const initial=comparePace(model,[p],[row]);
  assert.equal(initial.comparisons[0]?.shortfall,null);
  assert.equal(validPace(initial.state),true);
  assert.equal(validPace({bad:{seconds:4}}),false);
  assert.equal(validPace({["a".repeat(64)]:{seconds:-1}}),false);
  const next={...row,discreteSeconds:250};
  const other={...p,params:{...p.params,actionsPerMinute:42}};
  assert.equal(comparePace(model,[other],[next],initial.state).comparisons[0]?.prior,undefined);
  model.items[0]!.name="Different";
  assert.equal(comparePace(model,[p],[next],initial.state).comparisons[0]?.prior,undefined);
});
