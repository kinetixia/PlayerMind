// playermind_play: scenarios, gameplay sessions in Studio, reports and comparisons.
import * as os from "node:os";
import * as path from "node:path";
import { Engine, EngineError } from "../engine.js";
import type { OpResult } from "../ops.js";
import type { AgentId } from "../agents/index.js";
import type { StudioLink } from "../types.js";
import { choose, linkOf, withStudio } from "../studio/project.js";
import { sha256, shortId, stableStringify, timestampId } from "../util/hash.js";
import { ENGINE_VERSION } from "../version.js";
import { AGENTS } from "./agents.js";
import { Control } from "./control.js";
import { describe, parseGoal, type Goal } from "./goal.js";
import { PAYLOADS } from "./luau.js";
import { identify } from "./place.js";
import { runTest, type Spec } from "./run.js";
import { scenariosFor } from "./scenarios.js";
import { all, clear, compareSessions, line, load, report, save, savedGoal, testKey, type Session } from "./store.js";

export const PLAY_ACTIONS = ["scenarios", "run", "report", "list", "compare", "clear"] as const;
export const AGENT_IDS = Object.keys(AGENTS) as AgentId[];
export interface PlayOptions {
  action?: string;
  scenario?: string;
  goal?: unknown;
  agent?: string;
  /** repeat a saved session, or the session to report */
  session?: string;
  studio?: string;
  seed?: string;
  repeat?: number;
  maxActions?: number;
  maxMinutes?: number;
  allowPublished?: boolean;
  confirm?: string;
  before?: string;
  after?: string;
  signal?: AbortSignal;
}

export async function opPlay(root: string, o: PlayOptions = {}): Promise<OpResult> {
  const e = new Engine(root);
  await e.requireInit();
  switch (o.action ?? "scenarios") {
    case "scenarios": return scenarios(e);
    case "run": return run(e, o);
    case "report": {
      const s = o.session ? await load(e.ws, o.session) : (await all(e.ws)).sessions.at(-1);
      if (!s) throw new EngineError("There are no gameplay sessions yet.");
      return { text: report(s), data: s };
    }
    case "list": {
      const { sessions, damaged } = await all(e.ws);
      return { text: [...sessions.slice(-30).reverse().map(line), ...(damaged ? [`${damaged} damaged record(s) skipped.`] : [])].join("\n") || "There are no gameplay sessions yet.", data: { sessions: sessions.map((s) => ({ id: s.id, status: s.outcome.status, agent: s.agent, goal: s.goal.title, code: s.code.studio })), damaged } };
    }
    case "compare": return compare(e, o);
    case "clear": return { text: `Deleted ${await clear(e.ws)} gameplay session(s) from .playermind/play/.` };
    default: throw new EngineError(`Choose ${PLAY_ACTIONS.join(", ")}.`);
  }
}

async function project(e: Engine) {
  const { index, analysis } = await e.current();
  const handled = [...new Set(analysis.analyses.filter((a) => a.scriptType !== "client").flatMap((a) => a.facts.remoteHandlers.filter((h) => !h.via).map((h) => h.remote)))];
  return { index, handled, scenarios: scenariosFor(index, handled), code: sha256(stableStringify(e.validityAll(index).files)) };
}

async function scenarios(e: Engine): Promise<OpResult> {
  const p = await project(e);
  const { sessions } = await all(e.ws);
  const rows = p.scenarios.map((s) => {
    const runs = s.goal ? sessions.filter((x) => testKey(x.agent, x.goal) === testKey(s.agent, s.goal!)) : [];
    // A result counts only for the code it ran on.
    const last = runs.filter((x) => x.code.analysis === p.code && !x.code.different.length).at(-1);
    return { ...s, status: last ? last.outcome.status : "GENERATED", session: last?.id, older: last ? undefined : runs.at(-1) };
  });
  return {
    text: [`${rows.length} scenarios from the code. GENERATED means that it has not run on this code.`, ...rows.map((r) => [
      `- ${r.id} [${r.status}] ${r.title} (${r.area}, ${AGENTS[r.agent].name})`,
      `  Expected: ${r.expected}. Before: ${r.preconditions.join("; ")}.${r.evidence.length ? ` Code: ${r.evidence.slice(0, 3).join(", ")}.` : ""}`,
      ...(r.needs ? [`  Can't run yet. Needs ${r.needs}.`] : []),
      ...(r.session ? [`  Session ${r.session}.`] : r.older ? [`  Older result on other code: ${r.older.outcome.status} (${r.older.id}).`] : []),
    ].join("\n")), "Run one with action run and its id as scenario. It needs Roblox Studio with the place open."].join("\n"),
    data: { scenarios: rows.map(({ older, ...r }) => ({ ...r, ...(older ? { older: older.id } : {}) })) },
  };
}

