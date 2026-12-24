// Tells a browser, Godot, Unity or Unreal game from a Roblox one. Kinetixia's plugins for those
// games are often installed next to this one, and there it should stay out of the way.
import * as fs from "node:fs/promises";
import * as path from "node:path";

const ROBLOX = /^(?:\.rocore|\.playermind|\.rocoreignore|\.playermindignore|wally\.toml|rokit\.toml|aftman\.toml|foreman\.toml)$|\.project\.json$|\.rbx[ml]x?$|\.luau$/i;
const WEB: [string, string][] = [["three", "three.js"], ["@react-three/fiber", "three.js"], ["@babylonjs/core", "Babylon.js"], ["babylonjs", "Babylon.js"],
  ["playcanvas", "PlayCanvas"], ["phaser", "Phaser"], ["pixi.js", "PixiJS"], ["kaplay", "KAPLAY"], ["excalibur", "Excalibur"], ["kontra", "Kontra"]];

const names = (folder: string) => fs.readdir(folder, { withFileTypes: true }).catch(() => []);

/** "three.js", "Godot" and so on, or undefined when this is or could be a Roblox project. */
export async function otherGame(root: string): Promise<string | undefined> {
  const top = await names(root);
  const has = (name: string) => top.some((entry) => entry.name === name);
  let found = has("project.godot") ? "Godot" : has("Assets") && has("ProjectSettings") ? "Unity" : top.some((entry) => entry.name.endsWith(".uproject")) ? "Unreal" : undefined;
  if (!found && has("package.json")) {
    try {
      const file = path.join(root, "package.json");
      if ((await fs.stat(file)).size > 1_000_000) return;
      const { dependencies, devDependencies } = JSON.parse(await fs.readFile(file, "utf8")) as Record<string, object | undefined>;
      const all = { ...dependencies, ...devDependencies };
      if (Object.keys(all).some((name) => name.startsWith("@rbxts/") || name === "roblox-ts")) return;
      found = WEB.find(([name]) => Object.hasOwn(all, name))?.[1];
    } catch { /* not a readable package.json */ }
  }
  if (!found) return;
  // A Roblox game may live next to its website, in a folder of the same project.
  const folders = top.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules").slice(0, 60);
  const below = await Promise.all(folders.map((entry) => names(path.join(root, entry.name))));
  return [top, ...below].some((entries) => entries.some((entry) => ROBLOX.test(entry.name))) ? undefined : found;
}

export const notHere = (plugin: string, game: string) =>
  `This folder holds a ${game} game, not a Roblox one. ${plugin} only knows Roblox, so do not use its tools or skills here. For a Roblox game, start Claude Code in its folder.`;
