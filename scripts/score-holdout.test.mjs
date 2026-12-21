import { test } from "node:test";
import assert from "node:assert/strict";
import { score } from "./score-holdout.mjs";
const project = {project:"example/sample",sha:"a".repeat(40)};
const site = line=>({file:"Test.lua",rule:"fixture",line});
const reference={projects:[{...project,complete:true,labels:[
  {...site(1),label:"positive"},{...site(2),label:"positive"},{...site(3),label:"ambiguous"}
]}]};
const run={analyzer:"b".repeat(40),projects:[{...project,partial:false,findings:[site(1),site(3),site(4)]}]};
test("ambiguous sites are reported separately",()=>{
  assert.deepEqual(score(reference,run).completeOnly,{tp:1,fp:1,fn:1,ambiguous:1,precision:.5,recall:.5});
});
test("no score for incomplete labels, partial scans or different revisions",()=>{
  const edited = structuredClone(reference);
  edited.projects[0].complete=false;
  assert.equal(score(edited,run).completeOnly.precision,null);
  const partial=structuredClone(run);
  partial.projects[0].partial=true;
  assert.equal(score(reference,partial).rows[0].recall,null);
  edited.projects[0].sha="c".repeat(40);
  assert.throws(()=>score(edited,run));
});
test("abstentions and skipped sites stay visible independent of ambiguous reference labels",()=>{
  const results=structuredClone(run);
  results.projects[0].unknown=[site(2)];
  const full=score(reference,results);
  assert.equal(full.unknownAll,1);
  assert.equal(full.completeOnly.fn,1);
  results.projects[0].skipped=2;
  const incomplete=score(reference,results);
  assert.equal(incomplete.skippedAll,2);
  assert.equal(incomplete.completeProjects,0);
  assert.equal(incomplete.completeOnly.recall,null);
});