const whole = (v: number | undefined, fallback: number, min: number, max: number, name: string) => {
  if (v === undefined) return fallback;
  if (!Number.isInteger(v) || v < min || v > max) throw new EngineError(`${name} must be a whole number from ${min} to ${max}`);
  return v;
};

async function run(e: Engine, o: PlayOptions): Promise<OpResult> {
  if ([o.scenario, o.goal, o.session].filter((x) => x !== undefined).length !== 1) throw new EngineError("Give one of scenario, goal or session.");
  if (o.agent !== undefined && !AGENT_IDS.includes(o.agent as AgentId)) throw new EngineError(`agent must be one of ${AGENT_IDS.join(", ")}`);
  const p = await project(e);
  let goal: Goal, agent: AgentId, scenario: string | undefined, old: Session | undefined;
  if (o.session !== undefined) {
    old = await load(e.ws, o.session);
    goal = savedGoal(old.goal);
    agent = (o.agent as AgentId) ?? old.agent;
    scenario = old.scenario;
  } else if (o.scenario !== undefined) {
    const s = p.scenarios.find((x) => x.id === o.scenario);
    if (!s) throw new EngineError(`No scenario ${o.scenario.slice(0, 60)}. Use action scenarios.`);
    if (!s.goal) throw new EngineError(`${s.id} can't run from the code alone. It needs ${s.needs}. Pass goal instead.`);
    goal = s.goal;
    agent = (o.agent as AgentId) ?? s.agent;
    scenario = s.id;
  } else {
    goal = parseGoal(o.goal);
    agent = (o.agent as AgentId) ?? (goal.preset === "remotes" ? "exploit-tester" : goal.preset === "explore" ? "explorer" : "beginner");
  }
  if ((agent === "exploit-tester") !== (goal.preset === "remotes")) throw new EngineError("The exploit-tester agent and the goal preset remotes only work together.");
  const seed = o.seed ?? old?.seed ?? "1";
  if (!/^[\w.-]{1,40}$/.test(seed)) throw new EngineError("seed must be 1 to 40 letters, digits, dots or dashes");
  const repeat = whole(o.repeat, 1, 1, 5, "repeat");
  const options = {
    maxActions: whole(o.maxActions, old?.options.maxActions ?? 40, 1, 200, "max_actions"),
    maxMinutes: whole(o.maxMinutes, old?.options.maxMinutes ?? 5, 1, 30, "max_minutes"),
    allowPublished: o.allowPublished === true,
  };
  if (repeat * options.maxMinutes > 60) throw new EngineError("repeat times max_minutes must stay within 60 minutes");

  const place = await withStudio(async (studio) => {
    const { choice, local, lists } = await choose(studio, e.ws.root, p.index, o.studio);
    const list = lists.get(choice.studio.id) ?? await studio.list(choice.studio.id);
    return { ...choice.studio, link: linkOf(choice, p.index, local, list).link, identity: await identify(studio, choice.studio.id, choice.studio.placeId), playing: (await studio.state(choice.studio.id)).playing };
  }, o.signal);
  const { link } = place;
  if (repeat > 1 && place.playing) throw new EngineError("Stop the running playtest first. Each repetition needs a fresh start.");
  // Known before anything starts, so it doesn't take a join to find out.
  const attack = goal.preset === "remotes" && !options.allowPublished;
  if (attack && place.identity.published) throw new EngineError("Nothing was started. This place is published, so malformed values could reach its real DataStores. Use an unpublished copy of the place.");
  // The code binds the consent to this place, this code, this test and to starting or joining.
  const code = shortId("consent", place.id, String(place.identity.published), place.identity.key ?? "", String(place.playing === true), link.codeRevision, agent, stableStringify(goal), stableStringify(options), seed, String(repeat));
  if (o.confirm !== code) return preview(o, { goal, agent, options, repeat, seed, link, playing: place.playing === true, name: place.name, published: place.identity.published, code });

  const done: Session[] = [];
  const spec: Spec = { agent, goal, seed, ...options, handled: p.handled };
  for (let i = 0; i < repeat && !o.signal?.aborted; i++) {
    const at = new Date();
    const game = await Control.open(place.id, o.signal);
    let outcome;
    try { outcome = await runTest(game, spec, p.index); } finally { await game.close(); }
    if (link.different.length) {
      outcome.notes.push("Studio ran other code than the analysed one, so this result doesn't count for the analysed code. Sync and run again.");
      if (outcome.status === "PASS") { outcome.status = "NOT_VERIFIED"; outcome.cause = "test-setup"; outcome.summary += " But Studio runs other code than PlayerMind analysed."; }
    }
    const s: Session = {
      schema: 1, id: timestampId("play", at), at: at.toISOString(), engineVersion: ENGINE_VERSION, ...(scenario ? { scenario } : {}), agent, seed, goal, options,
      environment: { place: place.name, ...(place.placeId ? { placeId: place.placeId } : {}), platform: `${os.platform()}-${os.arch()}` },
      project: { name: path.basename(e.ws.root), ...(p.index.revision ? { revision: p.index.revision } : {}) },
      code: { studio: link.codeRevision, analysis: p.code, compared: link.compared, different: link.different.slice(0, 50) }, outcome,
    };
    await save(e.ws, s);
    done.push(s);
    // The next repetition would hit the same wall.
    if (outcome.status === "BLOCKED") break;
  }
  if (!done.length) throw new EngineError("Cancelled before the first session.");
  const counts = [...new Set(done.map((s) => s.outcome.status))].map((x) => `${done.filter((s) => s.outcome.status === x).length} ${x}`);
  const failed = done.find((s) => s.outcome.status !== "PASS") ?? done[0]!;
  return {
    text: repeat === 1 ? report(done[0]!) : [`${done.length} of ${repeat} repetitions ran: ${counts.join(", ")}.${counts.length > 1 ? " The result is not stable." : ""}`, ...done.map((s) => `- ${line(s)}: ${s.outcome.summary}`), "", report(failed)].join("\n"),
    data: { sessions: done },
  };
}

