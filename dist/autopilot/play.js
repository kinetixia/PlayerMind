// The rehearsal around edits. Before the first edit of a session the game is played once, after
// every edit again. Only what an edit brought in is told, as fixed words and numbers.
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { LABELS, rehearsal } from "../rehearse.js";
import { readJson, writeJsonAtomic } from "../util/fsSafe.js";
import { shortId } from "../util/hash.js";
const FILE = "watch.json";
const keys = (v) => Array.isArray(v) && v.length <= 2000 && v.every((k) => typeof k === "string" && k.length <= 80);
async function load(ws) {
    const w = await readJson(ws.p(FILE), 2_000_000).catch(() => null);
    return w && w.version === 1 && typeof w.session === "string" && keys(w.base) && keys(w.open) && typeof w.asked === "boolean" && Number.isSafeInteger(w.healed) ? w : null;
}
const save = (ws, w) => writeJsonAtomic(ws.p(FILE), w, false);
const idOf = (session) => shortId("session", session);
const worth = (p) => p.certainty !== "possible";
const fresh = (session, base) => ({ version: 1, session: idOf(session), base: base.slice(0, 2000), open: [], asked: false, healed: 0 });
const on = async (ws) => (await ws.config()).rehearsal !== "off";
export async function beforePlay(ws, session) {
    if (!await on(ws) || (await load(ws))?.session === idOf(session))
        return;
    const index = await readJson(ws.p("index.json")).catch(() => null);
    // Scripts that live only in Studio are not what this edit changes.
    if (index?.studio)
        return;
    const r = await rehearsal(ws, null, { seconds: 15, signal: AbortSignal.timeout(28_000) });
    if (r)
        await save(ws, fresh(session, r.problems.map((p) => p.key)));
}
/** A phase that was cut off can't show that its problems are gone. */
const whole = (r) => !r.raw.timeout && !r.raw.broken;
export async function afterPlay(ws, session, file) {
    if (!await on(ws))
        return;
    const index = await readJson(ws.p("index.json")).catch(() => null);
    if (index?.studio)
        return;
    const r = await rehearsal(ws, index, { seconds: 15, signal: AbortSignal.timeout(28_000) });
    if (!r)
        return;
    let w = await load(ws);
    if (w?.session !== idOf(session)) {
        // Nobody played before this edit. The last run is the next best thing to compare with,
        // and without one, trouble in other files is taken as older than the edit.
        const known = r.before ?? r.problems.filter((p) => !p.trace.some((t) => t.file === file));
        w = fresh(session, known.map((k) => k.key));
    }
    const base = new Set(w.base), before = new Set(w.open);
    // RoCore counts leaks around the same edit and says it better.
    const partner = await fs.stat(path.join(ws.root, ".rocore", "guard", "work.json")).then((st) => Date.now() - st.mtimeMs < 86_400_000, () => false);
    const mine = r.problems.filter((p) => worth(p) && !base.has(p.key) && !(partner && p.kind === "leak"));
    const news = mine.filter((p) => !before.has(p.key)), now = new Set(r.problems.map((p) => p.key));
    const fixed = whole(r) ? w.open.filter((k) => !now.has(k)).length : 0;
    // A script that stops early hides older problems behind it, so those only count without new ones.
    const healed = whole(r) && !mine.length ? w.base.filter((k) => !now.has(k)).length : w.healed, gone = fixed + Math.max(0, healed - w.healed);
    const open = [...mine.map((p) => p.key), ...(whole(r) ? [] : w.open.filter((k) => !now.has(k)))];
    await save(ws, { ...w, open, healed, asked: w.asked && !news.length });
    if (news.length) {
        const lines = news.slice(0, 5).map((p) => {
            const at = p.trace.find((t) => t.file === file);
            return `${p.certainty === "sure" ? "certain" : "likely"} ${p.severity} ${LABELS[p.kind]}${at ? `, line ${at.line} of the edited file` : ", in another file"}`;
        });
        return `The game was played after this edit, without Studio. New since the start of this session: ${lines.join("; ")}${news.length > 5 ? `; ${news.length - 5} more` : ""}. playermind_rehearse shows what happened and how to fix it.`;
    }
    if (gone)
        return `The game was played after this edit, without Studio. ${gone} earlier problem${gone === 1 ? " is" : "s are"} gone${open.length ? `, ${open.length} from these edits still there` : ""}.`;
    return undefined;
}
/** What these edits broke, once. An error that wasn't there before the edits came with them, also next to stand-ins. */
export async function openProblems(ws, session) {
    if (!await on(ws))
        return;
    const w = await load(ws);
    if (!w || w.session !== idOf(session) || w.asked || !w.open.length)
        return;
    const index = await readJson(ws.p("index.json")).catch(() => null);
    const r = await rehearsal(ws, index, { saved: true });
    const serious = r?.problems.filter((p) => w.open.includes(p.key) && (p.certainty === "sure" || p.kind === "error" && p.certainty === "likely") && (p.severity === "critical" || p.severity === "high")) ?? [];
    if (!serious.length)
        return;
    await save(ws, { ...w, asked: true });
    return `These edits brought in ${serious.length} serious problem${serious.length === 1 ? "" : "s"} that appeared when the game's code ran (${[...new Set(serious.map((p) => LABELS[p.kind]))].join(", ")}). Call playermind_rehearse, read the code it points to and fix what belongs to this task. If a point is intended or wrong, tell the creator why.`;
}
