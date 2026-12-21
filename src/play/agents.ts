// Decision rules of the gameplay agents. They see readings and their own history, and
// know nothing about Studio. The rules are test strategies, not models of real people.
import type { AgentId } from "../agents/index.js";
import { distance, isNumber, namesOf, progress, RADIUS, type Goal, type Reading, type Thing } from "./goal.js";

export interface AgentRule { name: string; rule: string; speed: number; pause: number; patience: number }
export const AGENTS: Record<AgentId, AgentRule> = {
  beginner: { name: "Beginner", rule: "walks to guide arrows and tutorial markers first, then tries what is nearest, with a 2 s pause after each action. Gives up after 6 actions without progress", speed: 1, pause: 2000, patience: 6 },
  casual: { name: "Casual", rule: "tries things in a random order fixed by the seed, with a 1 s pause. Gives up after 8 actions without progress", speed: 1, pause: 1000, patience: 8 },
  competitive: { name: "Competitive", rule: "tries the nearest unused thing and repeats what moved the goal the most per second. Gives up after 15 actions without progress", speed: 1, pause: 0, patience: 15 },
  explorer: { name: "Explorer", rule: "uses everything it can find once, nearest first", speed: 1, pause: 0, patience: Infinity },
  grinder: { name: "Grinder", rule: "repeats the best paying action and waits for passive income when nothing pays. Gives up after 25 actions without progress", speed: 1, pause: 0, patience: 25 },
  "exploit-tester": { name: "Exploit Tester", rule: "calls each remote with 7 fixed malformed values and reads the server state after each call", speed: 1, pause: 0, patience: Infinity },
};

export type Action = { do: "walk" | "use"; thing: Thing } | { do: "wait"; seconds: number };
export interface Decision { action: Action | null; reason: string; end?: "gave-up" | "unreachable" | "nothing-to-do" | "done" }
export interface Memory {
  used: Map<string, number>;
  /** best progress per second right after using a thing */
  paid: Map<string, number>;
  misses: Map<string, number>;
  stale: number;
  waits: number;
}
export const memory = (): Memory => ({ used: new Map(), paid: new Map(), misses: new Map(), stale: 0, waits: 0 });
export const lost = (m: Memory, key: string) => (m.misses.get(key) ?? 0) >= 2;

/** Stable order for a seed and key, without shared state. */
export function rank(seed: string, key: string): number {
  let h = 2166136261;
  for (const c of seed + "\0" + key) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return (h ^ (h >>> 13)) >>> 0;
}

const GUIDE = /tutorial|guide|arrow|waypoint|beacon|objective|hint/i;
const NOISE = new Set(["the", "and", "with", "for", "from", "get", "buy", "earn", "tool", "item", "something", "reach", "attribute", "spent", "once", "least", "use", "has"]);
const wordsOf = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)?.filter((w) => !NOISE.has(w)) ?? [];

/** Is the character close enough to use a thing? A pad counts once the character stands on it. */
export function near(r: Reading, t: Thing): boolean {
  if (t.kind === "button") return true;
  if (!r.pos || !t.pos) return false;
  if (t.kind === "touch") return Math.hypot(r.pos[0]! - t.pos[0]!, r.pos[2]! - t.pos[2]!) <= 3 && Math.abs(r.pos[1]! - t.pos[1]!) <= 10;
  return distance(r.pos, t.pos)! <= (t.kind === "place" ? RADIUS : Math.max(3, (t.range ?? 10) - 2));
}

