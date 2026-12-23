// Rehearsal in playermind: what a run of the real code showed becomes findings, next to what
// reading the code showed. It needs no Studio and starts by itself wherever findings are used.
import { Engine, EngineError } from "./engine.js";
import type { OpResult } from "./ops.js";
import { SIMULATED } from "./report/verdict.js";
import { coverage, limits, rehearse, story, tried, type Rehearsal } from "./sim/index.js";
import type { Problem, ProblemKind } from "./sim/judge.js";
import { acts, behaviour, effect, shifts, short, type Acts, type Shift } from "./sim/deeds.js";
import { looseWorld, PlaceError, type World } from "./sim/place.js";
import type { Deed, Raw } from "./sim/run.js";
import { broken, checkRule, checkRules, loadRules, actionsFor, RuleError, saveRules, words, type Verdict } from "./rules.js";
import { session } from "./studio/project.js";
import type { Finding, FrictionCategory, ProjectIndex, SourceRef } from "./types.js";
import { promises as fs } from "node:fs";
import { readJson } from "./util/fsSafe.js";
import { shortId } from "./util/hash.js";
import type { Workspace } from "./workspace.js";

const KINDS: Record<ProblemKind, { rule: string; category: FrictionCategory; scenario: string; profiles: string[]; twins: string[] }> = {
  syntax: { rule: "run/syntax-error", category: "broken-reference", scenario: "session-flow", profiles: ["first-time", "casual"], twins: [] },
  error: { rule: "run/script-error", category: "broken-mechanic", scenario: "session-flow", profiles: ["first-time", "casual"], twins: ["reference/unresolved-require", "logic/undefined-name", "logic/unknown-class"] },
  stuck: { rule: "run/waits-forever", category: "dead-end", scenario: "session-flow", profiles: ["first-time", "casual"], twins: [] },
  "no-handler": { rule: "run/never-answered", category: "dead-end", scenario: "session-flow", profiles: ["first-time", "casual"], twins: ["reference/remote-never-handled"] },
  "store-error": { rule: "run/data-store-error", category: "data-loss-risk", scenario: "session-flow", profiles: ["progression", "collector"], twins: ["data/unprotected-datastore-call"] },
  "data-loss": { rule: "run/data-wiped", category: "data-loss-risk", scenario: "session-flow", profiles: ["progression", "collector"], twins: [] },
  misspelled: { rule: "run/name-not-found", category: "broken-reference", scenario: "session-flow", profiles: ["first-time", "casual"], twins: ["reference/remote-never-handled"] },
  "stale-number": { rule: "run/leaderboard-behind", category: "missing-feedback", scenario: "session-flow", profiles: ["first-time", "casual"], twins: ["ui/text-set-too-early"] },
  "stale-text": { rule: "run/text-shows-old-amount", category: "missing-feedback", scenario: "session-flow", profiles: ["first-time", "casual"], twins: ["ui/text-set-too-early"] },
  "below-zero": { rule: "run/balance-below-zero", category: "integrity", scenario: "session-flow", profiles: ["optimizer", "casual"], twins: ["logic/refusal-ignored"] },
  "not-saved": { rule: "run/progress-not-saved", category: "data-loss-risk", scenario: "session-flow", profiles: ["progression", "collector"], twins: ["data/no-save-on-leave", "data/loaded-never-saved", "data/loaded-not-saved"] },
  exploit: { rule: "run/exploit", category: "integrity", scenario: "adversarial", profiles: ["adversarial"], twins: ["integrity/client-decides-trusted-value", "integrity/client-number-out-of-range", "integrity/unvalidated-remote-write", "integrity/nan-passes-guard"] },
  "other-player": { rule: "run/changes-other-player", category: "integrity", scenario: "adversarial", profiles: ["adversarial"], twins: ["integrity/client-chosen-target"] },
  spam: { rule: "run/paid-per-message", category: "integrity", scenario: "adversarial", profiles: ["adversarial"], twins: ["integrity/reward-remote-no-cooldown"] },
  "receipt-twice": { rule: "run/purchase-paid-twice", category: "integrity", scenario: "session-flow", profiles: ["collector"], twins: [] },
  "receipt-refused": { rule: "run/purchase-repeats", category: "integrity", scenario: "session-flow", profiles: ["collector"], twins: [] },
  "no-receipt": { rule: "run/purchase-without-item", category: "broken-mechanic", scenario: "shop", profiles: ["collector"], twins: ["monetization/product-without-receipt"] },
  unsavable: { rule: "run/save-refused", category: "data-loss-risk", scenario: "session-flow", profiles: ["progression", "collector"], twins: [] },
  "receipt-lost": { rule: "run/purchase-lost", category: "integrity", scenario: "session-flow", profiles: ["collector"], twins: [] },
  "locked-out": { rule: "run/locked-out", category: "dead-end", scenario: "session-flow", profiles: ["progression", "casual"], twins: [] },
  "unknown-tag": { rule: "run/unknown-tag", category: "broken-reference", scenario: "session-flow", profiles: ["first-time", "casual"], twins: [] },
  "bad-input": { rule: "run/breaks-on-bad-input", category: "integrity", scenario: "adversarial", profiles: ["adversarial"], twins: [] },
  "paid-again": { rule: "run/reward-repeats", category: "integrity", scenario: "session-flow", profiles: ["optimizer", "adversarial"], twins: [] },
  "left-behind": { rule: "run/left-behind", category: "performance", scenario: "session-flow", profiles: ["social", "casual"], twins: [] },
  "not-saved-close": { rule: "run/not-saved-at-shutdown", category: "data-loss-risk", scenario: "session-flow", profiles: ["progression", "collector"], twins: ["data/no-bindtoclose", "data/shutdown-save-unverified"] },
  "own-rule": { rule: "run/own-rule-broken", category: "broken-mechanic", scenario: "session-flow", profiles: ["first-time", "casual", "optimizer"], twins: [] },
  leak: { rule: "run/leak", category: "performance", scenario: "session-flow", profiles: ["social", "casual"], twins: [] },
  "wrong-way": { rule: "run/condition-wrong-way", category: "dead-end", scenario: "shop", profiles: ["first-time", "optimizer"], twins: ["logic/exact-price-refused"] },
  "price-differs": { rule: "run/price-differs", category: "confusing-economy", scenario: "shop", profiles: ["casual", "optimizer"], twins: [] },
  "exact-price": { rule: "run/exact-price-refused", category: "dead-end", scenario: "shop", profiles: ["casual", "optimizer"], twins: ["logic/exact-price-refused"] },
  "unpaid": { rule: "run/works-without-money", category: "integrity", scenario: "shop", profiles: ["optimizer", "adversarial"], twins: ["logic/refusal-ignored"] },
  "never-taken": { rule: "run/price-never-taken", category: "confusing-economy", scenario: "shop", profiles: ["optimizer"], twins: [] },
  "amount-differs": { rule: "run/effect-differs", category: "missing-feedback", scenario: "shop", profiles: ["optimizer", "casual"], twins: [] },
  "time-differs": { rule: "run/time-differs", category: "missing-feedback", scenario: "shop", profiles: ["casual", "optimizer"], twins: [] },
  "never-ends": { rule: "run/effect-never-ends", category: "integrity", scenario: "shop", profiles: ["optimizer", "casual"], twins: [] },
  "opposite": { rule: "run/does-the-opposite", category: "broken-mechanic", scenario: "shop", profiles: ["casual"], twins: [] },
  "level-ignored": { rule: "run/level-ignored", category: "integrity", scenario: "shop", profiles: ["progression"], twins: [] },
  "too-early": { rule: "run/goal-differs", category: "broken-mechanic", scenario: "session-flow", profiles: ["progression"], twins: [] },
  "over-limit": { rule: "run/over-the-limit", category: "integrity", scenario: "shop", profiles: ["optimizer"], twins: [] },
  "still-used": { rule: "run/gone-but-in-use", category: "integrity", scenario: "shop", profiles: ["optimizer", "collector"], twins: [] },
  "one-way": { rule: "run/switch-one-way", category: "broken-mechanic", scenario: "session-flow", profiles: ["casual"], twins: [] },
  "not-yours": { rule: "run/used-on-foreign-place", category: "integrity", scenario: "adversarial", profiles: ["social", "adversarial"], twins: ["integrity/other-players-thing"] },
  "other-name": { rule: "run/paid-into-other-name", category: "broken-mechanic", scenario: "shop", profiles: ["casual", "collector"], twins: [] },
  "not-owned": { rule: "run/used-without-owning", category: "integrity", scenario: "adversarial", profiles: ["adversarial"], twins: [] },
  "sell-profit": { rule: "run/sells-for-more", category: "confusing-economy", scenario: "shop", profiles: ["optimizer"], twins: ["economy/sell-loop"] },
  "still-reserved": { rule: "run/place-never-freed", category: "dead-end", scenario: "session-flow", profiles: ["first-time", "casual"], twins: [] },
  "away-unlimited": { rule: "run/away-without-limit", category: "confusing-economy", scenario: "session-flow", profiles: ["progression", "optimizer"], twins: [] },
  "used-up": { rule: "run/material-lost", category: "broken-mechanic", scenario: "shop", profiles: ["casual", "collector"], twins: [] },
  "claims-again": { rule: "run/claims-again", category: "confusing-economy", scenario: "shop", profiles: ["optimizer", "progression"], twins: [] },
  "shared-data": { rule: "run/shared-start-values", category: "integrity", scenario: "session-flow", profiles: ["first-time", "social"], twins: ["logic/shared-template"] },
  "not-kept": { rule: "run/purchase-not-saved", category: "data-loss-risk", scenario: "session-flow", profiles: ["collector", "progression"], twins: ["data/loaded-not-saved"] },
  "over-full": { rule: "run/more-than-full", category: "missing-feedback", scenario: "session-flow", profiles: ["casual"], twins: [] },
  "grows": { rule: "run/world-fills-up", category: "performance", scenario: "session-flow", profiles: ["social", "casual"], twins: [] },
  "not-shown": { rule: "run/old-value-shown", category: "missing-feedback", scenario: "session-flow", profiles: ["casual", "first-time"], twins: [] },
};
export const LABELS: Record<ProblemKind, string> = {
  syntax: "script that doesn't compile", error: "script error", stuck: "endless wait", "no-handler": "unanswered call", "store-error": "unprotected data store call",
  "data-loss": "wiped save", "not-saved": "lost progress", exploit: "working exploit", "other-player": "change to another player", spam: "unlimited reward",
  "stale-number": "old amount on the leaderboard", "stale-text": "old amount on the screen",
  "receipt-twice": "purchase paid twice", "receipt-refused": "repeating purchase", "no-receipt": "purchase without item", unsavable: "save that always fails", "receipt-lost": "purchase that gets lost", "locked-out": "locked-out player", "unknown-tag": "tag that nothing has", misspelled: "misspelled name", "below-zero": "purchase without money", "bad-input": "crash on bad input", leak: "leak", "paid-again": "reward paid for nothing new", "left-behind": "things left behind", "not-saved-close": "progress lost at shutdown",
  "own-rule": "broken rule of this game", "wrong-way": "condition the wrong way round", "price-differs": "price that differs from its text", "exact-price": "refused exact price", unpaid: "purchase without enough money", "never-taken": "price that is never taken", "amount-differs": "effect that differs from its text", "time-differs": "time that differs from its text",
  "never-ends": "effect that never ends", opposite: "effect that does the opposite", "level-ignored": "ignored level", "too-early": "goal that differs from its text", "over-limit": "limit that doesn't hold", "still-used": "sold item still in use", "one-way": "switch that never goes back", "not-yours": "use of another player's place",
  "other-name": "purchase written to the wrong name", "not-owned": "item used without owning it", "sell-profit": "endless money by buying and selling", "still-reserved": "place that is never freed", "away-unlimited": "unlimited pay for time away",
  "used-up": "material used up for nothing", "claims-again": "prize that can be claimed again", "shared-data": "data shared by new players", "not-kept": "purchase that is not saved", "over-full": "more than the maximum on the screen", "grows": "world that fills up", "not-shown": "old value on the screen",
};
const LIMITS = "The game's own code ran in playermind's simulated Roblox, not in Studio. Physics, animation and rendering are only roughly there.";
const RETEST = "/playermind:play rehearse";

