import { StudioError } from "../studio/client.js";
import { AGENTS, decide, learn, lost, memory, near } from "./agents.js";
import { added, sortErrors } from "./errors.js";
import { at, check, describe, distance, isNumber, namesOf, progress, watched } from "./goal.js";
import { PAYLOADS } from "./luau.js";
class End extends Error {
    status;
    blame;
    constructor(status, message, blame) {
        super(message);
        this.status = status;
        this.blame = blame;
    }
}
/** Studio ran the tool and the tool refused, as opposed to a lost connection. */
const refused = (e) => e instanceof StudioError && e.message.startsWith("Studio could not run");
const short = (e) => e.message.replace(/^Studio could not run \w+\. /, "").replace(/\s+/g, " ").slice(0, 160);
const show = (v) => v === undefined ? "missing" : String(v);
function changes(a, b) {
    const out = [];
    for (const [prefix, x, y] of [["", a.stats, b.stats], ["attribute ", a.attrs, b.attrs]])
        for (const k of new Set([...Object.keys(x), ...Object.keys(y)]))
            if (x[k] !== y[k])
                out.push(`${prefix}${k} ${show(x[k])} → ${show(y[k])}`);
    const count = (list, t) => list.filter((x) => x === t).length;
    for (const t of new Set([...a.tools, ...b.tools]))
        if (count(a.tools, t) !== count(b.tools, t))
            out.push(`${count(b.tools, t) > count(a.tools, t) ? "got" : "lost"} the tool ${t}`);
    const had = new Set(a.things.filter((t) => t.kind === "button").map((t) => t.key));
    const opened = b.things.filter((t) => t.kind === "button" && !had.has(t.key));
    if (opened.length)
        out.push(`${opened.length} new button(s) on screen`);
    return out;
}
const label = (t) => `${t.key}${t.text ? ` "${t.text}"` : ""}`;
export async function runTest(game, spec, index) {
    const { goal, agent } = spec, rule = AGENTS[agent], targets = watched(goal);
    const began = Date.now();
    const out = { status: "NOT_VERIFIED", summary: "", seconds: 0, checks: [], steps: [], errors: [], exploits: [], untried: [], unreachable: [], deaths: 0, joined: false, notes: [] };
    const history = [];
    const mem = memory();
    const lines = { server: [], client: [] };
    let baseline = { server: [], client: [] };
    let refusals = 0;
    /** input was sent, so the test ran at least in part */
    let acted = false;
    const timeUp = () => Date.now() - began > spec.maxMinutes * 60_000;
    const now = () => history.at(-1);
    /** One reading, tried again when Studio was busy. A dead character gets time to respawn. */
    async function read() {
        let r = null;
        for (let i = 0; !r; i++) {
            try {
                r = await game.read(targets);
            }
            catch (e) {
                if (!(e instanceof StudioError))
                    throw e;
                if (i >= (history.length ? 2 : 9))
                    throw new End(acted ? "NOT_VERIFIED" : "BLOCKED", `The running game could not be read. ${short(e)}`, "environment");
                await game.pause(1000);
            }
        }
        if (r.players > 1)
            throw new End("BLOCKED", `${r.players} players are in the playtest. An agent controls one client and can't tell which one, so use a solo playtest.`, "test-setup");
        return r;
    }
    async function alive(first = false) {
        let r = await read();
        if (r.alive)
            return r;
        if (!first) {
            out.deaths++;
            if (out.deaths > 3)
                throw new End("FAIL", `The character died ${out.deaths} times, last near ${at(now().pos)}.`, "game");
        }
        for (let i = 0; i < 24 && !r.alive; i++) {
            await game.pause(500);
            r = await read();
        }
        if (r.alive)
            return r;
        if (first)
            throw new End("BLOCKED", r.players ? "The player has no living character 12 s after the start." : "No player joined. Use Play, because Run has no player.", r.players ? "unclear" : "test-setup");
        throw new End("FAIL", `The character did not respawn within 12 s after dying near ${at(now().pos)}.`, "game");
    }
    async function collect() {
        const e = await game.errors();
        for (const side of ["server", "client"]) {
            if (e[side])
                lines[side].push(...added(baseline[side], e[side]));
            else if (!out.notes.some((n) => n.startsWith(`The ${side} output`)))
                out.notes.push(`The ${side} output could not be read, so errors there are unknown.`);
        }
        baseline = { server: e.server ?? [], client: e.client ?? [] };
    }
    const note = (action, reason, result) => out.steps.push({ n: out.steps.length + 1, second: Math.round((Date.now() - began) / 1000), action, reason, result });
    /** Walk to a thing. Solid objects are approached from the character's side. */
    async function walk(t) {
        const from = now(), to = t.pos;
        const tries = mem.misses.get(t.key) ?? 0;
        const flat = from.pos ? Math.hypot(from.pos[0] - to[0], from.pos[2] - to[2]) : 0;
        const beside = (gap) => flat > gap ? [to[0] + (from.pos[0] - to[0]) / flat * gap, to[1], to[2] + (from.pos[2] - to[2]) / flat * gap] : to;
        const solid = t.kind === "prompt" || t.kind === "click";
        const goalPoint = solid !== tries % 2 > 0 ? beside(solid ? Math.min(4, (t.range ?? 10) / 2) : 4) : to;
        let why = "";
        try {
            // Standing on a pad already? Step off first, or it won't notice.
            if (t.kind === "touch" && near(from, t))
                await game.walk([to[0] + 8, to[1], to[2]], rule.speed);
            await game.walk(goalPoint, rule.speed);
        }
        catch (e) {
            if (!refused(e))
                throw e;
            why = short(e);
        }
        // The reply can come before the character arrives.
        let r = await alive();
        for (let i = 0, still = 0, last = r.pos; i < 40 && still < 2 && !near(r, t) && !why; i++) {
            await game.pause(400);
            r = await alive();
            still = (distance(last, r.pos) ?? 0) < 0.5 ? still + 1 : 0;
            last = r.pos;
        }
        const here = goal.targets.includes(t.key) ? r.targets[t.key] : r.things.find((x) => x.key === t.key);
        // A coin that is gone after the walk was collected.
        return { r, arrived: near(r, here ?? t) || !here && t.kind === "touch", why };
    }
    async function perform(a) {
        const before = now();
        if (a.do === "wait") {
            await game.pause(a.seconds * 1000);
            history.push(await alive());
            return { finished: true, result: changes(before, now()).join(", ") || "nothing changed" };
        }
        const t = a.thing;
        if (a.do === "walk") {
            const { r, arrived, why } = await walk(t);
            const deaths = out.deaths;
            const done = arrived && (t.kind === "touch" || t.kind === "place");
            if (done && t.kind === "touch")
                await game.pause(500);
            history.push(done && t.kind === "touch" ? await alive() : r);
            if (!arrived)
                mem.misses.set(t.key, (mem.misses.get(t.key) ?? 0) + 1);
            else
                mem.misses.delete(t.key);
            const d = distance(now().pos, t.pos);
            const diff = changes(before, now());
            return { finished: done, result: [arrived ? "arrived" : `stopped ${d === null ? "" : `${d.toFixed(0)} studs `}away${why ? `: ${why}` : ""}`, ...(out.deaths > deaths ? ["died"] : []), ...diff].join(", ") };
        }
        try {
            if (t.kind === "prompt")
                await game.press(t.key_code ?? "E", t.hold ?? 0);
            else
                await game.click(t);
            refusals = 0;
        }
        catch (e) {
            if (!(e instanceof StudioError))
                throw e;
            if (!refused(e) && !/can't be addressed/.test(e.message))
                throw new End("BLOCKED", `Studio did not accept input. ${short(e)}`, "environment");
            if (++refusals >= 3)
                throw new End("BLOCKED", `Studio refused input 3 times in a row. ${short(e)}`, "environment");
            mem.misses.set(t.key, (mem.misses.get(t.key) ?? 0) + 1);
            history.push(await alive());
            return { finished: false, result: `Studio refused: ${short(e)}` };
        }
        await game.pause(Math.max(600, rule.pause));
        let r = await alive();
        if (!changes(before, r).length) {
            await game.pause(900);
            r = await alive();
        }
        history.push(r);
        return { finished: true, result: changes(before, r).join(", ") || "nothing visible changed" };
    }
    async function stuck() {
        for (const [dx, dz] of [[12, 0], [-12, 0], [0, 12], [0, -12]]) {
            const from = await alive();
            if (!from.pos)
                return false;
            try {
                await game.walk([from.pos[0] + dx, from.pos[1], from.pos[2] + dz], 1);
            }
            catch (e) {
                if (!refused(e))
                    throw e;
            }
            await game.pause(500);
            if ((distance(from.pos, (await alive()).pos) ?? 0) > 3)
                return false;
        }
        return true;
    }
    /** The Exploit Tester. A remote may give its normal reward; it must not obey the value. */
    async function attack() {
        const present = await game.remotes();
        const byPath = new Map(present.map((n) => [n.join("."), n]));
        const missing = goal.remotes.filter((r) => !byPath.has(r));
        const all = goal.remotes.length ? goal.remotes.filter((r) => byPath.has(r)) : [...byPath.keys()].filter((r) => spec.handled.includes(byPath.get(r).at(-1)));
        if (missing.length)
            out.notes.push(`Not in ReplicatedStorage: ${missing.join(", ")}.`);
        if (!all.length)
            throw new End("BLOCKED", goal.remotes.length ? "None of the named remotes exist in the running game." : "No remote in ReplicatedStorage matches a handler playermind found in the code. Name them in goal.remotes.", "test-setup");
        const remotes = all.slice(0, 8);
        out.untried.push(...all.slice(8));
        let sent = 0;
        for (const remote of remotes) {
            let normal = 0;
            for (const payload of Object.keys(PAYLOADS)) {
                if (timeUp()) {
                    out.untried.push(...remotes.slice(remotes.indexOf(remote)));
                    break;
                }
                const before = await alive();
                history.push(before);
                acted = true;
                const call = await game.fire(byPath.get(remote), payload);
                if (!call.sent) {
                    note(`call ${remote} with ${PAYLOADS[payload][1]}`, "malformed value", `not sent: ${call.why ?? "unknown"}`);
                    out.untried.push(remote);
                    break;
                }
                sent++;
                await game.pause(1000);
                const after = await alive();
                history.push(after);
                const found = [];
                for (const [stat, b] of Object.entries(after.stats)) {
                    const a = before.stats[stat];
                    if (a === b)
                        continue;
                    const rise = isNumber(a) && isNumber(b) ? b - a : 0;
                    if (payload === "nothing")
                        normal = Math.max(normal, rise);
                    // The normal reward and passive income stay far below the values that were sent.
                    else if (/^(nan|-?inf)$/.test(String(b)) || isNumber(a) && a >= 0 && isNumber(b) && b < 0 || rise > 10 * normal + 1000)
                        found.push({ remote, payload, stat, before: show(a), after: show(b) });
                }
                note(`call ${remote} with ${PAYLOADS[payload][1]}`, "malformed value", (found.length ? "EXPLOIT: " : "") + (changes(before, after).join(", ") || "no change"));
                if (!found.length)
                    continue;
                out.exploits.push(...found);
                // The state is spoiled now. Later calls need a fresh playtest.
                await collect();
                if (remote !== remotes.at(-1)) {
                    if (!game.started) {
                        out.untried.push(...remotes.slice(remotes.indexOf(remote) + 1));
                        throw new End("FAIL", "", "game");
                    }
                    await game.restart();
                    baseline = { server: [], client: [] };
                    await alive(true);
                }
                break;
            }
            if (timeUp())
                break;
        }
        if (out.exploits.length)
            throw new End("FAIL", "", "game");
        if (!sent)
            throw new End("BLOCKED", "No remote could be called.", "test-setup");
        if (out.untried.length)
            throw new End("NOT_VERIFIED", `No tested remote obeyed a malformed value, but ${out.untried.length} remote(s) were not fully tested.`, "unclear");
        throw new End("PASS", `${remotes.length} remote(s) obeyed none of the malformed values. Other arguments and game state outside leaderstats were not checked.`);
    }
    try {
        await game.play();
        out.joined = !game.started;
        if (out.joined) {
            out.notes.push("The playtest was already running, so the starting state came from earlier play.");
            const e = await game.errors();
            baseline = { server: e.server ?? [], client: e.client ?? [] };
        }
        const first = await alive(true);
        history.push(first);
        out.start = { pos: first.pos, stats: first.stats, tools: first.tools };
        out.published = first.published;
        if (first.published && agent === "exploit-tester" && !spec.allowPublished)
            throw new End("BLOCKED", "This place is published, so malformed values could reach its real DataStores. Use an unpublished copy of the place.", "test-setup");
        if (first.published)
            out.notes.push("The place is published. With Studio access to API services on, this test may have saved data to its real DataStores.");
        if (goal.preset === "remotes")
            await attack();
        // A menu can hide a named button until it is opened, so only world instances must exist now.
        const absent = goal.targets.filter((p) => !first.targets[p] && namesOf(p)[0] !== "PlayerGui");
        if (absent.length && absent.length === goal.targets.length)
            throw new End("BLOCKED", `The game has no ${absent.join(", ")}. Check the paths in the goal.`, "test-setup");
        if (absent.length)
            out.notes.push(`Not in the running game at the start: ${absent.join(", ")}.`);
        const met = () => goal.conditions.length > 0 && check(goal, history).every((c) => c.met);
        if (goal.onJoin) {
            for (let i = 0; i < 8 && !met(); i++) {
                await game.pause(1000);
                history.push(await alive());
            }
            throw met() ? new End("PASS", "The conditions held after joining.") : new End("FAIL", "The conditions did not hold within 8 s after joining.", "game");
        }
        if (met())
            throw new End("NOT_VERIFIED", "The goal was already true before the agent did anything.", "test-setup");
        // Income without input must not be credited to the first thing the agent touches.
        await game.pause(2000);
        history.push(await alive());
        if (met())
            throw new End("NOT_VERIFIED", "The goal was reached by income without any input, so the agent proved nothing.", "test-setup");
        const passive = Math.max(0, progress(goal, history) - progress(goal, history.slice(0, 1))) / Math.max(1, now().t - first.t);
        if (passive > 1e-6)
            out.notes.push("The goal's value also rises without input, so part of the progress is not the agent's.");
        while (!met()) {
            if (timeUp())
                throw new End("FAIL", `The goal was not reached in ${spec.maxMinutes} min.`, "unclear");
            if (out.steps.length >= spec.maxActions)
                throw new End("FAIL", `The goal was not reached in ${spec.maxActions} actions.`, "unclear");
            const d = decide(agent, goal, history, mem, spec.seed);
            if (!d.action) {
                out.unreachable = [...new Set([...now().things.map((t) => t.key), ...goal.targets])].filter((k) => lost(mem, k));
                if (d.end === "nothing-to-do")
                    throw new End("BLOCKED", "Found no prompt, click detector, touch pad or visible button to use. Name targets in the goal.", "test-setup");
                if (out.unreachable.length && await stuck())
                    throw new End("FAIL", `The character can't move from ${at(now().pos)}. This looks like a softlock.`, "game");
                if (d.end === "done" && !out.unreachable.length) {
                    const left = goal.preset === "visit" ? goal.targets.filter((p) => !mem.used.has(p)) : [];
                    if (left.length)
                        throw new End("FAIL", `Not reached: ${left.join(", ")}.`, "unclear");
                    if (!mem.used.size)
                        throw new End("BLOCKED", "Found no prompt, click detector or touch pad in Workspace.", "test-setup");
                    if (now().more)
                        throw new End("NOT_VERIFIED", `Used ${mem.used.size} interaction(s), but the place has more than one reading can list.`, "unclear");
                    throw new End("PASS", goal.preset === "visit" ? `Reached ${mem.used.size} place(s).` : `Used ${mem.used.size} interaction(s).`);
                }
                throw new End("FAIL", `${rule.name} stopped: ${d.reason}.${out.unreachable.length ? ` Not reached: ${out.unreachable.slice(0, 6).join(", ")}.` : ""}`, "unclear");
            }
            const t0 = now().t;
            acted = true;
            const { finished, result } = await perform(d.action);
            learn(mem, goal, history, d.action, finished, now().t - t0, passive);
            note(d.action.do === "wait" ? `wait ${d.action.seconds} s` : `${d.action.do === "walk" ? "walk to" : d.action.thing.kind === "prompt" ? `${d.action.thing.hold ? `hold ${d.action.thing.key_code ?? "E"} for ${d.action.thing.hold} s` : `press ${d.action.thing.key_code ?? "E"}`} at` : "click"} ${label(d.action.thing)}`, d.reason, result);
        }
        throw new End("PASS", `Reached the goal in ${out.steps.length} action(s).`);
    }
    catch (e) {
        if (e instanceof End) {
            out.status = e.status;
            out.summary = e.message;
            if (e.blame)
                out.cause = e.blame;
        }
        else if (e instanceof StudioError) {
            out.status = acted ? "NOT_VERIFIED" : "BLOCKED";
            out.cause = "environment";
            out.summary = `The session ended early. ${short(e)}`;
        }
        else if (e?.name === "AbortError") {
            out.status = "NOT_VERIFIED";
            out.cause = "unclear";
            out.summary = "The session was cancelled.";
        }
        else
            throw e;
    }
    finally {
        try {
            await collect();
        }
        catch {
            out.notes.push("The output could not be read at the end, so errors may be missing.");
        }
        if (!await game.stop())
            out.notes.push("The playtest could not be stopped. Stop it in Studio.");
    }
    out.seconds = Math.round((Date.now() - began) / 1000);
    if (history.length)
        out.checks = check(goal, history).map((c) => ({ text: describe(c.condition), met: c.met, actual: c.actual }));
    out.errors = sortErrors(lines, index);
    if (out.exploits.length)
        out.summary = `${out.exploits.length} malformed call(s) changed the player's stats: ${[...new Set(out.exploits.map((x) => x.remote))].join(", ")}.${out.untried.length ? ` Not tested: ${out.untried.join(", ")}.` : ""}`;
    const own = out.errors.filter((e) => e.kind === "code");
    // A handler that throws on nonsense has rejected it, so errors don't fail the exploit test.
    if (out.status === "PASS" && own.length && goal.preset !== "remotes") {
        out.status = "FAIL";
        out.cause = "game";
        out.summary += ` The game's scripts raised ${own.length} error(s) meanwhile.`;
    }
    return out;
}
