// Rehearsal in playermind: what a run of the real code showed becomes findings, next to what
// reading the code showed. It needs no Studio and starts by itself wherever findings are used.
import { Engine, EngineError } from "./engine.js";
import type { OpResult } from "./ops.js";
import { SIMULATED } from "./report/verdict.js";
import { coverage, limits, rehearse, story, tried, type Rehearsal } from "./sim/index.js";
import type { Problem, ProblemKind } from "./sim/judge.js";
import { looseWorld, PlaceError, type World } from "./sim/place.js";
import { session } from "./studio/project.js";
import type { Finding, FrictionCategory, ProjectIndex, SourceRef } from "./types.js";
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
  leak: { rule: "run/leak", category: "performance", scenario: "session-flow", profiles: ["social", "casual"], twins: [] },
};
export const LABELS: Record<ProblemKind, string> = {
  syntax: "script that doesn't compile", error: "script error", stuck: "endless wait", "no-handler": "unanswered call", "store-error": "unprotected data store call",
  "data-loss": "wiped save", "not-saved": "lost progress", exploit: "working exploit", "other-player": "change to another player", spam: "unlimited reward",
  "stale-number": "old amount on the leaderboard", "stale-text": "old amount on the screen",
  "receipt-twice": "purchase paid twice", "receipt-refused": "repeating purchase", "no-receipt": "purchase without item", unsavable: "save that always fails", "receipt-lost": "purchase that gets lost", "locked-out": "locked-out player", "unknown-tag": "tag that nothing has", misspelled: "misspelled name", "below-zero": "purchase without money", "bad-input": "crash on bad input", leak: "leak", "paid-again": "reward paid for nothing new", "left-behind": "things left behind", "not-saved-close": "progress lost at shutdown",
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
  return rehearse(ws.root, ".playermind", ".rocore", { ...o, ...(world ? { world } : {}) });
}

const place = (p: Problem) => p.at ? ` · ${p.at.file}:${p.at.line}${/\.rbx[lm]x?$/i.test(p.at.file) ? ` (${p.at.script})` : ""}` : "";
const certain = { sure: "certain", likely: "likely", possible: "check first" };
export function describe(p: Problem): string[] {
  return [`- ${p.severity.toUpperCase()} · ${certain[p.certainty]} · ${p.title}${place(p)}`, `  ${p.detail}`, `  Fix: ${p.fix}`, ...(p.trace.length > 1 ? [`  Called from ${p.trace.slice(1, 5).map((t) => `${t.file}:${t.line}`).join(", ")}`] : [])];
}

export interface RehearseOpOptions { fresh?: boolean; place?: string; full?: boolean; signal?: AbortSignal }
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
  return {
    text: [
      `# Rehearsal · ${show.length ? `${show.length} problem${show.length === 1 ? "" : "s"}` : "no problems"}`,
      `${story(raw)} ${c.percent}% of the code lines ran.${r.reused ? " The code is the same as in the last run, so its result is shown." : ""}`,
      `Source: ${world.from.slice(0, 4).join(", ")} · ${world.scripts} scripts, ${world.instances} instances.`,
      ...(r.before ? [`Since the last run: ${show.filter((p) => !old.has(p.key)).length} new, ${gone.length} gone.`] : []),
      "", ...show.slice(0, most).flatMap(describe),
      ...(show.length > most ? [`${show.length - most} more. Use full to see all.`] : []),
      ...(hidden ? [`${hidden} more may come from things that are not in the project. Use full to see them.`] : []),
      ...(c.dark.length ? [`Never ran: ${c.dark.slice(0, 8).join(", ")}${c.dark.length > 8 ? ` and ${c.dark.length - 8} more` : ""}.`] : []),
      "", "## Limits", LIMITS, ...limits(raw, world),
    ].join("\n"),
    data: { problems: show, hidden, coverage: c, seconds: raw.wall / 1000, minutes: raw.time / 60, actions: tried(raw), phases: raw.phases, reused: r.reused, gone: gone.length, from: world.from, limits: limits(raw, world) },
  };
}
