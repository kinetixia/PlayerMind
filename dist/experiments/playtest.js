// The hand-off between PlayerMind and RoCore during a live run. PlayerMind names the
// run in .playermind/playtest.json. RoCore answers in .rocore/playtests/. Both files
// hold ids, conditions and numbers, never script text or player data. Everything read
// here comes from another program, so it is checked field by field.
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { isInside, readJson, writeJsonAtomic } from "../util/fsSafe.js";
export const DEVICES = ["desktop", "phone", "tablet", "gamepad"];
export async function savePlaytest(ws, p) {
    await ws.assertSafe();
    await writeJsonAtomic(ws.p("playtest.json"), { v: 1, ...p, startedAt: new Date().toISOString() });
}
export async function clearPlaytest(ws, runId) {
    const file = ws.p("playtest.json");
    const now = await readJson(file, 100_000).catch(() => null);
    if (now?.runId === runId)
        await fs.unlink(file).catch(() => { });
}
const NUMBERS = ["rate", "p50", "p95", "p99", "worst", "budget", "hitches", "overPct", "count", "seconds"];
export function parseTiming(value, runId, side) {
    const o = value;
    if (!o || typeof o !== "object" || o.v !== 1 || o.runId !== runId || o.side !== side || (side !== "client" && side !== "server"))
        return null;
    const s = o.summary, c = o.conditions;
    if (typeof o.capture !== "string" || !/^[\w-]{1,80}\.json$/.test(o.capture) || typeof o.measuredAt !== "string" || !Number.isFinite(Date.parse(o.measuredAt)))
        return null;
    if (o.codeRevision !== undefined && (typeof o.codeRevision !== "string" || !/^[a-f0-9]{64}$/.test(o.codeRevision)))
        return null;
    if (!s || typeof s.within !== "boolean" || !NUMBERS.every((k) => typeof s[k] === "number" && Number.isFinite(s[k]) && s[k] >= 0 && s[k] <= 1e7))
        return null;
    if (!c || typeof c.device !== "string" || !/^[\w.-]{1,48}$/.test(c.device) || !Number.isInteger(c.players) || c.players < 0 || c.players > 1000)
        return null;
    return {
        side, capture: o.capture, measuredAt: new Date(o.measuredAt).toISOString(), ...(o.codeRevision ? { codeRevision: o.codeRevision } : {}),
        conditions: { device: c.device, players: c.players },
        summary: { ...Object.fromEntries(NUMBERS.map((k) => [k, s[k]])), within: s.within },
    };
}
/** Timing that RoCore saved for this run. Missing, linked or malformed files count as no evidence. */
export async function readTiming(root, runId) {
    let dir = await fs.realpath(root);
    const base = dir;
    for (const part of [".rocore", "playtests"]) {
        dir = path.join(dir, part);
        const st = await fs.lstat(dir).catch(() => null);
        if (!st?.isDirectory() || st.isSymbolicLink() || !isInside(base, await fs.realpath(dir)))
            return [];
    }
    const out = [];
    for (const side of ["client", "server"]) {
        const t = parseTiming(await readJson(path.join(dir, `${runId}-${side}.json`), 100_000).catch(() => null), runId, side);
        if (t)
            out.push(t);
    }
    return out;
}
