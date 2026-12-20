import { promises as fs } from "node:fs";
import * as path from "node:path";

// A synthetic larger project: the simulator plus 150 generated utility modules
// (plain helper code with no player-facing mechanics). Labelled as synthetic.
export async function addFiller(dir, count) {
  const body = (i) => `--!strict\n-- generated helper ${i}\nlocal M = {}\n\nfunction M.lerp(a: number, b: number, t: number): number\n\treturn a + (b - a) * t\nend\n\nfunction M.clampIndex(i: number, n: number): number\n\tif i < 1 then return 1 end\n\tif i > n then return n end\n\treturn i\nend\n\nfunction M.format${i}(v: number): string\n\treturn string.format("%.2f", v)\nend\n\nfunction M.shuffle<T>(list: { T }): { T }\n\tlocal out = table.clone(list)\n\tfor j = #out, 2, -1 do\n\t\tlocal k = math.random(1, j)\n\t\tout[j], out[k] = out[k], out[j]\n\tend\n\treturn out\nend\n\nreturn M\n`;
  await fs.mkdir(path.join(dir, "src", "shared", "Util"), { recursive: true });
  for (let i = 0; i < count; i++) await fs.writeFile(path.join(dir, "src", "shared", "Util", `Helper${i}.luau`), body(i));
}
