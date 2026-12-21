// Produce the HTTPS stable channel index from a clean local build, without publishing anything.
import { fileURLToPath } from "node:url";
import { collectManifest, verifyRelease } from "../dist/updates/manifest.js";
import { ENGINE_VERSION } from "../dist/version.js";
import { writeJsonAtomic } from "../dist/util/fsSafe.js";
const root = fileURLToPath(new URL("../", import.meta.url));
const m = await collectManifest(root, ENGINE_VERSION);
await verifyRelease(root, m);
await writeJsonAtomic(fileURLToPath(new URL("../updates/runtime.json", import.meta.url)), m);

// Pre-0.11.1 launchers require the original icon in their own staging area.
// All shipped versions already have the exact bytes and reuse them locally.
// Keep just its digest in the legacy index. New installs never request it.
const previousIcon = {"path": "assets/icon.png", "bytes": 17857, "sha256": "209d8bf93d7c2c70f22d5a753d3633c5932be78fc809f5a7dc013ef53a1b707e"};
const oldFiles = m.files.slice();
const index = oldFiles.findIndex(f => f.path === "LICENSE");
if (index < 0) throw new Error("Cannot determine legacy file order.");
oldFiles.splice(index + 1, 0, previousIcon);
await writeJsonAtomic(fileURLToPath(new URL("../updates/stable.json", import.meta.url)), { ...m, files: oldFiles });
console.log("Stable manifest", m.version, m.files.length, "files");