const ref = (p: { file: string; line: number; script: string }): SourceRef => ({ file: p.file, instancePath: p.script, lineStart: p.line, lineEnd: p.line });
export function findingOf(p: Problem): Finding {
  const k = KINDS[p.kind];
  return {
    id: `F-${shortId(k.rule, p.key)}`, rule: k.rule, title: p.title, category: k.category, severity: p.severity, profiles: k.profiles, scenario: k.scenario,
    evidence: p.detail,
    provenance: { sources: p.at ? [ref(p.at)] : [], method: SIMULATED, confidence: p.certainty === "sure" ? "high" : "medium", status: p.certainty === "sure" ? "confirmed" : "inferred", limits: LIMITS },
    level: "B-deterministic", suggestedFix: p.fix, retest: RETEST,
    ...(p.kind === "exploit" ? { attack: { preconditions: ["An exploit tool that can send remote messages. Every player can get one."], impact: p.detail } } : {}),
    ...(p.trace.length > 1 ? { chain: p.trace.map((t) => ({ file: t.file, line: t.line, label: t.label ? `in ${t.label}` : "called here" })).reverse() } : {}),
  };
}

/** The same problem, found by reading and by running, stays one finding with both kinds of evidence. */
export function combine(read: Finding[], problems: Problem[]): Finding[] {
  const out = [...read];
  const order = ["critical", "high", "medium", "low", "info"];
  for (const p of problems) {
    // What rests on a stand-in for something missing is shown in the rehearsal itself, not as a finding.
    if (p.certainty === "possible") continue;
    const f = findingOf(p), twins = KINDS[p.kind].twins;
    const i = p.at ? out.findIndex((x) => twins.includes(x.rule) && !x.provenance.method.includes(SIMULATED) && x.provenance.sources.some((s) => s.file === p.at!.file && (Math.abs(s.lineStart - p.at!.line) <= 1 || named(x, p)))) : out.findIndex((x) => twins.includes(x.rule));
    if (i < 0) { out.push(f); continue; }
    const x = out[i]!, sure = p.certainty === "sure";
    out[i] = {
      ...x, evidence: `${x.evidence} It happened when the code ran in the simulated Roblox. ${p.detail}`,
      severity: order.indexOf(f.severity) < order.indexOf(x.severity) ? f.severity : x.severity,
      ...(sure ? { level: "B-deterministic" as const } : {}),
      provenance: sure ? { ...x.provenance, method: `${x.provenance.method}+${SIMULATED}`, confidence: "high", status: "confirmed", limits: LIMITS } : x.provenance,
    };
  }
  return out;
}
/** Both speak about the same remote. */
function named(f: Finding, p: Problem): boolean {
  const remote = /through (\S+)$/.exec(p.title)?.[1] ?? /^(\S+) (?:pays|never answers)/.exec(p.title)?.[1];
  const name = remote?.split(".").at(-1);
  return !!name && (f.title + " " + f.evidence).split(/[^\w]+/).includes(name);
}

