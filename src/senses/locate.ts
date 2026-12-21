// Find the script that names an on-screen control. A name in quotes or after a dot is a
// lead for the reader, not proof that this line creates or moves the control.
import type { Engine } from "../engine.js";
import { session } from "../studio/project.js";
import { readTextInside } from "../util/fsSafe.js";

export interface Place { file: string; line: number; more: number }
export const COMMON = /^(?:frame|button|textbutton|imagebutton|textlabel|imagelabel|label|text|title|icon|image|container|content|main|holder|background|bg|close|template|scrollingframe|canvasgroup|screengui|gui|hud|player|name|value|\(player\)|#|\?)$/i;

/** One place per control name, looked up from its own name outwards. */
export async function locate(e: Engine, names: string[]): Promise<Map<string, Place>> {
  const out = new Map<string, Place>();
  const wanted = new Map<string, string[]>();
  for (const name of [...new Set(names)].slice(0, 12)) {
    const word = name.split(".").reverse().find((p) => p.length > 2 && !COMMON.test(p) && !/[?#()]/.test(p));
    if (word) wanted.set(word, [...wanted.get(word) ?? [], name]);
  }
  if (!wanted.size) return out;
  const index = await e.loadIndex();
  const live = new Map(session(e.ws.root).code?.list.scripts.map((s) => [s.path, s.text]) ?? []);
  const found = new Map<string, Place & { client: boolean }>();
  let budget = 24_000_000;
  for (const f of index?.files ?? []) {
    if (f.kind !== "luau" || (budget -= f.size) < 0) continue;
    const text = index!.studio ? live.get(f.path) : await readTextInside(e.ws.root, f.path, 1_000_000).catch(() => undefined);
    if (!text) continue;
    for (const word of wanted.keys()) {
      if (!text.includes(word)) continue;
      const at = new RegExp(`(?:["'\`.])${word.replace(/[^\w ]/g, "\\$&")}(?![\\w])`).exec(text);
      if (!at) continue;
      const client = f.scriptType === "client", old = found.get(word);
      const place = { file: f.path, line: text.slice(0, at.index).split("\n").length, more: old ? old.more + 1 : 0, client };
      // Client scripts usually own the interface.
      if (!old || (client && !old.client)) found.set(word, place);
      else old.more++;
    }
  }
  for (const [word, list] of wanted) {
    const hit = found.get(word);
    if (hit) for (const name of list) out.set(name, { file: hit.file, line: hit.line, more: hit.more });
  }
  return out;
}
export const placeText = (p: Place) => `${p.file}:${p.line}${p.more ? ` and ${p.more} other script(s)` : ""}`;
