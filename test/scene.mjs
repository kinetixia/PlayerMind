// Runs the shipped Senses probe against a described scene in the official Luau VM.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const lua = (v) => Array.isArray(v) ? `{${v.map(lua).join(",")}}`
  : v && typeof v === "object" ? `{${Object.entries(v).map(([k, x]) => `${k}=${lua(x)}`).join(",")}}` : JSON.stringify(v);

export function runProbe(luau, mock, probe, scene) {
  const dir = mkdtempSync(join(tmpdir(), "pm-scene-"));
  try {
    const full = { view: [844, 390], inset: [0, 58], topbar: [110, 844, 58], player: ["Ann", "Annie"], gui: [], world: [], sounds: [], ...scene };
    writeFileSync(join(dir, "run.luau"), `local SCENE = ${lua(full)}\n${readFileSync(mock, "utf8")}\nprint((function()\n${probe}\nend)())\n`);
    return JSON.parse(execFileSync(luau, [join(dir, "run.luau")], { encoding: "utf8" }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
