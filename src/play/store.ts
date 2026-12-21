// Saved gameplay sessions, their report and the comparison between code versions.
import { promises as fs } from "node:fs";
import { AGENTS } from "./agents.js";
import { assertSafeId, type Workspace } from "../workspace.js";
import { readJson, writeJsonAtomic } from "../util/fsSafe.js";
import { shortId, stableStringify } from "../util/hash.js";
import type { AgentId } from "../agents/index.js";
import { parseGoal, type Goal } from "./goal.js";
import type { Outcome, Status } from "./run.js";

export interface Session {
  schema: 1;
  id: string;
  at: string;
  engineVersion: string;
  scenario?: string;
  agent: AgentId;
  seed: string;
  goal: Goal;
  options: { maxActions: number; maxMinutes: number; allowPublished: boolean };
  environment: { place: string; placeId?: number; platform: string };
  project: { name: string; revision?: string };
  /** studio: the code that ran. analysis: the folder or Studio code PlayerMind had analysed. */
  code: { studio: string; analysis: string; compared: number; different: string[] };
  outcome: Outcome;
}

const KEEP = 200;
const STATUSES: Status[] = ["PASS", "FAIL", "BLOCKED", "NOT_VERIFIED"];
/** Same test: the seed may differ. */
export const testKey = (agent: AgentId, goal: Goal) => shortId("play", agent, stableStringify({ ...goal, title: "" }));

function valid(s: Session | null, id: string): s is Session {
  try {
    if (!s || s.schema !== 1 || s.id !== id || !Object.hasOwn(AGENTS, s.agent) || !STATUSES.includes(s.outcome?.status) || !Number.isFinite(Date.parse(s.at)) || typeof s.seed !== "string") return false;
    const o = s.outcome;
    return typeof s.code?.studio === "string" && typeof s.code.analysis === "string" && Array.isArray(s.code.different) && typeof s.environment?.place === "string" && !!s.options && !!s.project &&
      typeof o.summary === "string" && [o.checks, o.steps, o.errors, o.exploits, o.untried, o.unreachable, o.notes].every(Array.isArray) && !!s.goal && Array.isArray(s.goal.conditions) && Array.isArray(s.goal.targets) && Array.isArray(s.goal.remotes);
  } catch { return false; }
}
export async function save(ws: Workspace, s: Session): Promise<void> {
  await ws.assertSafe();
  await writeJsonAtomic(ws.p("play", `${s.id}.json`), s);
  const names = await ws.listJson("play");
  for (const old of names.slice(0, Math.max(0, names.length - KEEP))) await fs.rm(ws.p("play", old), { force: true });
}
export async function load(ws: Workspace, id: string): Promise<Session> {
  await ws.assertSafe();
  assertSafeId(id, "session id");
  const s = await readJson<Session>(ws.p("play", `${id}.json`));
  if (!valid(s, id)) throw new Error(s ? `The record of ${id} is damaged.` : `No gameplay session ${id}.`);
  return s;
}
export async function all(ws: Workspace): Promise<{ sessions: Session[]; damaged: number }> {
  await ws.assertSafe();
  const sessions: Session[] = [];
  let damaged = 0;
  for (const name of await ws.listJson("play")) {
    const s = await readJson<Session>(ws.p("play", name)).catch(() => null);
    if (valid(s, name.slice(0, -5))) sessions.push(s); else damaged++;
  }
  return { sessions: sessions.sort((a, b) => a.at.localeCompare(b.at)), damaged };
}
export async function clear(ws: Workspace): Promise<number> {
  await ws.assertSafe();
  const names = await ws.listJson("play");
  for (const n of names) await fs.rm(ws.p("play", n), { force: true });
  return names.length;
}

/** Goal input that parses back to the same goal. Presets are already expanded. */
export function goalInput(g: Goal): Record<string, unknown> {
  const { preset, title, conditions, targets, remotes, onJoin } = g;
  const keep = ["visit", "explore", "remotes"].includes(preset);
  return { preset: keep ? preset : "custom", title, ...(conditions.length ? { conditions } : {}), ...(targets.length ? { targets } : {}), ...(remotes.length ? { remotes } : {}), ...(onJoin ? { onJoin } : {}) };
}
/** Read a saved goal through the same checks as a new one. */
export const savedGoal = (g: Goal): Goal => ({ ...parseGoal(goalInput(g)), preset: g.preset });

