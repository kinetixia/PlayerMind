// The hand-off between playermind and rocore during a live run. playermind names the
// run in .playermind/playtest.json. rocore answers in .rocore/playtests/. Both files
// hold ids, conditions and numbers, never script text or player data. Everything read
// here comes from another program, so it is checked field by field.
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { isInside, readJson, writeJsonAtomic } from "../util/fsSafe.js";
import type { Workspace } from "../workspace.js";

export const DEVICES = ["desktop", "phone", "tablet", "gamepad"] as const;
export type Device = typeof DEVICES[number];

export interface Playtest { runId: string; journey: string; profile: string; device: Device; players: number; codeRevision?: string }

export async function savePlaytest(ws: Workspace, p: Playtest): Promise<void> {
  await ws.assertSafe();
  await writeJsonAtomic(ws.p("playtest.json"), { v: 1, ...p, startedAt: new Date().toISOString() });
}
export async function clearPlaytest(ws: Workspace, runId: string): Promise<void> {
  const file = ws.p("playtest.json");
  const now = await readJson<Playtest>(file, 100_000).catch(() => null);
  if (now?.runId === runId) await fs.unlink(file).catch(() => { /* already gone */ });
}

const NUMBERS = ["rate", "p50", "p95", "p99", "worst", "budget", "hitches", "overPct", "count", "seconds"] as const;
/** Spikes that came back at a steady interval, and the loop rocore matched to it by time. */
export interface Beat { periodMs: number; extraMs: number; hits: number; beats: number; file?: string; line?: number; every?: number }
export interface Timing {
  side: "client" | "server";
  capture: string;
  codeRevision?: string;
  measuredAt: string;
  conditions: { device: string; players: number };
  summary: Record<typeof NUMBERS[number], number> & { within: boolean };
  rhythm?: Beat;
}

/** A malformed beat is dropped. The timing itself still counts. */
export function parseBeat(value: unknown): Beat | undefined {
  const o = value as Record<string, unknown> | null | undefined;
  const num = (v: unknown, max: number): v is number => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max;
  if (!o || typeof o !== "object" || !num(o.periodMs, 600_000) || !num(o.extraMs, 600_000) || !num(o.beats, 10_000) || !num(o.hits, o.beats)) return undefined;
  const beat: Beat = { periodMs: o.periodMs, extraMs: o.extraMs, hits: o.hits, beats: o.beats };
  const inside = typeof o.file === "string" && o.file.length <= 400 && !/[\u0000-\u001f\\:]/.test(o.file) && !o.file.startsWith("/") && !o.file.split("/").includes("..");
  return inside && Number.isSafeInteger(o.line) && (o.line as number) > 0 && num(o.every, 600) ? { ...beat, file: o.file as string, line: o.line as number, every: o.every } : beat;
}

export function parseTiming(value: unknown, runId: string, side: string): Timing | null {
  const o = value as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || o.v !== 1 || o.runId !== runId || o.side !== side || (side !== "client" && side !== "server")) return null;
  const s = o.summary as Record<string, unknown> | undefined, c = o.conditions as Record<string, unknown> | undefined;
  if (typeof o.capture !== "string" || !/^[\w-]{1,80}\.json$/.test(o.capture) || typeof o.measuredAt !== "string" || !Number.isFinite(Date.parse(o.measuredAt))) return null;
  if (o.codeRevision !== undefined && (typeof o.codeRevision !== "string" || !/^[a-f0-9]{64}$/.test(o.codeRevision))) return null;
  if (!s || typeof s.within !== "boolean" || !NUMBERS.every((k) => typeof s[k] === "number" && Number.isFinite(s[k]) && (s[k] as number) >= 0 && (s[k] as number) <= 1e7)) return null;
  if (!c || typeof c.device !== "string" || !/^[\w.-]{1,48}$/.test(c.device) || !Number.isInteger(c.players) || (c.players as number) < 0 || (c.players as number) > 1000) return null;
  const rhythm = parseBeat(o.rhythm);
  return {
    ...(rhythm ? { rhythm } : {}),
    side, capture: o.capture, measuredAt: new Date(o.measuredAt).toISOString(), ...(o.codeRevision ? { codeRevision: o.codeRevision as string } : {}),
    conditions: { device: c.device, players: c.players as number },
    summary: { ...Object.fromEntries(NUMBERS.map((k) => [k, s[k] as number])), within: s.within } as Timing["summary"],
  };
}

/** Timing that rocore saved for this run. Missing, linked or malformed files count as no evidence. */
export async function readTiming(root: string, runId: string): Promise<Timing[]> {
  let dir = await fs.realpath(root);
  const base = dir;
  for (const part of [".rocore", "playtests"]) {
    dir = path.join(dir, part);
    const st = await fs.lstat(dir).catch(() => null);
    if (!st?.isDirectory() || st.isSymbolicLink() || !isInside(base, await fs.realpath(dir))) return [];
  }
  const out: Timing[] = [];
  for (const side of ["client", "server"]) {
    const t = parseTiming(await readJson(path.join(dir, `${runId}-${side}.json`), 100_000).catch(() => null), runId, side);
    if (t) out.push(t);
  }
  return out;
}
