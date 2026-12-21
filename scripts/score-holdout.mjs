// Compare frozen human labels with observed sites. Read two JSON files only.
// No repositories, game scripts, CLI commands or network services are opened.
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

function validateSha(s) {
  assert.ok(typeof s==="string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(s),"Expected a full immutable commit ID");
}
function index(records) {
  assert.ok(Array.isArray(records) && records.length>0);
  const projects = new Map();
  for (const p of records) {
    validateSha(p.sha);
    assert.ok(typeof p.project==="string" && /^[\w.-]+\/[\w.-]+$/.test(p.project));
    const key=p.project+"@"+p.sha;
    assert.ok(!projects.has(key),"Duplicate project revision");
    projects.set(key,p);
  }
  return projects;
}
function sites(values) {
  assert.ok(Array.isArray(values));
  const result = new Map();
  for (const v of values) {
    assert.ok(typeof v.rule==="string" && v.rule && typeof v.file==="string" && v.file && Number.isSafeInteger(v.line) && v.line>0);
    const key=JSON.stringify([v.rule,v.file,v.line]);
    assert.ok(!result.has(key),"Duplicate site");
    result.set(key,v);
  }
  return result;
}
const metrics = ({tp,fp,fn})=>({precision:tp+fp ? tp/(tp+fp) : null,recall:tp+fn ? tp/(tp+fn) : null});
export function score(reference,observations) {
  validateSha(observations.analyzer);
  const expected=index(reference.projects), actual=index(observations.projects);
  assert.equal(actual.size,expected.size,"Project sets differ");
  const totals={tp:0,fp:0,fn:0,ambiguous:0};
  const rows=[];
  for(const [revision,ref] of expected) {
    const run=actual.get(revision);
    assert.ok(run && typeof run.partial==="boolean" && typeof ref.complete==="boolean","Missing revision or coverage status");
    const labels=sites(ref.labels), found=sites(run.findings);
    const unknown=sites(run.unknown ?? []);
    const skipped=run.skipped ?? 0;
    assert.ok(Number.isSafeInteger(skipped) && skipped>=0,"Invalid number of skipped sites");
    for (const k of unknown.keys()) assert.ok(!found.has(k),"A site cannot be both reported and unresolved");
    const known=ref.complete && !run.partial && !skipped;
    const counts={tp:0,fp:0,fn:0,ambiguous:0};
    for (const [k,v] of labels) {
      assert.ok(["positive","negative","ambiguous"].includes(v.label));
      if(v.label==="ambiguous") counts.ambiguous++;
      else if(v.label==="positive") counts[found.has(k)?"tp":"fn"]++;
      else if(found.has(k)) counts.fp++;
    }
    for (const k of found.keys()) if (!labels.has(k)) counts[known?"fp":"ambiguous"]++;
    rows.push({revision,scored:known,unknown:unknown.size,skipped,...counts,...(known?metrics(counts):{precision:null,recall:null})});
    if (known) for (const k of Object.keys(totals)) totals[k]+=counts[k];
  }
  return {analyzer:observations.analyzer,rows,completeProjects:rows.filter(r=>r.scored).length,
    unknownAll:rows.reduce((n,r)=>n+r.unknown,0),skippedAll:rows.reduce((n,r)=>n+r.skipped,0),
    completeOnly:{...totals,...metrics(totals)},ambiguousAll:rows.reduce((n,r)=>n+r.ambiguous,0)};
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const load=async file=>JSON.parse(await readFile(file,"utf8"));
  console.log(JSON.stringify(score(await load(process.argv[2]),await load(process.argv[3])),null,2));
}