export type Mode = "auto" | "off";
interface Ask { world?: World; fresh?: boolean; place?: string; seconds?: number; signal?: AbortSignal; saved?: boolean }
/** Play the project as it is now, or null when there is nothing to play. */
export async function rehearsal(ws: Workspace, index: ProjectIndex | null, o: Ask = {}): Promise<Rehearsal | null> {
  await ws.assertSafe();
  let world = o.world;
  if (!world && index?.studio && !o.place) {
    const list = session(ws.root).code?.list.scripts;
    if (!list?.length) return null;
    world = looseWorld(list.flatMap((s) => s.text === undefined ? [] : [{ path: s.instancePath, side: s.side as "client" | "server" | "module", text: s.text, file: s.path }]));
  }
  const r = await rehearse(ws.root, ".playermind", ".rocore", { ...o, ...(world ? { world } : {}) });
  if (!r) return r;
  // The creator's own rules can change without the code, so they are checked on every result.
  const { rules } = await loadRules(ws);
  return rules.length ? { ...r, problems: [...broken(checkRules(rules, r.raw), r.world), ...r.problems] } : r;
}

const place = (p: Problem) => p.at ? ` · ${p.at.file}:${p.at.line}${/\.rbx[lm]x?$/i.test(p.at.file) ? ` (${p.at.script})` : ""}` : "";
const certain = { sure: "certain", likely: "likely", possible: "check first" };
export function describe(p: Problem): string[] {
  return [`- ${p.severity.toUpperCase()} · ${certain[p.certainty]} · ${p.title}${place(p)}`, `  ${p.detail}`, `  Fix: ${p.fix}`, ...(p.trace.length > 1 ? [`  Called from ${p.trace.slice(1, 5).map((t) => `${t.file}:${t.line}`).join(", ")}`] : [])];
}