const CAUSE = { game: "the game", "test-setup": "the test setup", environment: "the environment (Studio or its connection)", unclear: "not clear from the readings" } as const;
const WHAT: Record<Status, string> = {
  PASS: "the goal was reached in the running game",
  FAIL: "the test ran and the goal was not reached, or an error was found",
  BLOCKED: "the test could not run",
  NOT_VERIFIED: "not enough evidence for either result",
};
const oneLine = (s: string) => s.replace(/\s+/g, " ").replace(/[`|]/g, "'");

export function report(s: Session): string {
  const o = s.outcome;
  const list = (title: string, rows: string[], max: number) => rows.length ? ["", `### ${title}`, ...rows.slice(0, max), ...(rows.length > max ? [`- ${rows.length - max} more in the JSON file`] : [])] : [];
  const stats = Object.entries(o.start?.stats ?? {}).map(([k, v]) => `${k} ${v}`).join(", ");
  const rule = AGENTS[s.agent];
  const repro = [
    `Open ${s.environment.place}${s.environment.placeId ? ` (place ${s.environment.placeId})` : ""} with code ${s.code.studio.slice(0, 12)} and start a solo playtest.`,
    ...(o.start ? [`Start state: ${[o.start.pos ? `position (${o.start.pos.map(Math.round).join(", ")})` : "", stats, o.start.tools.length ? `tools ${o.start.tools.slice(0, 8).join(", ")}` : ""].filter(Boolean).join("; ") || "empty"}.`] : []),
    ...o.steps.slice(-12).map((x) => `${oneLine(x.action)} (${oneLine(x.result)})`),
  ];
  return [
    `## ${o.status}: ${s.goal.title}`,
    `${o.summary}${o.cause && o.status !== "PASS" ? ` Cause: ${CAUSE[o.cause]}.` : ""}`,
    `(${o.status} means ${WHAT[o.status]}.)`,
    "",
    `- Session: ${s.id}${s.scenario ? `, scenario ${s.scenario}` : ""}, ${s.at.slice(0, 16).replace("T", " ")} UTC, ${o.seconds} s`,
    `- Agent: ${rule.name}, seed ${s.seed}. Rule: ${rule.rule}.`,
    `- Environment: Roblox Studio playtest on ${s.environment.platform}, "${s.environment.place}"${o.published === undefined ? "" : o.published ? ", published place" : ", unpublished place"}. ${o.joined ? "Joined a running playtest." : "PlayerMind started and stopped the playtest."}`,
    `- Project: ${s.project.name}${s.project.revision ? ` at ${s.project.revision.slice(0, 12)}` : ""}. Code in Studio: ${s.code.studio.slice(0, 12)}. ${s.code.different.length ? `Differs from the analysed code: ${s.code.different.slice(0, 4).join(", ")}.` : s.code.compared ? `Matches the analysed code (${s.code.compared} scripts).` : "There was no analysed code to compare it with."}`,
    ...(o.deaths ? [`- Deaths: ${o.deaths}`] : []),
    ...list("Checks", o.checks.map((c) => `- ${c.met ? "met" : "not met"}: ${oneLine(c.text)} (${oneLine(c.actual)})`), 12),
    ...list("Exploits", o.exploits.map((x) => `- ${oneLine(x.remote)} with value "${x.payload}": ${oneLine(x.stat)} ${x.before} → ${x.after}`), 20),
    ...list("Errors during the session", o.errors.map((e) => `- ${e.kind === "code" ? "game code" : e.kind === "environment" ? "test environment" : "unassigned"}, ${e.side}${e.at ? `, ${oneLine(e.at)}` : ""}${e.count > 1 ? ` ×${e.count}` : ""}: ${oneLine(e.message)}`), 12),
    ...list("Actions", o.steps.map((x) => `${x.n}. ${x.second} s: ${oneLine(x.action)}. Why: ${oneLine(x.reason)}. Result: ${oneLine(x.result)}`), 40),
    ...list("Reproduce", repro.map((x, i) => `${i + 1}. ${x}`), 14),
    ...list("Limits", [
      ...o.notes.map((n) => `- ${oneLine(n)}`),
      ...(o.unreachable.length ? [`- Not reached: ${o.unreachable.slice(0, 8).map(oneLine).join(", ")}. Studio's path finding doesn't jump gaps on time or ride moving parts, so check by hand before calling it a bug.`] : []),
      `- The agent follows fixed rules. It doesn't show how real players behave, and one session doesn't prove that the game always works.`,
      "- It sees leaderstats, player attributes, tools, positions, visible buttons and errors. Other state is unknown.",
    ], 14),
  ].join("\n");
}

export const line = (s: Session) => `${s.id} · ${s.outcome.status} · ${AGENTS[s.agent].name} · ${oneLine(s.goal.title)} · code ${s.code.studio.slice(0, 8)} · ${s.outcome.seconds} s`;

export type Change = "regression" | "fixed" | "still failing" | "still passing" | "unstable" | "not comparable";
export interface Compared { title: string; agent: AgentId; change: Change; before: Status[]; after: Status[]; sessions: string[] }
/** Compare the same tests on two code versions. Only PASS and FAIL say something about the game. */
export function compareSessions(sessions: Session[], before: string, after: string): Compared[] {
  const groups = new Map<string, { a: Session[]; b: Session[] }>();
  for (const s of sessions) {
    const side = s.code.studio === before ? "a" : s.code.studio === after ? "b" : null;
    if (!side) continue;
    const key = testKey(s.agent, s.goal);
    const g = groups.get(key) ?? { a: [], b: [] };
    g[side].push(s);
    groups.set(key, g);
  }
  return [...groups.values()].map(({ a, b }) => {
    const seen = (list: Session[]) => new Set(list.map((s) => s.outcome.status).filter((x) => x === "PASS" || x === "FAIL"));
    const x = seen(a), y = seen(b);
    const change: Change = !x.size || !y.size ? "not comparable" : x.size > 1 || y.size > 1 ? "unstable"
      : x.has("PASS") ? (y.has("PASS") ? "still passing" : "regression") : y.has("PASS") ? "fixed" : "still failing";
    const s = b.at(-1) ?? a.at(-1)!;
    return { title: s.goal.title, agent: s.agent, change, before: a.map((q) => q.outcome.status), after: b.map((q) => q.outcome.status), sessions: [...a, ...b].map((q) => q.id) };
  }).sort((p, q) => ORDER.indexOf(p.change) - ORDER.indexOf(q.change) || p.title.localeCompare(q.title));
}
const ORDER: Change[] = ["regression", "unstable", "still failing", "fixed", "still passing", "not comparable"];
