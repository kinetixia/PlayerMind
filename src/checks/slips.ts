// Turns coding slips into findings. The wording says what the code does, not what a player saw.
import type { Missing } from "../analyze/halves.js";
import type { Slip, SlipKind } from "../analyze/slips.js";
import type { FrictionCategory, Severity } from "../types.js";

export interface SlipText { rule: string; title: string; severity: Severity; category: FrictionCategory; evidence: string; fix: string; also?: number }
const RULE: Record<SlipKind, string> = {
  "undefined-name": "logic/undefined-name", "lost-assignment": "logic/lost-assignment", "dead-fallback": "logic/dead-fallback", "fixed-comparison": "logic/fixed-comparison",
  "same-check-twice": "logic/same-check-twice", "unknown-class": "logic/unknown-class", "layout-order-ignored": "ui/layout-order-ignored", "stale-character": "logic/stale-character",
  "window-too-big": "ui/window-too-big", "player-table": "logic/player-table-kept", "loaded-not-saved": "data/loaded-not-saved", "save-key-name": "data/save-key-uses-name",
};
export const SLIP_LIMITS: Record<string, string> = {
  "logic/undefined-name": "Reported when a local with this name is declared further down, or when it is the only unknown name in the file and nearly matches a local. Other unknown names stay quiet, because module loaders can inject them.",
  "logic/lost-assignment": "Files that use getfenv, setfenv or loadstring are skipped.",
  "logic/dead-fallback": "Covers text joined with .. and tostring() on the left of or.",
  "logic/fixed-comparison": "Reported only when the right side is text, a number, nil or an Enum item.",
  "logic/same-check-twice": "Compares conditions without function calls.",
  "logic/unknown-class": "Reported only when the name nearly matches a class known to this PlayerMind version. A new Roblox class or a class of your own can look like one.",
  "logic/stale-character": "Looks at variables of client scripts that keep running after a respawn. If players never respawn in this game, nothing goes wrong.",
  "logic/limit-never-set": "Looks for the field name in every script of the project. A name that also appears as text stays quiet, because a data library could set it by path.",
  "logic/refusal-ignored": "Follows calls through require and inside one file. A caller that compares the balance itself stays quiet.",
  "logic/player-table-kept": "Looks at tables of server scripts that are used only with an index in their own file.",
  "data/loaded-not-saved": "Reported only for a file with one GetAsync result and one saved table whose fields can all be read.",
  "data/save-key-uses-name": "Looks at keys written directly in the data store call.",
  "ui/window-too-big": "Reads sizes written in code. A window that another script scales isn't seen, and a window inside a scrolling area can be fine.",
  "ui/layout-order-ignored": "Looks for SortOrder anywhere in the same file. A layout that is sorted by another script isn't seen.",
};

