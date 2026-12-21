// Check a clean compilation against the checked-in runtime before any rebuild.
import { execFileSync } from "node:child_process";
import { readFile, readdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../",import.meta.url));
const fresh = await mkdtemp(join(tmpdir(),"release-check-"));
const files = async dir => (await readdir(dir,{recursive:true,withFileTypes:true}))
  .filter(e=>!e.isDirectory()).map(e=>join(e.parentPath ?? e.path,e.name).slice(resolve(dir).length+1)).sort();
try {
  execFileSync(process.execPath,[join(root,"node_modules/typescript/bin/tsc"),"-p","tsconfig.json","--outDir",fresh],
    {cwd:root,stdio:"inherit"});
  const built = await files(fresh), dist=join(root,"dist");
  assert.deepEqual(await files(dist),built,"Unexpected dist file list");
  for (const f of built) {
    const expected = await readFile(join(fresh,f));
    assert.ok(expected.equals(await readFile(join(dist,f))),"Rebuild "+f);
  }
  const {parseManifest,verifyRelease} = await import("../dist/updates/manifest.js");
  const stable = JSON.parse(await readFile(join(root,"updates/stable.json"),"utf8"));
  const file = stable.name === "playermind" ? "runtime.json" : "stable.json";
  const manifest = parseManifest(await readFile(join(root,"updates",file)));
  await verifyRelease(root,manifest);
  if (file==="runtime.json") {
    const files = [...manifest.files];
    files.splice(files.findIndex(f=>f.path==="LICENSE")+1,0,{path:"assets/icon.png",bytes:17857,
      sha256:"209d8bf93d7c2c70f22d5a753d3633c5932be78fc809f5a7dc013ef53a1b707e"});
    assert.deepEqual(stable,{...manifest,files},"Legacy channel drift");
  }
  console.log(`${manifest.name} ${manifest.version} · ${built.length} compiled files match · ${manifest.files.length} runtime files verified`);
} finally {
  await rm(fresh,{recursive:true,force:true});
}
