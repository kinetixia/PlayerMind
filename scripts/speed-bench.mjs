import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
process.env.PLAYERMIND_OFFLINE = "1";
const pair = [];
for (const path of process.argv.slice(2)) {
  const base = resolve(path);
  const { Engine } = await import(pathToFileURL(join(base,"dist/engine.js")));
  const { ENGINE_VERSION:version } = await import(pathToFileURL(join(base,"dist/version.js")));
  pair.push({base,Engine,version,cold:[],warm:[]});
}
assert.equal(pair.length,2,"Pass two built PlayerMind directories, old and new");
const fixture = join(pair[1].base,"test/fixtures/simulator");
const parent = await fs.mkdtemp(join(tmpdir(),"pm-speed-"));
const rounds = Number(process.env.PLAYERMIND_BENCH_ROUNDS ?? 5);
assert.ok(Number.isInteger(rounds) && rounds>=3 && rounds<=31 && rounds%2===1,"Use 3–31 odd rounds");
try {
  const tree = join(parent,"template");
  await fs.mkdir(tree);
  await fs.copyFile(join(fixture,"default.project.json"),join(tree,"default.project.json"));
  for (const dir of ["client","server","shared"]) {
    const prefix = join("src",dir);
    for (const file of (await fs.readdir(join(fixture,prefix))).sort()) {
      const src = await fs.readFile(join(fixture,prefix,file),"utf8");
      for (let i=0;i<125;i++) {
        const d = join(tree,prefix,"group"+i);
        await fs.mkdir(d,{recursive:true});
        await fs.writeFile(join(d,file),src+"\n-- batch "+i+"\n");
      }
    }
  }
  for (let i=-1;i<rounds;i++) {
    for (const x of (i%2 ? [...pair].reverse():pair)) {
      const root = join(parent,"run-"+i+"-"+x.version);
      await fs.cp(tree,root,{recursive:true});
      const engine = new x.Engine(root);
      await engine.ws.init();
      for (const phase of ["cold","warm"]) {
        const start = performance.now();
        const {index} = await engine.analyze();
        const ms = performance.now()-start;
        assert.equal(index.stats.luauFiles,1000);
        assert.equal(index.stats.filesReused,phase==="cold"?0:1000);
        assert.ok(!index.unknowns.some(u=>u.startsWith("Partial analysis:")));
        if (i>=0) x[phase].push(Number(ms.toFixed(2)));
      }
      await fs.rm(root,{recursive:true,force:true});
    }
  }
  const stat = samples => ({medianMs:[...samples].sort((a,b)=>a-b)[Math.floor(rounds/2)],samples});
  console.log(JSON.stringify({node:process.version,platform:process.platform,rounds,fixture:"125 groups of 8 simulator scripts + 1 project file. One warm-up pair excluded. Order alternated.",results:pair.map(x=>({version:x.version,cold:stat(x.cold),warm:stat(x.warm)}))},null,2));
} finally { await fs.rm(parent,{recursive:true,force:true}); }
