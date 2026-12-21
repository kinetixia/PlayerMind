// What a test must achieve, as conditions on values the probes can read: leaderstats,
// player attributes, tools, the character's position and instances that exist.
// PASS needs all of them in one reading of the running game.

export const OPS = [">=", "<=", "==", "gained", "spent", "changed", "present"] as const;
export type Op = typeof OPS[number];
export type Value = number | string | boolean;
export type Condition =
  | { kind: "near"; target: string; radius?: number }
  | { kind: "stat" | "attribute"; name: string; op: Op; value?: Value }
  | { kind: "tool"; name: string }
  | { kind: "exists" | "gone"; target: string };

export const PRESETS = ["reach", "earn", "buy", "item", "visit", "explore", "remotes", "custom"] as const;
export interface Goal {
  preset: typeof PRESETS[number];
  title: string;
  conditions: Condition[];
  /** instances to walk to or use, in order. Empty: whatever the running game offers. */
  targets: string[];
  /** remotes for the Exploit Tester. Empty: the ones the server code handles. */
  remotes: string[];
  /** joining the game is the action, so the conditions may already hold in the first reading */
  onJoin?: boolean;
}

export interface Thing {
  /** unique within a session; carries a position when several instances share a path */
  key: string;
  names: string[];
  kind: "prompt" | "click" | "touch" | "button" | "place";
  pos?: number[];
  range?: number;
  key_code?: string;
  hold?: number;
  text?: string;
}
export interface Reading {
  /** seconds of game time */
  t: number;
  players: number;
  published: boolean;
  alive: boolean;
  pos: number[] | null;
  stats: Record<string, Value>;
  attrs: Record<string, Value>;
  tools: string[];
  things: Thing[];
  /** the goal's targets by path. null: not in the running game. */
  targets: Record<string, Thing | null>;
  /** some prompts, pads or buttons were left out */
  more: boolean;
}

export class GoalError extends Error {}
export const RADIUS = 8;
export const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const distance = (a?: number[] | null, b?: number[] | null) => a && b ? Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!) : null;
export const at = (p?: number[] | null) => p ? `(${p.map(Math.round).join(", ")})` : "an unknown position";

/** "game.Workspace.Shop.Pad" -> ["Workspace", "Shop", "Pad"] */
export function namesOf(path: string): string[] {
  const names = path.split(".").map((n) => n.trim()).filter(Boolean);
  if (names[0] === "game") names.shift();
  if (names[0] === "workspace") names[0] = "Workspace";
  return names;
}

const text = (v: unknown, what: string, max = 80): string => {
  if (typeof v !== "string" || !v.trim() || v.length > max || /[\u0000-\u001f\u007f]/.test(v)) throw new GoalError(`${what} must be a single line of up to ${max} characters`);
  return v.trim();
};
const target = (v: unknown, what: string): string => {
  const names = namesOf(text(v, what, 300));
  if (names.length < 2 || names.length > 24) throw new GoalError(`${what} must be an instance path such as Workspace.Shop.BuyPad or PlayerGui.Shop.Buy`);
  return names.join(".");
};
const amount = (v: unknown, what: string): number => {
  if (!isNumber(v) || v <= 0) throw new GoalError(`${what} must be a positive number`);
  return v;
};
function only(o: Record<string, unknown>, keys: string[], what: string) {
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) throw new GoalError(`${what} has unknown field ${extra[0]!.slice(0, 40)}. Use ${keys.join(", ")}`);
}
function list<T>(v: unknown, max: number, what: string, each: (x: unknown, at: string) => T): T[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max) throw new GoalError(`${what} must be a list of at most ${max}`);
  return v.map((x, i) => each(x, `${what}[${i}]`));
}