export function slipText(s: Slip): SlipText {
  const rule = RULE[s.kind], base = { rule, category: "broken-mechanic" as FrictionCategory, ...(s.other ? { also: s.other } : {}) };
  switch (s.kind) {
    case "undefined-name": return { ...base, severity: "high", title: `"${s.name}" doesn't exist where it is used`,
      evidence: s.other ? `Line ${s.line} uses ${s.name}, but the local is declared on line ${s.other}. Luau looks for a global with that name instead, finds nothing, and the script errors when the line runs.` : `Nothing in this file declares ${s.name}. The closest name is ${s.hint}. The script errors when the line runs.`,
      fix: s.other ? `Declare ${s.name} above its first use, or write "local ${s.name}" near the top and assign it later.` : `Use ${s.hint}, if that is what was meant.` };
    case "lost-assignment": return { ...base, severity: "medium", title: `Setting "${s.name}" here changes nothing`,
      evidence: `Line ${s.line} writes a new global ${s.name}. The code that reads ${s.name} uses the local from line ${s.other}, which stays as it was.`,
      fix: `Declare one ${s.name} where both places can reach it.` };
    case "dead-fallback": return { ...base, severity: "low", title: "The value after \"or\" is never used",
      evidence: s.name === ".." ? `On line ${s.line} the text is joined before "or" is checked, and joined text is never nil. If a part is missing, the script errors instead of using the fallback.` : `On line ${s.line} tostring() always returns text, so a missing value becomes "nil" and the fallback is skipped.`,
      fix: s.name === ".." ? "Put the fallback in parentheses: \"text\" .. (value or \"fallback\")." : "Move the fallback inside: tostring(value or \"fallback\")." };
    case "fixed-comparison": return { ...base, severity: "medium", title: `This condition is always ${s.name === "==" ? "false" : "true"}`,
      evidence: `On line ${s.line} "not" is applied first, so true or false is compared with a value of another kind.`,
      fix: s.name === "==" ? "Write a ~= b, or not (a == b)." : "Write a == b, or not (a ~= b)." };
    case "same-check-twice": return { ...base, severity: "medium", title: "The same condition is checked twice",
      evidence: `On line ${s.line} the condition repeats an earlier part of the same expression. One of them probably should check something else.`, fix: "Compare the parts and correct the copied one." };
    case "unknown-class": return { ...base, severity: "medium", title: `Roblox has no class "${s.name}"`,
      evidence: `Line ${s.line} uses "${s.name}". The closest class is ${s.hint}. A check for an unknown class is never true, and creating one errors.`, fix: `Use "${s.hint}", if that is what was meant.` };
    case "layout-order-ignored": return { ...base, category: "undiscoverable-ui", severity: "low", title: "LayoutOrder has no effect here",
      evidence: `Line ${s.line} sets LayoutOrder, but the layout created on line ${s.other} keeps its default order, which is by name. Items appear alphabetically.`, fix: "Set SortOrder = Enum.SortOrder.LayoutOrder on the layout." };
    case "window-too-big": return { ...base, category: "undiscoverable-ui", severity: "medium", title: `A window of ${s.name} pixels doesn't fit on a phone`,
      evidence: `Line ${s.line} gives it a fixed size in pixels, and nothing in this file adapts it to the screen. Phones in landscape show about 667 x 375 to 932 x 430, so part of the window, often the close button, is outside the screen.`,
      fix: "Size it with UDim2.fromScale and add a UISizeConstraint for large screens, or add a UIScale." };
    case "loaded-not-saved": return { ...base, severity: "high", title: `${s.name} is loaded from the save but never saved`,
      evidence: `Line ${s.line} reads ${s.name} from the save. The table that is written back, on line ${s.other}, has no ${s.name}, so it starts over at every visit.`,
      fix: `Add ${s.name} to the saved table. If it's an old field that was replaced, ignore this.` };
    case "save-key-name": return { ...base, severity: "high", title: "The save belongs to a name, and players can change their name",
      evidence: `${s.name} on line ${s.line} uses the player's name as the key. After a name change the player starts from nothing, and whoever takes the old name gets the save.`,
      fix: "Use player.UserId in the key. Copy existing saves over once, when a player with an old one joins." };
    case "player-table": return { ...base, severity: "low", title: `"${s.name}" isn't cleaned up when a player leaves`,
      evidence: `Line ${s.line} adds an entry for the player, and nothing in this file removes it. The entry and the Player object stay in memory until the server closes.`,
      fix: `Set ${s.name}[player] = nil in Players.PlayerRemoving.` };
    case "stale-character": return { ...base, severity: "medium", title: "This script keeps using the first character after a respawn",
      evidence: `"${s.name}" is read once on line ${s.line} and used later, for example on line ${s.other}. The script keeps running when the player respawns, but the variable still points to the removed character.`,
      fix: "Set it again in player.CharacterAdded, or read player.Character inside the function that needs it." };
  }
}

export function missingText(m: Missing): Omit<SlipText, "also"> & { also?: { file: string; line: number } } {
  const base = { category: "broken-mechanic" as FrictionCategory, severity: "high" as Severity, ...(m.other ? { also: m.other } : {}) };
  if (m.kind === "refusal") return { ...base, rule: "logic/refusal-ignored", title: `${m.name}() can refuse, but nobody looks`,
    evidence: `${m.name}() returns false when there isn't enough. Line ${m.line} ignores the answer and carries on, so a player without the money gets the thing anyway.`,
    fix: `Write "if not ${m.name}(...) then return end" before giving anything.` };
  return { ...base, rule: "logic/limit-never-set", title: `The limit "${m.name}" is checked but never set`,
    evidence: m.kind === "time" ? `Line ${m.line} compares ${m.name} with the clock, and no script writes a new time into it. The wait never starts, so the action can be repeated without a pause.` : `Line ${m.line} checks whether ${m.name} already has an entry, and no script adds one. The action can be repeated as often as the player likes.`,
    fix: m.kind === "time" ? `Set ${m.name} to the current time when the action succeeds.` : `Add the entry to ${m.name} when the action succeeds, before giving the reward.` };
}