/** The first state of a session's game, saved by the edit hook. */
async function earlier(ws: Workspace): Promise<{ acts: Acts; at: number } | undefined> {
  let best: { acts: Acts; at: number } | undefined;
  for (const name of (await fs.readdir(ws.p()).catch(() => [] as string[])).filter((n) => /^acts-[a-f0-9]{12}\.json$/.test(n))) {
    const st = await fs.lstat(ws.p(name)).catch(() => null);
    if (!st?.isFile() || best && st.mtimeMs <= best.at) continue;
    const v = validActs(await readJson<unknown>(ws.p(name), 1_000_000).catch(() => null));
    if (v) best = { acts: v, at: st.mtimeMs };
  }
  return best;
}
export const validActs = (v: unknown): Acts | undefined => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length <= 200 && Object.entries(v).every(([k, x]) => k.length <= 300 && typeof x === "string" && x.length <= 600) ? v as Acts : undefined;

const NOTE = "Tried by a newcomer with a full purse. The number of players, the map and chance can change what happens in the real game.";
/** Every action in one line. Whoever knows what the game is meant to do can see here what it does. */
function actionList(raw: Raw, most: number): string[] {
  const deeds = raw.deeds ?? [], idle = (d: Deed) => d.probed && !d.gone && !d.unsent && !effect(d) && !d.poor && !d.high && !Object.keys(d.world ?? {}).length;
  const line = (d: Deed) => {
    const said = Object.values(d.says ?? {}).slice(0, 2).map((t) => `"${t.slice(0, 60)}"`).join(", "), does = behaviour(d, raw);
    const at = /^(.*):(\d+)$/.exec(d.server ?? "") ? ` · ${d.server}` : "";
    return `- ${d.kind} ${short(d.name)}${d.text.trim() ? ` "${d.text.trim().slice(0, 80)}"` : ""}: ${does.length ? does.join("; ") : d.probed ? "no effect" : "only on the player's own screen"}${said ? `. Then on the screen: ${said}` : ""}${at}`;
  };
  const active = deeds.filter((d) => !idle(d)), dead = deeds.filter(idle);
  return [...active.slice(0, most).map(line), ...(active.length > most ? [`${active.length - most} more. Use full to see all.`] : []),
    ...(dead.length ? ["", "Reached the server and never changed anything the server knows. Right for a message or an action that needs more than this run has, wrong for the rest:", ...dead.slice(0, most).map(line)] : [])];
}
const shiftLine = (s: Shift) => { const name = s.key.split("|")[1] ?? s.key; return s.what === "changed" ? [`- ${name}`, `  before: ${s.before}`, `  now: ${s.after}`] : [`- ${name} is ${s.what}: ${s.after ?? s.before}`]; };

