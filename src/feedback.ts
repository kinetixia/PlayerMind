// What the creator said about earlier findings. A finding marked wrong stays hidden while the
// cited line is unchanged. Verdicts also move whole rules up or down in this one project.
// They never change a severity, and they never hide a finding nobody has judged.
import { flagEntry, flagId, viewState } from "./autopilot/view.js";
import { Engine, EngineError } from "./engine.js";
import type { OpResult } from "./ops.js";
import { tier } from "./report/verdict.js";
import { session } from "./studio/project.js";
import type { Finding } from "./types.js";
import { readJson, readTextInside, writeJsonAtomic } from "./util/fsSafe.js";
import { sha256 } from "./util/hash.js";
import { redact, stripControl } from "./util/redact.js";
import type { Workspace } from "./workspace.js";

export type Verdict = "right" | "wrong";
/** target is the finding without its line numbers. line is a hash of the cited code. */
export interface Entry { id: string; rule: string; target: string; line?: string; verdict: Verdict; title: string; note?: string; at: string }
const MAX = 500;
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

export async function readFeedback(ws: Workspace): Promise<Entry[]> {
  const o = await readJson<{ v: number; items: Entry[] }>(ws.p("feedback.json"), 2_000_000).catch(() => null);
  if (o?.v !== 1 || !Array.isArray(o.items)) return [];
  return o.items.filter((i) => i && text(i.id, 64) && text(i.rule, 120) && text(i.target, 64) && text(i.title, 400) && text(i.at, 40)
    && (i.verdict === "right" || i.verdict === "wrong") && (i.line === undefined || text(i.line, 64)) && (i.note === undefined || text(i.note, 300))).slice(-MAX);
}
export async function saveFeedback(ws: Workspace, entry: Omit<Entry, "at" | "title" | "note"> & { title: string; note?: string }): Promise<void> {
  const plain = (s: string, max: number) => stripControl(redact(s)).replace(/\s+/g, " ").trim().slice(0, max);
  const note = entry.note === undefined ? "" : plain(entry.note, 300);
  const items = (await readFeedback(ws)).filter((i) => !(i.rule === entry.rule && i.target === entry.target && i.line === entry.line));
  const { note: _note, ...rest } = entry;
  items.push({ ...rest, title: plain(entry.title, 400) || entry.rule, ...(note ? { note } : {}), at: new Date().toISOString() });
  await ws.assertSafe();
  await writeJsonAtomic(ws.p("feedback.json"), { v: 1, items: items.slice(-MAX) }, false);
}
export async function dropFeedback(ws: Workspace, id: string): Promise<Entry | undefined> {
  const items = await readFeedback(ws), found = items.find((i) => i.id === id);
  if (found) { await ws.assertSafe(); await writeJsonAtomic(ws.p("feedback.json"), { v: 1, items: items.filter((i) => i !== found) }, false); }
  return found;
}

export const targetOf = (f: Finding) => sha256(JSON.stringify([f.rule, f.provenance.sources[0]?.file ?? "", f.title])).slice(0, 32);
/** Hash of the cited lines without their indentation. */
export async function lineOf(root: string, f: Finding): Promise<string | undefined> {
  const s = f.provenance.sources[0];
  if (!s) return undefined;
  const live = session(root).code?.list.scripts.find((x) => x.path === s.file)?.text;
  const code = live ?? await readTextInside(root, s.file, 1_000_000).catch(() => undefined);
  if (code === undefined) return undefined;
  const lines = code.split("\n").slice(s.lineStart - 1, Math.min(s.lineEnd, s.lineStart + 40)).map((l) => l.trim());
  return sha256(lines.join("\n")).slice(0, 32);
}

/** How often a rule was right here, from 0 to 1. Without verdicts it is 0.5. */
export function trustIn(rule: string, items: Entry[]): number {
  const own = items.filter((i) => i.rule === rule), right = own.filter((i) => i.verdict === "right").length;
  return (right + 1) / (own.length + 2);
}
const often = (rule: string, items: Entry[]) => {
  const t = trustIn(rule, items);
  // One or two verdicts say little about a rule.
  return items.filter((i) => i.rule === rule).length < 3 ? 0 : t <= 0.34 ? -1 : t >= 0.66 ? 1 : 0;
};

