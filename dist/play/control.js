// Hands and eyes of a gameplay agent in one Studio playtest. This is the only part of
// PlayerMind that sends input to Studio. It can start and stop a playtest, walk, press a
// key and click. It has no way to edit scripts or instances, save, publish or insert.
import { setTimeout as wait } from "node:timers/promises";
import { StudioClient, StudioError, launcher, ENABLE_HELP } from "../studio/client.js";
import { parseInstances, parseState, resultIn } from "../studio/session.js";
import { ENGINE_VERSION } from "../version.js";
import { redact } from "../util/redact.js";
import { clientProbe, errorProbe, remoteCall, REMOTE_LIST, serverProbe } from "./luau.js";
import { CLIENT_PROBE } from "../senses/probe.js";
import { isNumber, namesOf } from "./goal.js";
const NEEDED = ["list_roblox_studios", "get_studio_state", "execute_luau", "start_stop_play", "character_navigation", "user_keyboard_input", "user_mouse_input"];
const clean = (v, max = 80) => typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0, max) : "";
const plain = (s) => s.toLowerCase().replace(/[^a-z]/g, "");
/** Arguments with the names this Studio version uses, or an error that says what doesn't fit. */
export function fit(tool, schema, values) {
    const out = {};
    for (const [name, value] of Object.entries(values)) {
        const key = Object.keys(schema.properties).find((k) => plain(k) === plain(name));
        if (!key)
            throw new StudioError(`${tool} in this Studio version has no ${name}. It has ${Object.keys(schema.properties).slice(0, 12).join(", ") || "no arguments"}. Update PlayerMind or Studio.`);
        const options = schema.properties[key].enum;
        const option = Array.isArray(options) && typeof value === "string" ? options.find((o) => typeof o === "string" && plain(o) === plain(value)) : value;
        if (option === undefined)
            throw new StudioError(`${tool} in this Studio version doesn't accept ${name} ${String(value).slice(0, 40)}.`);
        out[key] = option;
    }
    const missing = schema.required.filter((k) => !Object.hasOwn(out, k));
    if (missing.length)
        throw new StudioError(`${tool} in this Studio version also needs ${missing.slice(0, 4).join(", ")}. Update PlayerMind.`);
    return out;
}
const values = (v) => Object.fromEntries(Object.entries(v && typeof v === "object" && !Array.isArray(v) ? v : {})
    .filter((x) => isNumber(x[1]) || typeof x[1] === "boolean" || typeof x[1] === "string").slice(0, 60).map(([k, x]) => [clean(k), typeof x === "string" ? clean(x, 64) : x]));
