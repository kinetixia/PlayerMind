// Sort error lines from the game's output into the game's code, the test environment and
// everything else. Only errors in the game's own scripts count against the game.
import type { ProjectIndex } from "../types.js";

export interface GameError { kind: "code" | "environment" | "other"; side: "server" | "client"; message: string; count: number; at?: string }
const ROOTS = "Workspace|ReplicatedFirst|ReplicatedStorage|ServerScriptService|ServerStorage|StarterGui|StarterPack|StarterPlayer|Players";
const LINE = new RegExp(`^((?:${ROOTS})\\.[^\\n]{1,300}?):(\\d+): `);
const ENVIRONMENT = /studio ?access ?to ?apis|api services|HTTP 4\d\d|HTTP requests are not enabled|place (?:has to|must) be published|must publish this place|failed to load|asset (?:type|id)|not authorized/i;

const COPIES: [RegExp, string][] = [[/^Players\.LocalPlayer\.PlayerScripts\./, "StarterPlayer.StarterPlayerScripts."], [/^Players\.LocalPlayer\.PlayerGui\./, "StarterGui."], [/^Players\.LocalPlayer\.Backpack\./, "StarterPack."], [/^Workspace\.LocalPlayer\./, "StarterPlayer.StarterCharacterScripts."]];

export function sortErrors(lines: Record<"server" | "client", string[]>, index: ProjectIndex | null): GameError[] {
  const files = new Map((index?.files ?? []).flatMap((f) => f.instancePath ? [[f.instancePath, f.path] as const] : []));
  const out = new Map<string, GameError>();
  for (const side of ["server", "client"] as const) for (const message of lines[side]) {
    const known = out.get(side + message);
    if (known) { known.count++; continue; }
    const m = LINE.exec(message);
    const kind = ENVIRONMENT.test(message) ? "environment" : m ? "code" : "other";
    let at: string | undefined;
    if (m) {
      const copy = COPIES.find(([re]) => re.test(m[1]!));
      const file = files.get(m[1]!) ?? (copy && files.get(m[1]!.replace(copy[0], copy[1])));
      at = `${file ?? m[1]}:${m[2]}`;
    }
    out.set(side + message, { kind, side, message, count: 1, ...(at ? { at } : {}) });
  }
  return [...out.values()].slice(0, 40);
}

/** Lines that were not there before. A repeated line counts once for each extra time. */
export function added(before: string[], after: string[]): string[] {
  const seen = new Map<string, number>();
  for (const l of before) seen.set(l, (seen.get(l) ?? 0) + 1);
  return after.filter((l) => { const n = seen.get(l) ?? 0; if (n) seen.set(l, n - 1); return !n; });
}