export interface RulesOptions { action?: "list" | "add" | "keep" | "remove"; id?: string; rule?: Record<string, unknown>; signal?: AbortSignal }
/** The creator's own rules: list them with what the last run says, add one, keep an action as it is, or remove one. */
export async function opRules(root: string, o: RulesOptions = {}): Promise<OpResult> {
  const e = new Engine(root), action = o.action ?? "list";
  await e.requireInit();
  const { rules, skipped } = await loadRules(e.ws);
  if (skipped && action !== "list") throw new EngineError("rules.json in .playermind has entries that can't be read. Repair or delete the file first, so that nothing gets lost.");
  if (action === "remove") {
    const left = rules.filter((r) => r.id !== o.id);
    if (left.length === rules.length) throw new EngineError("There is no rule with this id. Use action list to see them.");
    await saveRules(e.ws, left);
    return { text: `Removed. ${left.length} rule${left.length === 1 ? "" : "s"} left.`, data: { rules: left } };
  }
  const { index } = await e.current();
  const r = await rehearsal(e.ws, index, { seconds: 45, ...(o.signal ? { signal: o.signal } : {}) }).catch((error) => { if (error instanceof PlaceError) throw new EngineError(error.message); throw error; });
  if (!r) throw new EngineError("There are no scripts to run.");
  let list = rules;
  if (action === "add" || action === "keep") {
    if (rules.length >= 200) throw new EngineError("200 rules are the most. Remove one first.");
    try {
      let next = o.rule ?? {};
      if (action === "keep") {
        const found = actionsFor(String(next.action ?? ""), (r.raw.deeds ?? []).filter((d) => d.probed && !d.gone && !d.unsent));
        if (found.length !== 1) throw new RuleError(found.length ? `This can mean ${found.slice(0, 5).map((d) => short(d.name)).join(", ")}. Use the full name.` : "No such action was reached in the run. playermind_rehearse with show actions lists them.");
        next = { name: next.name ?? `${short(found[0]!.name).split(".").at(-1)} stays as it is`, action: short(found[0]!.name), same: words(found[0]!) };
      }
      const rule = checkRule(next);
      list = [...rules.filter((x) => x.id !== rule.id), rule];
    } catch (error) { if (error instanceof RuleError) throw new EngineError(error.message); throw error; }
    await saveRules(e.ws, list);
  }
  const all = checkRules(list, r.raw), show = action === "list" ? all : all.slice(-1), n = (s: Verdict["status"]) => all.filter((v) => v.status === s).length;
  return {
    text: [
      `# Rules of this game · ${n("kept")} kept, ${n("broken")} broken${n("unclear") ? `, ${n("unclear")} not checked` : ""}`,
      ...(all.length ? show.map((v) => `- ${v.status === "unclear" ? "not checked" : v.status} · ${v.rule.name} · ${v.rule.id}${v.why && v.status !== "kept" ? `\n  ${v.why}` : ""}`) : ["None yet. Add what only the creator knows, for example that the sword costs 100 coins. Every later edit is checked against it."]),
      ...(skipped ? [`${skipped} entr${skipped === 1 ? "y" : "ies"} in rules.json can't be read.`] : []),
      "", LIMITS,
    ].join("\n"),
    data: { rules: all.map((v) => ({ ...v.rule, status: v.status, why: v.why })), skipped },
  };
}