export async function applyFeedback(root: string, findings: Finding[], items: Entry[]): Promise<{ findings: Finding[]; dismissed: Finding[] }> {
  if (!items.length) return { findings, dismissed: [] };
  const wrong = new Map<string, Entry[]>();
  for (const i of items) if (i.verdict === "wrong") wrong.set(i.target, [...wrong.get(i.target) ?? [], i]);
  const kept: Finding[] = [], dismissed: Finding[] = [];
  for (const f of findings) {
    const hits = wrong.get(targetOf(f));
    if (!hits) { kept.push(f); continue; }
    const line = await lineOf(root, f);
    (hits.some((h) => h.line === line) ? dismissed : kept).push(f);
  }
  // The order inside one severity follows the verdicts. A stable sort keeps the rest as it was.
  const order = new Map(kept.map((f) => [f, tier(f) * 10 + often(f.rule, items)]));
  return { findings: kept.sort((a, b) => order.get(b)! - order.get(a)!), dismissed };
}

/** Record, change or list verdicts. ids come from autopilot, friction, gate and the views. */
export async function opFeedback(root: string, o: { id?: string; verdict?: string; note?: string }): Promise<OpResult> {
  const e = new Engine(root);
  await e.requireInit();
  if (o.id === undefined) {
    if (o.verdict !== undefined || o.note !== undefined) throw new EngineError("Pass the id of the finding.");
    const items = await readFeedback(e.ws);
    const rules = [...new Set(items.map((i) => i.rule))].map((rule) => ({ rule, right: items.filter((i) => i.rule === rule && i.verdict === "right").length, wrong: items.filter((i) => i.rule === rule && i.verdict === "wrong").length, effect: often(rule, items) }));
    return { text: items.length ? [`${items.length} verdict(s) in this project`, ...rules.map((r) => `- ${r.rule} · ${r.right} right, ${r.wrong} wrong${r.effect ? ` · listed ${r.effect > 0 ? "earlier" : "later"} within its severity` : ""}`),
      ...items.filter((i) => i.verdict === "wrong").slice(-10).map((i) => `- hidden · ${i.id} · ${i.title}${i.note ? ` · ${i.note}` : ""}`)].join("\n") : "No verdicts yet.", data: { items, rules } };
  }
  if (!["right", "wrong", "clear"].includes(o.verdict ?? "")) throw new EngineError("verdict must be right, wrong or clear.");
  if (o.verdict === "clear") {
    const gone = await dropFeedback(e.ws, o.id);
    return { text: gone ? `Forgot the verdict on ${o.id}.` : `There is no verdict on ${o.id.slice(0, 40)}.`, data: { cleared: !!gone } };
  }
  const verdict = o.verdict as Verdict, note = o.note === undefined ? {} : { note: o.note };
  if (o.id.startsWith("V-")) {
    const key = Object.values((await viewState(e.ws)).seen).flatMap((s) => s.flags).find((k) => flagId(k) === o.id);
    const known = (await readFeedback(e.ws)).find((i) => i.id === o.id);
    if (!key && !known) throw new EngineError(`No point ${o.id.slice(0, 40)} in the last looks.`);
    await saveFeedback(e.ws, known ? { ...known, verdict, ...note } : { id: o.id, ...flagEntry(key!), verdict, title: key!.replaceAll("|", " · "), ...note });
  } else {
    const { findings, dismissed } = await e.frictionFindings();
    const f = [...findings, ...dismissed].find((x) => x.id === o.id);
    if (!f) throw new EngineError(`No current finding ${o.id.slice(0, 40)}.`);
    const line = await lineOf(root, f);
    await saveFeedback(e.ws, { id: f.id, rule: f.rule, target: targetOf(f), ...(line ? { line } : {}), verdict, title: f.title, ...note });
  }
  return { text: verdict === "wrong" ? `Noted. ${o.id} stays hidden until ${o.id.startsWith("V-") ? "the verdict is cleared" : "the cited code changes"}.` : `Noted. ${o.id} was right.`, data: { id: o.id, verdict } };
}