const point = (v) => Array.isArray(v) && v.length === 3 && v.every(isNumber) ? v : undefined;
function thing(v) {
    const o = v;
    if (!o || typeof o !== "object" || !Array.isArray(o.n) || !o.n.length || o.n.length > 64 || !o.n.every((n) => typeof n === "string") || !["prompt", "click", "touch", "button", "place"].includes(o.k))
        return null;
    const names = o.n, pos = point(o.p);
    return { key: names.map((n) => clean(n)).join("."), names, kind: o.k, off: o.off === true, ...(pos ? { pos } : {}), ...(isNumber(o.r) ? { range: o.r } : {}),
        ...(typeof o.key === "string" && /^\w{1,30}$/.test(o.key) ? { key_code: o.key } : {}), ...(isNumber(o.hold) ? { hold: Math.max(0, Math.min(30, o.hold)) } : {}), ...(clean(o.text) ? { text: clean(o.text) } : {}) };
}
let pace = 1;
/** Tests shorten the pauses in process. There is no setting that does this. */
export function setPace(factor = 1) { pace = factor; }
const CAPTURE = "screen_capture";
export class Control {
    client;
    id;
    signal;
    /** true when this session pressed Play, so it also has to press Stop */
    started = false;
    /** the test player's name, used to address its buttons and to keep it out of reports */
    me = "";
    repeated = new Set();
    static pace() { return pace; }
    constructor(client, id, signal) {
        this.client = client;
        this.id = id;
        this.signal = signal;
    }
    static async open(id, signal) {
        const l = launcher();
        if (!l)
            throw new StudioError(ENABLE_HELP);
        const client = await StudioClient.open(l, "playermind", ENGINE_VERSION, signal);
        try {
            const lacks = NEEDED.filter((t) => !client.tools.has(t));
            if (lacks.length)
                throw new StudioError(`This Studio version has no ${lacks.join(", ")}. Update Roblox Studio.`);
            // Windows register with a new connection shortly after it opens.
            for (const pause of [0, 500, 1000, 2000, 4000]) {
                if (pause)
                    await wait(pause * pace, undefined, { signal });
                if (parseInstances(await client.call("list_roblox_studios", {}, { signal })).some((s) => s.id === id))
                    return new Control(client, id, signal);
            }
            throw new StudioError("The chosen Studio window is no longer connected.");
        }
        catch (e) {
            await client.close();
            throw e;
        }
    }
    close() { return this.client.close(); }
    call(tool, values, timeout = 30_000, signal = this.signal) {
        return this.client.call(tool, fit(tool, this.client.tools.get(tool), { studio_id: this.id, ...values }), { timeout, ...(signal ? { signal } : {}) });
    }
    async data(side, code, timeout = 20_000) {
        const v = resultIn(await this.call("execute_luau", { code, datamodel_type: side }, timeout));
        if (!v || typeof v !== "object")
            throw new StudioError("Studio returned an unreadable or shortened result.");
        return v;
    }
    pause(ms) { return wait(ms * pace, undefined, { signal: this.signal }); }
    /** Join a running playtest or start one. false: none runs and `start` forbids starting one. */
    async play(start = true) {
        const ready = async () => { const s = parseState(await this.call("get_studio_state", {})); return s.playing === true && (!s.datamodels.length || s.datamodels.includes("Client") && s.datamodels.includes("Server")); };
        if (!this.started && await ready())
            return true;
        if (!start)
            return false;
        // Set first: a lost reply can still mean that the playtest started.
        this.started = true;
        await this.call("start_stop_play", { is_start: true }, 60_000);
        for (let i = 0; i < 60; i++) {
            if (await ready())
                return true;
            await this.pause(500);
        }
        throw new StudioError("The playtest did not start in 30 s.");
    }
    /** Also runs after a cancel, so it doesn't use the caller's signal. */
    async stop() {
        if (!this.started)
            return true;
        const ask = (tool, values) => this.client.call(tool, fit(tool, this.client.tools.get(tool), { studio_id: this.id, ...values }), { timeout: 30_000 });
        try {
            await ask("start_stop_play", { is_start: false });
            for (let i = 0; i < 20; i++) {
                if (parseState(await ask("get_studio_state", {})).playing === false) {
                    this.started = false;
                    return true;
                }
                await wait(500 * pace);
            }
        }
        catch { /* reported by the caller */ }
        return false;
    }
    async restart() {
        if (!await this.stop())
            throw new StudioError("The playtest did not stop.");
        this.started = true;
        await this.play();
    }
    async read(targets) {
        const inGui = (p) => namesOf(p)[0] === "PlayerGui";
        const world = targets.filter((p) => !inGui(p)), gui = targets.filter(inGui);
        const s = await this.data("Server", serverProbe(world.map(namesOf)));
        if (!isNumber(s.players) || !isNumber(s.t) || typeof s.published !== "boolean" || !Array.isArray(s.things) || !Array.isArray(s.targets) && world.length)
            throw new StudioError("Studio returned an unusable reading.");
        const c = s.alive === true ? await this.data("Client", clientProbe(gui.map(namesOf))) : { buttons: [], targets: [] };
        if (typeof c.me === "string")
            this.me = c.me;
        const all = [...s.things.slice(0, 80), ...(Array.isArray(c.buttons) ? c.buttons.slice(0, 60) : [])].map(thing).filter((t) => t !== null);
        const count = new Map();
        for (const t of all)
            count.set(t.key, (count.get(t.key) ?? 0) + 1);
        // Coins in a row often share one name. Once seen twice, a path keeps its position suffix.
        for (const [k, n] of count)
            if (n > 1)
                this.repeated.add(k);
        const things = [];
        for (const { off, ...t } of all)
            if (!off)
                things.push(this.repeated.has(t.key) && t.pos ? { ...t, key: `${t.key} @ ${t.pos.map(Math.round).join(",")}` } : t);
        const found = {};
        for (const [list, reply] of [[world, s.targets], [gui, c.targets]])
            list.forEach((p, i) => {
                const t = thing(reply?.[i]);
                if (t) {
                    const { off: _off, ...rest } = t;
                    found[p] = { ...rest, key: p };
                }
                else
                    found[p] = null;
            });
        const pos = point(s.pos);
        return { t: s.t, players: s.players, published: s.published, alive: s.alive === true, pos: pos ?? null, stats: values(s.stats), attrs: values(s.attrs),
            tools: Array.isArray(s.tools) ? s.tools.map((x) => clean(x)).filter(Boolean).slice(0, 50) : [], things, targets: found, more: s.more === true || c.more === true };
    }
    /** The picture on the screen and the interface behind it, taken right after each other. */
    async see() {
        let bytes, problem = "";
        try {
            const tool = this.client.tools.get(CAPTURE);
            if (!tool)
                throw new StudioError("This Studio version can't take screenshots for plugins.");
            bytes = await this.client.image(CAPTURE, fit(CAPTURE, tool, { studio_id: this.id }), { timeout: 45_000, ...(this.signal ? { signal: this.signal } : {}) });
        }
        catch (e) {
            this.signal?.throwIfAborted();
            problem = e.message.slice(0, 200);
        }
        return { ...(bytes ? { bytes } : {}), problem, snapshot: await this.data("Client", CLIENT_PROBE) };
    }
    async walk(to, speed) {
        await this.call("character_navigation", { datamodel_type: "Client", x: to[0], y: to[1], z: to[2], speed_multiplier: speed }, 60_000);
    }
    async press(key, hold) {
        const actions = hold > 0 ? [{ action: "keyDown", key_code: key }, { action: "wait", wait_time_ms: Math.min(10_000, Math.round(hold * 1000) + 300) }, { action: "keyUp", key_code: key }] : [{ action: "keyPress", key_code: key }];
        await this.call("user_keyboard_input", { datamodel_type: "Client", actions }, 45_000);
    }
    async click(t) {
        const names = t.kind === "button" ? ["Players", this.me, "PlayerGui", ...t.names] : t.kind === "click" ? t.names.slice(0, -1) : t.names;
        if (names.some((n) => !n || n.includes(".")))
            throw new StudioError("This instance can't be addressed by path, because a name in it is empty or has a dot.");
        const instance_path = ["game", ...names].join(".");
        await this.call("user_mouse_input", { datamodel_type: "Client", actions: [{ action: "moveTo", instance_path }, { action: "mouseButtonClick", mouse_button: "left", instance_path }] }, 45_000);
    }
    async remotes() {
        const v = await this.data("Server", REMOTE_LIST);
        return Array.isArray(v) ? v.filter((n) => Array.isArray(n) && n.length > 1 && n.length <= 64 && n.every((x) => typeof x === "string")).slice(0, 200) : [];
    }
    async fire(remote, payload) {
        const v = await this.data("Client", remoteCall(remote, payload));
        return { sent: v.sent === true, ...(typeof v.why === "string" ? { why: clean(v.why) } : {}) };
    }
    /** Error lines per side, with the player's name removed. null: that side's output couldn't be read. */
    async errors() {
        const side = async (s) => {
            try {
                const v = await this.data(s, errorProbe(s));
                const me = typeof v.me === "string" ? v.me : "";
                return Array.isArray(v.errors) ? v.errors.map((e) => { const line = redact(clean(e, 300)); return me.length > 2 ? line.split(me).join("LocalPlayer") : line; }).filter(Boolean) : [];
            }
            catch (e) {
                if (e instanceof StudioError)
                    return null;
                throw e;
            }
        };
        return { server: await side("Server"), client: await side("Client") };
    }
}
