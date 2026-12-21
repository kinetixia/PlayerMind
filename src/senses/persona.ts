// One look at the interface through a test profile. The profile decides what the player is
// looking for and how many controls get noticed at a glance. These are written-down
// assumptions about a test setup, not knowledge about real people.
import type { Profile } from "../types.js";
import type { Finding, inspectClient } from "./client.js";
import type { Look } from "./sight.js";

export type Weight = "stops" | "slows";
export interface Remark { key: string; weight: Weight; code: string; text: string; name?: string }
export interface View { verdict: "STOPPED" | "SLOWED" | "FINE"; wanted: string | null; noticed: string[]; remarks: Remark[] }

const GOALS: Record<string, RegExp> = {
  "first-time": /play|start|tutorial|quest|next|continue|claim|graj|dalej|misj/i,
  casual: /play|start|claim|collect|reward|daily|shop|store|upgrade|buy|graj|odbierz|nagrod|sklep|ulepsz|kup/i,
  progression: /upgrade|rebirth|quest|shop|buy|ulepsz|sklep|kup/i,
  advanced: /upgrade|rebirth|quest|shop|buy|ulepsz|sklep|kup/i,
  collector: /invent|pet|egg|index|collection|shop|ekwip|kolekcj/i,
  social: /friend|trade|team|party|invite|chat|znajom|dru[zż]yn/i,
  competitive: /rank|leader|match|queue|play|ranking|graj/i,
  "free-to-play": /claim|reward|daily|quest|upgrade|shop|odbierz|nagrod|ulepsz|sklep/i,
};
/** How many controls the profile takes in before it acts. */
const GLANCE = { none: 2, some: 3, experienced: 5 } as const;
const CLOSE = /close|exit|back|cancel|dismiss|zamknij|wr[oó][cć]|^x$/i;
const DEAD = new Set(["blocked", "outside", "jump-button", "topbar", "zero-size"]);
const MINOR = new Set(["overflow", "contrast", "pixel-contrast", "text-hidden", "small-text", "color-only", "partly-blocked", "overlap", "clipped", "muted", "out-of-range"]);

const last = (name: string) => name.split(".").at(-1) ?? name;
export const matches = (name: string, wanted: string) => name.toLowerCase() === wanted.toLowerCase() || name.toLowerCase().split(".").includes(wanted.toLowerCase());

export function judge(profile: Profile, screen: string, client: ReturnType<typeof inspectClient>, seen: Look | undefined, options: { expect?: string; opened?: boolean } = {}): View {
  const remarks: Remark[] = [];
  const add = (weight: Weight, code: string, text: string, name?: string) => {
    const key = [screen, code, name ?? text.replace(/#\d+|-?\d+(?:\.\d+)?/g, "")].join("|").slice(0, 200);
    const same = remarks.find((r) => r.key === key);
    if (!same) remarks.push({ key, weight, code, text, ...(name ? { name } : {}) });
    else if (weight === "stops") same.weight = weight;
  };
  const targets = client.boxes.filter((b) => b.target);
  const goal = GOALS[profile.id] ?? GOALS.casual!;
  const order = seen?.order.map((s) => s.name || s.label) ?? [];
  const fits = (name: string) => options.expect !== undefined ? matches(name, options.expect) : goal.test(last(name));
  // Prefer what already stands out. A hidden or covered control still counts as wanted.
  const wanted = order.find(fits) ?? targets.find((b) => b.name && fits(b.name))?.name ?? null;

  const all: Finding[] = [...client.findings, ...(seen?.findings ?? [])];
  const strict = profile.id === "accessibility";
  const phone = Math.min(client.width, client.height) < 600;
  for (const f of all) {
    const mine = !!f.name && f.name === wanted;
    if (DEAD.has(f.code)) add(mine ? "stops" : "slows", f.code, f.detail, f.name);
    else if (MINOR.has(f.code)) add(mine && (f.code === "text-hidden" || strict) ? "stops" : "slows", f.code, f.detail, f.name);
    else if (f.code === "small-target" && (phone || strict)) add("slows", f.code, f.detail, f.name);
  }
  const glance = GLANCE[profile.experience];
  if (options.expect !== undefined && !wanted) add("stops", "missing", `"${options.expect}" is not on the screen.`);
  else if (!wanted && targets.length && !options.opened && profile.experience !== "experienced") add("slows", "no-next-step", "No control looks like a next step for this player. The guess uses control names, so check it in the picture.");
  if (wanted && seen) {
    const at = order.indexOf(wanted);
    if (at >= glance) add("slows", "unnoticed", `${wanted} stands out only as number ${at + 1}. ${order[0]} draws more attention.`, wanted);
  }
  if (options.opened && targets.length && !targets.some((b) => CLOSE.test(last(b.name)))) add("slows", "no-way-back", "No visible control is named like a way to close this screen.");
  remarks.sort((a, b) => Number(b.weight === "stops") - Number(a.weight === "stops"));
  return { verdict: remarks.some((r) => r.weight === "stops") ? "STOPPED" : remarks.length ? "SLOWED" : "FINE", wanted, noticed: order.slice(0, glance), remarks };
}
