// playermind_studio: find the open place, analyse it from memory and record direct
// evidence for a live run. Everything here only reads from Studio.
import { Engine, EngineError } from "../engine.js";
import { opAnalyze } from "../ops.js";
import { PROBE_INVENTORY, PROBE_LEADERSTATS } from "../experiments/live.js";
import { CLIENT_PROBE } from "../senses/probe.js";
import { inspectClient } from "../senses/client.js";
import { locate } from "../senses/locate.js";
import { SCREEN_PROBE, UNREACHABLE } from "../senses/unreachable.js";
import { StudioError } from "./client.js";
import { deviceOf } from "./session.js";
import { choose, linkOf, session, withStudio } from "./project.js";
export const STUDIO_ACTIONS = ["detect", "analyze", "folder", "observe"];
export async function opStudio(root, o = {}) {
    const action = o.action ?? "detect";
    if (action === "detect")
        return detect(root, o);
    if (action === "observe")
        return observe(root, o);
    const e = new Engine(root);
    await e.requireInit();
    const s = session(root);
    if (action === "folder") {
        s.source = "folder";
        delete s.code;
        return { text: "This session reads scripts from the project folder again.", data: { source: "folder" } };
    }
    if (action !== "analyze")
        throw new EngineError(`Choose ${STUDIO_ACTIONS.join(", ")}.`);
    const before = s.source;
    s.source = "studio";
    // Read again, but keep the text so that unchanged scripts are not transferred twice.
    if (s.code)
        s.code.at = 0;
    delete s.failure;
    try {
        if (o.studio)
            await withStudio((studio) => choose(studio, root, null, o.studio), o.signal);
        else if (!s.studio) {
            // Use the folder, when it has scripts, to tell several open places apart.
            const index = await e.loadIndex();
            await withStudio((studio) => choose(studio, root, index), o.signal);
        }
        const r = await opAnalyze(root, { brief: true });
        const { choice, list } = s.code;
        const skipped = list.unreadable + list.oversized;
        return {
            text: `Read ${list.scripts.length} scripts from "${choice.studio.name}" into memory (${choice.reason}). No script text was saved. This session now analyses Studio. Use action folder to go back.${skipped ? ` ${skipped} script(s) could not be read.` : ""}\n\n${r.text}`,
            data: { ...r.data, source: "studio", place: choice.studio.name, scripts: list.scripts.length, codeRevision: list.revision, skipped },
        };
    }
    catch (err) {
        s.source = before;
        throw err;
    }
}
async function detect(root, o) {
    const e = new Engine(root);
    const ready = await e.ws.isInitialized();
    if (ready)
        await e.ws.assertSafe();
    const index = ready ? await e.loadIndex() : null;
    return withStudio(async (studio) => {
        const { choice, local, lists } = await choose(studio, root, index, o.studio);
        const { id, name, placeId } = choice.studio;
        const state = await studio.state(id);
        const list = lists.get(id) ?? await studio.list(id);
        const { link, match } = linkOf(choice, index, local, list);
        const lines = [
            `Active project: ${name}${placeId ? ` (place ${placeId})` : ""} · studio_id ${id}`,
            `Why: ${choice.reason}. ${choice.open} place(s) open. ${state.playing === null ? "Play state unknown" : state.playing ? `Playing (${state.datamodels.join(", ") || "datamodels not listed"})` : "Not playing"}.`,
            `Scripts in Studio: ${list.scripts.length}. Code ${list.revision.slice(0, 12)}.`,
        ];
        if (index?.studio)
            lines.push(link.different.length ? "The code changed since the last analysis from Studio. Use action analyze." : "The last analysis matches the code in Studio.");
        else if (match?.compared) {
            lines.push(`Folder vs Studio: ${match.same} of ${match.compared} shared scripts identical, ${match.different.length} different, ${match.onlyLocal} only in the folder, ${match.onlyStudio} only in Studio.`);
            for (const file of match.different.slice(0, 8))
                lines.push(`- differs: ${file}`);
            if (match.different.length)
                lines.push("Sync before a playtest. Otherwise Studio runs other code than PlayerMind reviewed.");
        }
        else
            lines.push(ready ? "No folder script could be matched to this place. Use action analyze to review it straight from Studio." : "Run playermind_init, then use action analyze to review this place without exporting scripts.");
        return { text: lines.join("\n"), data: { studioId: id, name, placeId: placeId ?? null, reason: choice.reason, open: choice.open, playing: state.playing, datamodels: state.datamodels, scripts: list.scripts.length, codeRevision: list.revision, match } };
    }, o.signal);
}
const plain = (v) => typeof v === "number" && Number.isFinite(v);
/** Keep only the shapes that the two Server probes return. */
export function parseStats(v) {
    if (!Array.isArray(v) || v.length > 100)
        return null;
    return v.map((p) => Object.fromEntries(Object.entries(p && typeof p === "object" && !Array.isArray(p) ? p : {}).filter((x) => plain(x[1])).slice(0, 20).map(([k, n]) => [k.slice(0, 60), n])));
}
async function observe(root, o) {
    if (!o.runId)
        throw new EngineError("Pass run_id of a live run from playermind_experiment.");
    const e = new Engine(root);
    await e.requireInit();
    const run = await e.loadRun(o.runId);
    if (run.level !== "C-live" || run.status !== "awaiting-observations")
        throw new EngineError(`run ${o.runId} is not awaiting observations`);
    const index = await e.loadIndex();
    const missed = [];
    const got = await withStudio(async (studio) => {
        const { choice, local, lists } = await choose(studio, root, index, o.studio);
        const { id } = choice.studio;
        const state = await studio.state(id);
        if (state.playing === false)
            throw new StudioError(`"${choice.studio.name}" is not playing. Start the playtest, then observe again.`);
        const attempt = async (what, work) => {
            try {
                return await work();
            }
            catch (err) {
                if (!(err instanceof StudioError))
                    throw err;
                missed.push(`${what}: ${err.message.slice(0, 160)}`);
                return null;
            }
        };
        const server = await attempt("server facts", () => studio.facts(id, "Server"));
        const client = await attempt("client facts", () => studio.facts(id, "Client"));
        const stats = server && await attempt("leaderstats", async () => parseStats(await studio.data(id, "Server", PROBE_LEADERSTATS)));
        const tools = server && await attempt("tools", async () => parseStats(await studio.data(id, "Server", PROBE_INVENTORY)));
        const screen = client && await attempt("screen", async () => studio.data(id, "Client", CLIENT_PROBE));
        const list = await attempt("code check", async () => lists.get(id) ?? await studio.list(id));
        return { choice, server, client, stats, tools, screen, link: list && linkOf(choice, index, local, list).link };
    }, o.signal);
    if (!got.server && !got.client)
        throw new StudioError(`Studio returned no session data. ${missed.join(" ")}`);
    if (got.link)
        await e.linkStudio(run.id, got.link);
    const lines = [];
    const add = async (source, summary, data) => {
        await e.recordObservation(run.id, { source, summary, data });
        lines.push(summary);
    };
    const f = { ...got.client, ...got.server, players: Math.max(got.server?.players ?? 0, got.client?.players ?? 0) };
    const device = got.client ? deviceOf(got.client) : undefined;
    await add("execute_luau session facts", `${f.players} player(s)${device ? `, ${device} client at ${f.width}×${f.height}` : ", client not reached"}${f.instances === undefined ? "" : `, ${f.instances} instances in Workspace`}.`, { ...f, ...(device ? { device } : {}) });
    if (got.stats?.some((p) => Object.keys(p).length))
        await add("execute_luau leaderstats probe", "Leaderstats: " + got.stats.slice(0, 8).map((p, i) => `player ${i + 1} ${Object.entries(p).map(([k, v]) => `${k}=${v}`).join(", ") || "none"}`).join("; "), { leaderstats: got.stats.slice(0, 20) });
    if (got.tools?.some((p) => Object.keys(p).length))
        await add("execute_luau tools probe", "Tools: " + got.tools.slice(0, 8).map((p, i) => `player ${i + 1} ${p.stored ?? "unknown"} stored, ${p.equipped ?? "unknown"} equipped`).join("; "), { tools: got.tools.slice(0, 20) });
    if (got.screen) {
        try {
            const x = inspectClient(got.screen);
            const counts = Object.entries(x.counts).map(([k, n]) => `${n} ${k}`).join(", ");
            // A control that is on screen but takes no press stops the player here.
            const stuck = x.findings.filter((q) => UNREACHABLE.includes(q.code) && q.name).slice(0, 12);
            const places = await locate(e, stuck.map((q) => q.name));
            const unreachable = stuck.map((q) => ({ name: q.name, code: q.code, detail: q.detail, ...(places.get(q.name) ? { file: places.get(q.name).file, line: places.get(q.name).line } : {}) }));
            await add(SCREEN_PROBE, `Screen: ${x.controls} visible or placed controls, ${counts || "no layout issue measured"}.${unreachable.length ? ` Can't be pressed: ${unreachable.slice(0, 4).map((u) => u.name).join(", ")}.` : ""} Sound: ${x.audio.playing} of ${x.audio.sources} source(s) playing.${x.partial ? " Partial sample." : ""}`, { controls: x.controls, counts: x.counts, ...(unreachable.length ? { unreachable } : {}), audio: x.audio, partial: x.partial });
        }
        catch {
            missed.push("screen: unreadable result");
        }
    }
    const after = await e.syncTiming(run.id);
    for (const t of after.observations.filter((x) => x.source.startsWith("rocore ")))
        lines.push(`RoCore: ${t.summary}`);
    if (got.link?.different.length)
        lines.push(`Studio runs other code than the analysis: ${got.link.different.slice(0, 5).join(", ")}. Sync and observe again before finishing.`);
    for (const m of missed)
        lines.push(`Not read. ${m}`);
    return { text: `Recorded from "${got.choice.studio.name}" on ${run.id}:\n${lines.map((l) => "- " + l).join("\n")}`, data: { runId: run.id, players: f.players, device: device ?? null, link: got.link ?? null, missed, observations: after.observations.length } };
}