function condition(raw: unknown, what: string): Condition {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new GoalError(`${what} must be an object`);
  const o = raw as Record<string, unknown>;
  switch (o.kind) {
    case "near":
      only(o, ["kind", "target", "radius"], what);
      if (o.radius !== undefined && (!isNumber(o.radius) || o.radius <= 0 || o.radius > 500)) throw new GoalError(`${what}.radius must be above 0 and at most 500`);
      return { kind: "near", target: target(o.target, `${what}.target`), ...(o.radius !== undefined ? { radius: o.radius as number } : {}) };
    case "stat": case "attribute": {
      only(o, ["kind", "name", "op", "value"], what);
      const op = o.op as Op, v = o.value;
      if (!OPS.includes(op)) throw new GoalError(`${what}.op must be one of ${OPS.join(", ")}`);
      const free = op === "changed" || op === "present";
      if (free ? v !== undefined : op === "==" ? !(isNumber(v) || typeof v === "boolean" || typeof v === "string" && v.length <= 64) : !isNumber(v)) throw new GoalError(`${what}.value ${free ? `isn't used with ${op}` : op === "==" ? "must be a number, true/false or short text" : "must be a number"}`);
      if ((op === "gained" || op === "spent") && (v as number) <= 0) throw new GoalError(`${what}.value must be above 0`);
      return { kind: o.kind, name: text(o.name, `${what}.name`), op, ...(v !== undefined ? { value: v as Value } : {}) };
    }
    case "tool":
      only(o, ["kind", "name"], what);
      return { kind: "tool", name: text(o.name, `${what}.name`) };
    case "exists": case "gone":
      only(o, ["kind", "target"], what);
      return { kind: o.kind, target: target(o.target, `${what}.target`) };
    default:
      throw new GoalError(`${what}.kind must be near, stat, attribute, tool, exists or gone`);
  }
}

const FIELDS = ["preset", "title", "conditions", "targets", "remotes", "stat", "amount", "item", "onJoin"];
export function parseGoal(raw: unknown): Goal {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new GoalError("goal must be an object");
  const o = raw as Record<string, unknown>;
  only(o, FIELDS, "goal");
  const preset = (o.preset ?? "custom") as Goal["preset"];
  if (!PRESETS.includes(preset)) throw new GoalError(`goal.preset must be one of ${PRESETS.join(", ")}`);
  const g: Goal = {
    preset, title: o.title === undefined ? "" : text(o.title, "goal.title", 160),
    conditions: list(o.conditions, 12, "goal.conditions", condition),
    targets: [...new Set(list(o.targets, 20, "goal.targets", target))],
    remotes: [...new Set(list(o.remotes, 8, "goal.remotes", target))],
    ...(o.onJoin === true ? { onJoin: true } : {}),
  };
  const need = (ok: boolean, message: string) => { if (!ok) throw new GoalError(`${preset}: ${message}`); };
  if (preset === "reach" || preset === "visit") need(!g.targets.some((t) => t.startsWith("PlayerGui.")), "targets must be in the world, not in PlayerGui");
  switch (preset) {
    case "reach":
      need(g.targets.length === 1, "give one instance in goal.targets");
      g.conditions.push({ kind: "near", target: g.targets[0]! });
      g.title ||= `Reach ${g.targets[0]}`;
      break;
    case "earn": {
      const stat = text(o.stat, "goal.stat"), n = amount(o.amount, "goal.amount");
      g.conditions.push({ kind: "stat", name: stat, op: "gained", value: n });
      g.title ||= `Earn ${n} ${stat}`;
      break;
    }
    case "buy": {
      const stat = text(o.stat, "goal.stat"), n = amount(o.amount, "goal.amount");
      g.conditions.push({ kind: "stat", name: stat, op: "spent", value: n });
      g.title ||= `Buy ${o.item === undefined ? "something" : text(o.item, "goal.item")} for ${n} ${stat}`;
      break;
    }
    case "item":
      g.conditions.push({ kind: "tool", name: text(o.item, "goal.item") });
      g.title ||= `Get the tool ${text(o.item, "goal.item")}`;
      break;
    case "visit":
      need(g.targets.length > 0, "list the places in goal.targets");
      g.title ||= `Reach ${g.targets.length} place(s) in order`;
      break;
    case "explore": g.title ||= "Use every prompt, click detector and touch pad"; break;
    case "remotes": g.title ||= "Remotes withstand malformed values"; break;
    case "custom": need(g.conditions.length > 0, "add at least one condition"); g.title ||= g.conditions.map(describe).join(" and ").slice(0, 160); break;
  }
  if (["visit", "explore", "remotes"].includes(preset)) need(!g.conditions.length, "takes no conditions");
  return g;
}

export function describe(c: Condition): string {
  switch (c.kind) {
    case "near": return `within ${c.radius ?? RADIUS} studs of ${c.target}`;
    case "tool": return `has the tool ${c.name}`;
    case "exists": return `${c.target} exists`;
    case "gone": return `${c.target} is gone`;
    default: {
      const what = c.kind === "stat" ? c.name : `attribute ${c.name}`;
      return c.op === "changed" ? `${what} changed` : c.op === "present" ? `${what} exists` : c.op === "gained" ? `${what} up by ${c.value}` : c.op === "spent" ? `${what} spent, at least ${c.value} at once` : `${what} ${c.op} ${String(c.value)}`;
    }
  }
}

export interface Check { condition: Condition; met: boolean; actual: string }
/** `history` starts with the first reading and ends with the current one. */
export function check(goal: Goal, history: Reading[]): Check[] {
  const now = history.at(-1)!, first = history[0]!;
  return goal.conditions.map((c): Check => {
    switch (c.kind) {
      case "near": {
        const d = distance(now.pos, now.targets[c.target]?.pos);
        return { condition: c, met: d !== null && d <= (c.radius ?? RADIUS), actual: d === null ? "position unknown" : `${d.toFixed(1)} studs away` };
      }
      case "tool": return { condition: c, met: now.tools.includes(c.name), actual: now.tools.length ? `tools: ${now.tools.slice(0, 8).join(", ")}` : "no tools" };
      case "exists": case "gone": {
        const there = !!now.targets[c.target];
        return { condition: c, met: there === (c.kind === "exists"), actual: there ? "exists" : "not there" };
      }
      default: {
        const from = (r: Reading) => (c.kind === "stat" ? r.stats : r.attrs)[c.name];
        const v = from(now), start = from(first);
        if (c.op === "spent") {
          // Largest single drop. Earning in between must not hide the purchase.
          let drop = 0;
          for (let i = 1; i < history.length; i++) { const a = from(history[i - 1]!), b = from(history[i]!); if (isNumber(a) && isNumber(b)) drop = Math.max(drop, a - b); }
          return { condition: c, met: drop >= (c.value as number) - 1e-9, actual: v === undefined ? "not found" : `now ${String(v)}, largest drop ${drop}` };
        }
        const met = v !== undefined && (c.op === "present" ? true : c.op === "changed" ? v !== start : c.op === "==" ? v === c.value
          : isNumber(v) && (c.op === ">=" ? v >= (c.value as number) : c.op === "<=" ? v <= (c.value as number) : isNumber(start) && v - start >= (c.value as number) - 1e-9));
        return { condition: c, met, actual: v === undefined ? "not found" : v === start ? String(v) : `${String(v)}, was ${String(start ?? "missing")}` };
      }
    }
  });
}

/** Paths the probes must look up by name. */
export const watched = (g: Goal) => [...new Set([...g.targets, ...g.conditions.flatMap((c) => "target" in c ? [c.target] : [])])];

/** Closer to the goal means a higher number. Tells progress from standing still. */
export function progress(goal: Goal, history: Reading[]): number {
  const now = history.at(-1)!;
  return check(goal, history).reduce((sum, r) => {
    if (r.met) return sum + 1;
    const c = r.condition;
    if (c.kind === "near") { const d = distance(now.pos, now.targets[c.target]?.pos); return sum + (d === null ? 0 : 0.9 / (1 + d / 20)); }
    if ((c.kind === "stat" || c.kind === "attribute") && isNumber(c.value)) {
      const v = (c.kind === "stat" ? now.stats : now.attrs)[c.name], start = (c.kind === "stat" ? history[0]!.stats : history[0]!.attrs)[c.name];
      if (!isNumber(v)) return sum;
      const have = c.op === "gained" ? v - (isNumber(start) ? start : 0) : c.op === "spent" || c.op === ">=" ? v : 0;
      return sum + 0.9 * Math.max(0, Math.min(1, have / Math.abs(c.value || 1)));
    }
    return sum;
  }, 0);
}
