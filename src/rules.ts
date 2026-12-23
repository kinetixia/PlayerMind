// The rules of one game, written down once by whoever knows them: "the sword costs 100", "the potion
// lasts 30 seconds". Every run checks them against what the actions really did. A rule that nobody
// could check is named as such and never counts as kept.
import { behaviour, effect, keyOf, leaf, moves, short, amount, span } from "./sim/deeds.js";
import type { Problem } from "./sim/judge.js";
import { placeOf } from "./sim/judge.js";
import type { World } from "./sim/place.js";
import type { Deed, Raw } from "./sim/run.js";
import { readJson, writeJsonAtomic } from "./util/fsSafe.js";
import { sha256, shortId } from "./util/hash.js";
import type { Workspace } from "./workspace.js";

export interface GameRule {
  id: string;
  /** in the creator's words */
  name: string;
  /** the button, prompt or request it is about */
  action: string;
  stat?: string;
  /** the change of the stat when a player who can pay uses it once */
  by?: number;
  to?: number | string | boolean;
  /** how long it lasts, in seconds */
  seconds?: number;
  /** how often it works in a row */
  times?: number;
  /** refused for a player who can't pay */
  paid?: boolean;
  /** exactly what it did when this was written down */
  same?: string;
}
export type Verdict = { rule: GameRule; status: "kept" | "broken" | "unclear"; why: string; deed?: Deed };
export class RuleError extends Error {}