function preview(o: PlayOptions, x: { goal: Goal; agent: AgentId; options: Session["options"]; repeat: number; seed: string; link: StudioLink; playing: boolean; name: string; published: boolean | null; code: string }): OpResult {
  const { goal, agent, options, link } = x;
  return {
    text: [
      o.confirm !== undefined ? "The confirmation doesn't fit this test. The place, its code or an option changed. Nothing was started." : "Nothing was started yet. This test would:",
      `- ${x.playing ? "join the running playtest" : "start and stop a playtest"} in "${x.name}"${link.placeId ? ` (place ${link.placeId})` : ""}${x.repeat > 1 ? `, ${x.repeat} times` : ""}, for at most ${options.maxMinutes} min and ${options.maxActions} actions each`,
      `- let ${AGENTS[agent].name} (seed ${x.seed}) ${goal.preset === "remotes" ? `call ${goal.remotes.length ? goal.remotes.join(", ") : "up to 8 remotes that the server code handles"} with ${Object.values(PAYLOADS).map((v) => v[1]).join(", ")}` : "walk, press keys and click in the game"}`,
      `- check: ${goal.conditions.map(describe).join("; ") || goal.title}${goal.targets.length ? `. Targets: ${goal.targets.join(", ")}` : ""}`,
      goal.preset === "remotes" ? "The malformed values can damage the test player's data. Use an unpublished copy of the place." : "The agent can trigger anything a player can, including saves to DataStores when the place is published and Studio access to API services is on.",
      x.published === null ? "Studio doesn't say whether this place is published. Tell the creator, and treat it as published." : x.published ? "This place is published." : "This place is not published.",
      ...(options.allowPublished && goal.preset === "remotes" ? ["WARNING: allow_published lets this run in a published place, where the values can reach real DataStores."] : []),
      ...(link.different.length ? [`Studio runs other code than PlayerMind analysed (${link.different.slice(0, 4).join(", ")}), so the best possible result is NOT_VERIFIED. Sync first.`] : []),
      `To start it, get the creator's approval and repeat the call with confirm "${x.code}".`,
    ].join("\n"),
    data: { status: "awaiting-confirmation", confirm: x.code, place: x.name, agent, goal, options, repeat: x.repeat, different: link.different },
  };
}

async function compare(e: Engine, o: PlayOptions): Promise<OpResult> {
  const { sessions } = await all(e.ws);
  const versions = [...new Set([...sessions].reverse().map((s) => s.code.studio))];
  const find = (v: string) => {
    const hits = versions.filter((x) => x.startsWith(v.toLowerCase()));
    if (v.length < 6 || hits.length !== 1) throw new EngineError(`${v.slice(0, 64)} doesn't name one tested code version. Use at least 6 characters of ${versions.map((x) => x.slice(0, 8)).join(", ") || "a version that was tested"}.`);
    return hits[0]!;
  };
  const after = o.after ? find(o.after) : versions[0];
  const before = o.before ? find(o.before) : versions.find((v) => v !== after);
  if (!after || !before) throw new EngineError("A comparison needs sessions on two versions of the code. Run the same scenario again after a change.");
  if (after === before) throw new EngineError("before and after are the same code version.");
  const rows = compareSessions(sessions, before, after);
  const count = (c: string) => rows.filter((r) => r.change === c).length;
  return {
    text: [`Code ${before.slice(0, 8)} → ${after.slice(0, 8)}: ${count("regression")} regression(s), ${count("fixed")} fixed, ${count("unstable")} unstable, ${count("not comparable")} not comparable.`,
      ...rows.map((r) => `- ${r.change}: ${r.title} (${AGENTS[r.agent].name}). Before: ${r.before.join(", ") || "not run"}. After: ${r.after.join(", ") || "not run"}.`),
      "One run per version can differ by chance. Use repeat before you call something a regression."].join("\n"),
    data: { before, after, rows },
  };
}