export function decide(agent: AgentId, goal: Goal, history: Reading[], m: Memory, seed: string): Decision {
  const now = history.at(-1)!, rule = AGENTS[agent];
  const act = (t: Thing, reason: string): Decision => ({ action: { do: t.kind === "button" || near(now, t) && (t.kind === "prompt" || t.kind === "click") ? "use" : "walk", thing: t }, reason });
  const far = (t: Thing) => distance(now.pos, t.pos) ?? (t.kind === "button" ? 0 : 1e6);
  const gone = goal.targets.filter((p) => !now.targets[p]);

  if (goal.preset === "visit") {
    const next = goal.targets.find((p) => !m.used.has(p) && !lost(m, p) && now.targets[p]);
    if (next) return act({ ...now.targets[next]!, kind: "place" }, "next place on the list");
    return { action: null, reason: "every place was tried", end: goal.targets.some((p) => lost(m, p)) ? "unreachable" : "done" };
  }
  const price = goal.conditions.find((c) => c.kind === "stat" && c.op === "spent");
  const balance = price && "name" in price ? now.stats[price.name] : undefined;
  const saving = isNumber(balance) && price !== undefined && "value" in price && balance < (price.value as number);
  // The targets of a purchase are the offers. Money comes from the rest of the game.
  const named = goal.targets.length > 0 && !saving;
  const pool = named ? goal.targets.flatMap((p) => now.targets[p] ?? []) : now.things;
  const open = pool.filter((t) => !lost(m, t.key));
  const nearest = (list: Thing[]) => [...list].sort((a, b) => far(a) - far(b) || a.key.localeCompare(b.key))[0];
  const fresh = open.filter((t) => !m.used.has(t.key));

  if (goal.preset === "explore") {
    // Buttons can cover each other, so menus are left to goals that name them.
    const next = nearest(fresh.filter((t) => t.kind === "prompt" || t.kind === "click")) ?? nearest(fresh.filter((t) => t.kind === "touch"));
    return next ? act(next, "nearest unused interaction") : { action: null, reason: "everything reachable was used", end: "done" };
  }
  if (m.stale >= rule.patience) return { action: null, reason: `${m.stale} actions in a row brought the goal no closer`, end: "gave-up" };
  if (agent === "beginner" && !named) {
    const guide = nearest(now.things.filter((t) => GUIDE.test(t.key) && !m.used.has(t.key) && !lost(m, t.key)));
    if (guide) return act(guide, "follows a guide marker");
  }

  const words = new Set(wordsOf([goal.title, ...goal.conditions.flatMap((c) => "name" in c ? [c.name] : [])].join(" ")));
  const match = (t: Thing) => wordsOf(`${t.text ?? ""} ${t.names.slice(-3).join(" ")}`).filter((w) => words.has(w)).length;
  // Before a purchase comes earning. A shop that is used without enough money teaches nothing.
  const shop = (t: Thing) => goal.targets.includes(t.key) || /buy|shop|purchase|upgrade|store|sell/i.test(`${t.text ?? ""} ${t.names.join(" ")}`);
  if (price && !saving) {
    const offers = open.filter((t) => (named ? true : match(t) > 0 || shop(t)) && (m.used.get(t.key) ?? 0) < 3).sort((a, b) => (m.used.get(a.key) ?? 0) - (m.used.get(b.key) ?? 0) || match(b) - match(a) || far(a) - far(b));
    if (offers[0]) return act(offers[0], `can afford it, tries the offer that fits "${goal.title}"`);
  }
  const best = [...m.paid].filter(([k, v]) => v > 1e-9 && open.some((t) => t.key === k)).sort((a, b) => b[1] - a[1])[0]?.[0];
  if (best && (agent === "grinder" || agent === "competitive" || saving)) return act(open.find((t) => t.key === best)!, "paid the most so far");

  const candidates = saving ? fresh.filter((t) => !shop(t)) : fresh;
  if (candidates.length) {
    const top = named ? candidates : (() => { const hit = candidates.filter((t) => match(t) > 0); return hit.length ? hit : candidates; })();
    const next = agent === "casual" ? [...top].sort((a, b) => rank(seed, a.key) - rank(seed, b.key))[0]! : named && agent === "beginner" ? top[0]! : nearest(top)!;
    return act(next, named ? "unused target" : match(next) ? "its name fits the goal" : agent === "casual" ? "random unused interaction" : "nearest unused interaction");
  }
  if (best) return act(open.find((t) => t.key === best)!, "repeats what helped");
  if (named && !open.length) return { action: null, reason: gone.length === goal.targets.length ? "the targets are not in the running game" : "no target could be reached", end: "unreachable" };
  if (goal.conditions.some((c) => c.kind === "stat" || c.kind === "attribute") && m.waits < (agent === "grinder" ? 6 : 2)) return { action: { do: "wait", seconds: 5 }, reason: "nothing left to use, waits for income or a timer" };
  const again = nearest(open.filter((t) => (m.used.get(t.key) ?? 0) < 3));
  if (again) return act(again, "tries it once more");
  return { action: null, reason: pool.length ? "used everything without reaching the goal" : "found nothing to use", end: pool.length ? "gave-up" : "nothing-to-do" };
}

/** Learn from the reading after an action. `passive` is the progress per second without input. */
export function learn(m: Memory, goal: Goal, history: Reading[], action: Action, finished: boolean, seconds: number, passive: number): void {
  const gain = progress(goal, history) - progress(goal, history.slice(0, -1));
  if (action.do === "wait") m.waits++;
  if (gain > 1e-9) m.stale = 0;
  // Getting to a thing is part of using it, so only a finished use can count as a wasted action.
  else if (finished) m.stale++;
  if (action.do === "wait" || !finished) return;
  const { key } = action.thing;
  m.used.set(key, (m.used.get(key) ?? 0) + 1);
  const rate = gain / Math.max(0.5, seconds) - passive;
  m.paid.set(key, rate > passive * 0.2 + 1e-9 ? rate : 0);
}