const MOST = 200;
const text = (v: unknown, most: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= most && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(v);
/** The file lies in the project, so anybody could have written it. */
export function checkRule(v: unknown): GameRule {
  const r = v as Record<string, unknown> | null;
  if (!r || typeof r !== "object" || Array.isArray(r)) throw new RuleError("A rule is an object.");
  if (!text(r.name, 200)) throw new RuleError("A rule needs a name, for example \"The sword costs 100 coins\".");
  if (!text(r.action, 300)) throw new RuleError("A rule needs the action it is about, for example the name or the text of a button.");
  if (r.stat !== undefined && !text(r.stat, 100)) throw new RuleError("stat has to be the name of a value, for example Coins.");
  for (const k of ["by", "seconds", "times"] as const) if (r[k] !== undefined && !(typeof r[k] === "number" && Number.isFinite(r[k]))) throw new RuleError(`${k} has to be a number.`);
  if (r.to !== undefined && !(typeof r.to === "boolean" || typeof r.to === "number" && Number.isFinite(r.to) || text(r.to, 100))) throw new RuleError("to has to be a number, a text, true or false.");
  if (r.paid !== undefined && typeof r.paid !== "boolean") throw new RuleError("paid has to be true or false.");
  if (r.same !== undefined && !text(r.same, 1000)) throw new RuleError("same has to be a text.");
  if ((r.by !== undefined || r.to !== undefined) && r.stat === undefined) throw new RuleError("by and to need a stat, for example stat: \"Coins\", by: -100.");
  if (r.by === undefined && r.to === undefined && r.seconds === undefined && r.times === undefined && r.paid === undefined && r.same === undefined) throw new RuleError("Say what has to happen: stat with by or to, seconds, times or paid.");
  const out = { name: r.name.trim(), action: r.action.trim() } as GameRule;
  for (const k of ["stat", "by", "to", "seconds", "times", "paid", "same"] as const) if (r[k] !== undefined) (out as unknown as Record<string, unknown>)[k] = r[k];
  out.id = shortId("rule", JSON.stringify(out));
  return out;
}
export async function loadRules(ws: Workspace): Promise<{ rules: GameRule[]; skipped: number }> {
  const file = await readJson<{ version?: unknown; rules?: unknown }>(ws.p("rules.json"), 1_000_000).catch(() => undefined);
  if (file === undefined) return { rules: [], skipped: 1 };
  if (!file) return { rules: [], skipped: 0 };
  const list = Array.isArray(file.rules) ? file.rules : [], rules: GameRule[] = [];
  for (const v of list.slice(0, MOST)) try { rules.push(checkRule(v)); } catch { /* counted below */ }
  return { rules, skipped: list.length - rules.length + (Array.isArray(file.rules) ? 0 : 1) };
}
export const saveRules = (ws: Workspace, rules: GameRule[]) => writeJsonAtomic(ws.p("rules.json"), { version: 1, rules }, false);

const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** The actions a name can mean: the whole key, the last name, then any part of the name, the text or the request. */
export function actionsFor(name: string, deeds: Deed[]): Deed[] {
  const want = bare(name);
  if (!want) return [];
  const last = (d: Deed) => bare(short(d.name).split(".").at(-1)!);
  for (const same of [(d: Deed) => keyOf(d) === name, (d: Deed) => last(d) === want || bare(short(d.name)) === want || bare(d.text) === want, (d: Deed) => [short(d.name), d.text, ...(d.asks ?? [])].some((x) => bare(x).includes(want))]) {
    const found = deeds.filter(same);
    if (found.length) return found;
  }
  return [];
}
export const words = (d: Deed) => behaviour(d).filter((x) => !x.startsWith("second player")).join("; ").slice(0, 1000);

export function checkRules(rules: GameRule[], raw: Raw): Verdict[] {
  const deeds = (raw.deeds ?? []).filter((d) => d.probed && !d.gone && !d.unsent);
  return rules.map((rule): Verdict => {
    const unclear = (why: string): Verdict => ({ rule, status: "unclear", why });
    if (!raw.deeds) return unclear("The run didn't get to trying the actions.");
    const found = actionsFor(rule.action, deeds);
    if (!found.length) return unclear(`No action called ${rule.action} was reached in the run.`);
    if (found.length > 1) return unclear(`${rule.action} can mean ${found.slice(0, 4).map((d) => short(d.name)).join(", ")}. Use the full name.`);
    const deed = found[0]!, works = effect(deed), broken = (why: string): Verdict => ({ rule, status: "broken", why, deed });
    if (rule.same !== undefined) return words(deed) === rule.same ? { rule, status: "kept", why: "It does the same as before.", deed } : broken(`It did: ${rule.same}. Now it does: ${words(deed)}.`);
    if (!works) return broken("It did nothing in any try of a player who could pay.");
    const list = moves(works), names = (m: { name: string; stat: string }) => bare(m.name) === bare(rule.stat!) || bare(m.stat) === bare(rule.stat!);
    if (rule.stat !== undefined && rule.by !== undefined) {
      const m = list.find((x) => names(x) && x.by !== undefined);
      if (deed.varies && moves(deed.varies).some((x) => names(x) && x.by !== m?.by)) return unclear(`${rule.stat} changes by a different amount each time.`);
      if ((m?.by ?? 0) !== rule.by) return broken(`${rule.stat} changed by ${amount(m?.by ?? 0)}, not by ${amount(rule.by)}.`);
    }
    if (rule.stat !== undefined && rule.to !== undefined) {
      const m = list.find(names);
      if (!m) return unclear(`${rule.stat} didn't change, so nobody can say whether it was set.`);
      if (m.to !== rule.to) return broken(`${rule.stat} became ${amount(m.to)}, not ${amount(rule.to)}.`);
    }
    if (rule.seconds !== undefined) {
      const back = Object.entries(deed.lasts?.back ?? {}), ahead = list.find((m) => m.stat.startsWith("^"));
      const near = (t: number) => Math.abs(t - rule.seconds!) <= Math.max(2, rule.seconds! * 0.1);
      const seen = back.length ? back.map(([, t]) => t) : ahead ? [ahead.to as number] : [];
      if (seen.length && !seen.some(near)) return broken(`It lasted ${span(seen[0]!)}, not ${span(rule.seconds)}.`);
      if (!seen.length && deed.lasts && deed.lasts.watched >= rule.seconds * 1.2 && Object.keys(deed.lasts.stays).length) return broken(`After ${span(deed.lasts.watched)} ${leaf(Object.keys(deed.lasts.stays)[0]!)} hadn't gone back.`);
      if (!seen.length) return unclear("Nothing that wears off was seen in the run.");
    }
    if (rule.times !== undefined) {
      if (!deed.many) return unclear("It wasn't used several times in a row.");
      if (deed.many.stopped ? deed.many.times !== rule.times : deed.many.times > rule.times) return broken(`It worked ${deed.many.times} times in a row, not ${amount(rule.times)}.`);
      if (!deed.many.stopped) return unclear(`It was only used ${deed.many.times} times.`);
    }
    if (rule.paid) {
      if (deed.poor || deed.short) return broken("It also worked without enough money.");
      if (deed.short === undefined && !deed.needs) return unclear("No price was seen.");
    }
    return { rule, status: "kept", why: "", deed };
  });
}
/** A broken rule is a problem like any other: the hook tells it, and findings carry it. */
export function broken(verdicts: Verdict[], world: World): Problem[] {
  return verdicts.filter((v) => v.status === "broken").map(({ rule, why, deed }) => {
    const m = /^(.*):(\d+)$/.exec(deed?.server ?? deed?.at ?? ""), at = m ? placeOf(world, m[1]!, Number(m[2])) : undefined;
    return { kind: "own-rule", key: "own-rule:" + sha256(rule.id).slice(0, 20), title: `A rule of this game is broken: ${rule.name}`, detail: `${why} The action was ${short(deed!.name)}.`, fix: "Repair the code. If the creator changed the rule, update it with playermind_rules.", severity: "high", certainty: "sure", side: "server", ...(at ? { at } : {}), trace: at ? [at] : [], count: 1 };
  });
}