export interface RehearseOpOptions { show?: "problems" | "actions" | "changes"; fresh?: boolean; place?: string; full?: boolean; signal?: AbortSignal }
export async function opRehearse(root: string, o: RehearseOpOptions = {}): Promise<OpResult> {
  const e = new Engine(root);
  await e.requireInit();
  const { index } = await e.current();
  let r: Rehearsal | null;
  try { r = await rehearsal(e.ws, index, { ...(o.fresh ? { fresh: true } : {}), ...(o.place ? { place: o.place } : {}), ...(o.signal ? { signal: o.signal } : {}), seconds: 45 }); }
  catch (error) { if (error instanceof PlaceError) throw new EngineError(error.message); throw error; }
  if (!r) throw new EngineError("There are no scripts to run.");
  const { raw, problems, world } = r, c = coverage(raw);
  const show = problems.filter((p) => o.full || p.certainty !== "possible"), hidden = problems.length - show.length;
  const old = new Set(r.before?.map((k) => k.key)), now = new Set(problems.map((p) => p.key));
  const gone = r.before?.filter((k) => k.certainty !== "possible" && !now.has(k.key)) ?? [];
  const most = o.full ? 60 : 12;
  if (o.show === "actions" || o.show === "changes") {
    const base = o.show === "changes" ? await earlier(e.ws) : undefined, now = acts(raw);
    const moved = base && now ? shifts(base.acts, now) : [];
    const text = o.show === "actions"
      ? [`# What the actions do · ${(raw.deeds ?? []).length}`, ...(raw.deeds?.length ? actionList(raw, o.full ? 200 : 40) : ["The run found nothing to press, touch or use, or it ended before it got there."])]
      : !base ? ["# Changed actions", "Nothing to compare with. The state before an edit is kept from the first edit of a session on."]
      : !now ? ["# Changed actions", "The run was cut short before all actions were tried, so nothing can be compared. Call it again with fresh."]
      : [`# Changed actions · ${moved.length || "none"}`, `Compared with the start of the last session that edited this game.`, ...moved.slice(0, o.full ? 200 : 30).flatMap(shiftLine), ...(moved.length ? ["Whatever the task didn't ask for is a mistake."] : [])];
    return { text: [...text, "", NOTE, LIMITS].join("\n"), data: { actions: (raw.deeds ?? []).map((d) => ({ kind: d.kind, name: short(d.name), text: d.text, server: d.server, does: behaviour(d), says: Object.values(d.says ?? {}) })), changes: moved, reused: r.reused } };
  }
  return {
    text: [
      `# Rehearsal · ${show.length ? `${show.length} problem${show.length === 1 ? "" : "s"}` : "no problems"}`,
      `${story(raw)} ${c.percent}% of the code lines ran.${r.reused ? " The code is the same as in the last run, so its result is shown." : ""}`,
      `Source: ${world.from.slice(0, 4).join(", ")} · ${world.scripts} scripts, ${world.instances} instances.`,
      ...(r.before ? [`Since the last run: ${show.filter((p) => !old.has(p.key)).length} new, ${gone.length} gone.`] : []),
      "", ...show.slice(0, most).flatMap(describe),
      ...(show.length > most ? [`${show.length - most} more. Use full to see all.`] : []),
      ...(hidden ? [`${hidden} more may come from things that are not in the project. Use full to see them.`] : []),
      ...(raw.deeds?.length ? [`${raw.deeds.length} actions were tried one by one. Use show: "actions" to read what each of them does.`] : []),
      ...(c.dark.length ? [`Never ran: ${c.dark.slice(0, 8).join(", ")}${c.dark.length > 8 ? ` and ${c.dark.length - 8} more` : ""}.`] : []),
      "", "## Limits", LIMITS, ...limits(raw, world),
    ].join("\n"),
    data: { problems: show, hidden, coverage: c, seconds: raw.wall / 1000, minutes: raw.time / 60, actions: tried(raw), phases: raw.phases, reused: r.reused, gone: gone.length, from: world.from, limits: limits(raw, world) },
  };
}
