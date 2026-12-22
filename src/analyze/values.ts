// Small questions about the code of one file: which place a line changes, by how much, and what
// a value is made of. The rules in habits.ts and rewards.ts are built from these.
import { visit, type Expr, type Stat, type Variable } from "../luau/ast.js";
import { bare } from "./slips.js";

export type Call = Extract<Expr, { k: "call" }>;
export type Assign = Extract<Stat, { k: "assign" }>;

export const CHILD = /^(?:FindFirstChild|WaitForChild)$/;
export const WAITS = /^(?:Wait|InvokeClient|InvokeServer|GetAsync|SetAsync|UpdateAsync|IncrementAsync|RemoveAsync|RequestAsync|PostAsync|LoadAsync|LoadProfileAsync|StartSessionAsync|GetSortedAsync|GetProductInfo|UserOwnsGamePassAsync|GetRankInGroup|IsInGroup|LoadAsset)$/;
export const isPause = (c: Call) => c.method ? WAITS.test(c.method) : c.of.k === "name" ? /^(?:wait|Wait)$/.test(c.of.name) && !c.of.ref : c.of.k === "index" && c.of.key === "wait" && c.of.of.k === "name" && c.of.of.name === "task";
export const isConst = (e: Expr | undefined, word: string) => { const x = e && bare(e); return x?.k === "value" && x.value === word; };

/** One text for one place, also when a local stands for a part of it. Null when that can't be told. */
export function place(e: Expr, deep = 0): string | null {
  const x = bare(e);
  if (deep > 12) return null;
  if (x.k === "name") return x.ref?.init && !x.ref.param && !x.ref.writes.length ? place(x.ref.init, deep + 1) ?? named(x) : named(x);
  if (x.k === "text") return x.mixed ? null : x.value;
  if (x.k === "value") return x.value;
  if (x.k === "index") { const of = place(x.of, deep + 1), by = x.key ?? (x.by && place(x.by, deep + 1)); return of && by ? `${of}[${by}]` : null; }
  if (x.k === "call" && x.method && CHILD.test(x.method) && x.args[0]) { const of = place(x.of, deep + 1), by = place(x.args[0], deep + 1); return of && by ? `${of}[${by}]` : null; }
  // dataOf(player), Data.get(player), Data:Get(player)
  if (x.k === "call" && x.args[0]) {
    const f = callee(x), by = place(x.args[0], deep + 1);
    return f && f !== "require" && by ? `${f}[${by}]` : null;
  }
  // inventory[player] or {}
  if (x.k === "two" && x.op === "or") return place(x.a, deep + 1);
  return null;
}
/** Data.get or Data:get, as it is written */
export function callee(x: Call): string | null {
  const text = (e: Expr): string | null => { const y = bare(e); return y.k === "name" ? y.name : y.k === "index" && y.key ? (text(y.of) ?? "") + "." + y.key : null; };
  const of = text(x.of);
  return of && (x.method ? `${of}:${x.method}` : of);
}
export const named = (x: Extract<Expr, { k: "name" }>) => x.ref ? `${x.name}@${x.ref.line}.${x.ref.fn}` : x.name;
/** The names a value is made of, through locals. */
export function sources(e: Expr, into = new Set<Variable>(), deep = 0): Set<Variable> {
  if (deep > 8) return into;
  visit([{ k: "return", values: [e], line: e.line }], { expr(x) {
    if (x.k === "fn") return false;
    if (x.k === "name" && x.ref && !into.has(x.ref)) { into.add(x.ref); if (x.ref.init && !x.ref.param) sources(x.ref.init, into, deep + 1); }
    return;
  } });
  return into;
}
export function number(e: Expr | undefined, deep = 0): number {
  const x = e && bare(e);
  if (!x || deep > 6) return NaN;
  if (x.k === "value") return Number(x.value.replaceAll("_", ""));
  if (x.k === "name" && x.ref?.init && !x.ref.writes.length && !x.ref.param) return number(x.ref.init, deep + 1);
  if (x.k === "two" && ["*", "+", "-", "/"].includes(x.op)) { const a = number(x.a, deep + 1), b = number(x.b, deep + 1); return x.op === "*" ? a * b : x.op === "+" ? a + b : x.op === "-" ? a - b : a / b; }
  return NaN;
}
/** How a statement moves a value: up, down, away, or to something else. */
export function moves(x: Assign): "up" | "down" | "gone" | "set" {
  const v = x.values[0] && bare(x.values[0]);
  if (x.op === "+=") return "up";
  if (x.op === "-=") return "down";
  if (isConst(v, "nil")) return "gone";
  if (v?.k === "two" && (v.op === "+" || v.op === "-")) { const a = place(v.a), b = place(x.to[0]!); if (a && a === b) return v.op === "+" ? "up" : "down"; }
  return "set";
}
export const MONEY = /coin|cash|money|gem|gold|credit|buck|balance|token|currency|point/i;

/** The last name of a place: Coins for data[player].Coins.Value */
export const lastKey = (at: string) => /(\w+)(?:@[\d.]+)?\]?(?:\[Value\])?$/.exec(at)?.[1] ?? "";
export const GIVES = /^(?:add|give|award|grant|increment|increase|deposit|earn)/i, TAKES = /^(?:take|remove|spend|subtract|deduct|withdraw|decrease|charge)/i;
/**
 * Money that goes up or down in this statement, also through a wallet of the game's own:
 * data.Coins += 5, session:Add("Coins", 5), addCoins(player, 5)
 */
export function money(x: Stat): { name: string; way: "up" | "down"; line: number } | undefined {
  if (x.k === "assign" && x.to.length === 1) {
    const at = place(x.to[0]!), way = moves(x), name = at ? lastKey(at) : "";
    return (way === "up" || way === "down") && MONEY.test(name) ? { name, way, line: x.line } : undefined;
  }
  const c = x.k === "call" ? bare(x.call) : undefined;
  if (c?.k !== "call") return;
  const fn = c.method ?? /(\w+)$/.exec(callee(c) ?? "")?.[1] ?? "", takes = TAKES.test(fn);
  if (!takes && !GIVES.test(fn)) return;
  const said = c.args.find((a) => bare(a).k === "text"), word = said ? (bare(said) as { value: string }).value : "", last = c.args.at(-1) && bare(c.args.at(-1)!);
  if (!last || last.k === "text" || last.k === "fn" || last.k === "table") return;
  const less = last.k === "one" && last.op === "-";
  // A minus in front of the amount says that something is paid, whatever the money is called.
  if (MONEY.test(word) || MONEY.test(fn) || less && word) return { name: word || fn.replace(GIVES, "").replace(TAKES, "") || "the money", way: takes !== less ? "down" : "up", line: x.line };
  return;
}
