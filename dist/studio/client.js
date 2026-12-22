// A small stdio client for the MCP server built into Roblox Studio.
// Only the launcher that Studio installs is started. A project, a config file or
// a tool argument can never choose the program. Shared by playermind and rocore.
import { spawn, execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import * as path from "node:path";
export class StudioError extends Error {
}
export const ENABLE_HELP = "Open the place in Roblox Studio and turn on Assistant > ... > Manage MCP Servers > Enable Studio as MCP server.";
const MAC = "/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP";
/** The launcher from Roblox's documentation, or null where Studio isn't installed. */
export function findLauncher(platform = process.platform, env = process.env, exists = existsSync) {
    if (platform === "darwin")
        return exists(MAC) ? { command: MAC, args: [] } : null;
    if (platform !== "win32" || !env.LOCALAPPDATA)
        return null;
    const file = path.win32.join(env.LOCALAPPDATA, "Roblox", "mcp.bat");
    // cmd.exe expands these even inside quotes.
    if (!path.win32.isAbsolute(file) || /["%\r\n]/.test(file) || !exists(file))
        return null;
    const root = env.SystemRoot && path.win32.isAbsolute(env.SystemRoot) ? env.SystemRoot : "C:\\Windows";
    // With /s cmd.exe strips the outer pair of quotes, so spaces in a user name survive.
    return { command: path.win32.join(root, "System32", "cmd.exe"), args: ["/d", "/s", "/c", `""${file}""`], verbatim: true };
}
let forced;
/** Tests replace the launcher in process. There is no setting that does this. */
export function setLauncher(launcher) { forced = launcher; }
export function launcher() {
    return forced === undefined ? findLauncher() : forced;
}
const MAX_BUFFER = 24_000_000;
export class StudioClient {
    child;
    pending = new Map();
    id = 0;
    buffer = [];
    size = 0;
    closed = null;
    tools = new Map();
    constructor(l) {
        const env = {};
        // API keys and tokens from the parent shell stay here.
        for (const k of ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "WINDIR", "ComSpec", "PATHEXT", "TEMP", "TMP", "TMPDIR", "HOME", "USER", "LOGNAME", "LANG",
            "USERPROFILE", "USERNAME", "LOCALAPPDATA", "APPDATA", "PROGRAMDATA", "ProgramFiles", "ProgramFiles(x86)", "HOMEDRIVE", "HOMEPATH"])
            if (process.env[k] !== undefined)
                env[k] = process.env[k];
        this.child = spawn(l.command, l.args, { stdio: ["pipe", "pipe", "ignore"], env, windowsHide: true, windowsVerbatimArguments: l.verbatim === true });
        this.child.once("error", () => this.fail(new StudioError("The Studio MCP launcher could not start. " + ENABLE_HELP)));
        this.child.once("exit", () => this.fail(new StudioError("The Studio MCP connection closed. " + ENABLE_HELP)));
        this.child.stdin.on("error", () => { });
        this.child.stdout.setEncoding("utf8");
        this.child.stdout.on("data", (chunk) => this.read(chunk));
    }
    static async open(l, name, version, signal) {
        signal?.throwIfAborted();
        const c = new StudioClient(l);
        try {
            await c.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name, version } }, 20_000, signal);
            c.send({ jsonrpc: "2.0", method: "notifications/initialized" });
            let cursor;
            for (let page = 0; page < 20; page++) {
                const r = await c.request("tools/list", cursor === undefined ? {} : { cursor }, 20_000, signal);
                for (const t of Array.isArray(r?.tools) ? r.tools.slice(0, 500) : []) {
                    if (typeof t?.name !== "string")
                        continue;
                    const s = t.inputSchema;
                    c.tools.set(t.name, { name: t.name, properties: s?.properties && typeof s.properties === "object" ? s.properties : {}, required: Array.isArray(s?.required) ? s.required.filter((k) => typeof k === "string") : [] });
                }
                cursor = r?.nextCursor;
                if (typeof cursor !== "string" || !cursor)
                    break;
            }
            return c;
        }
        catch (e) {
            await c.close();
            throw e;
        }
    }
    send(message) {
        if (!this.closed)
            this.child.stdin.write(JSON.stringify(message) + "\n");
    }
    fail(error) {
        this.closed ??= error;
        for (const p of this.pending.values()) {
            clearTimeout(p.timer);
            p.reject(error);
        }
        this.pending.clear();
    }
    read(chunk) {
        let start = 0;
        for (let nl = chunk.indexOf("\n"); nl >= 0; nl = chunk.indexOf("\n", start)) {
            this.buffer.push(chunk.slice(start, nl));
            const line = this.buffer.join("");
            this.buffer = [];
            this.size = 0;
            start = nl + 1;
            if (line.trim())
                this.message(line);
        }
        const rest = chunk.slice(start);
        if (!rest)
            return;
        this.buffer.push(rest);
        if ((this.size += rest.length) > MAX_BUFFER) {
            this.fail(new StudioError("Studio sent an oversized reply."));
            this.stop();
        }
    }
    message(line) {
        let m;
        // Launchers can print a banner before the protocol starts.
        try {
            m = JSON.parse(line);
        }
        catch {
            return;
        }
        if (!m || typeof m !== "object")
            return;
        if (typeof m.method === "string") {
            if (m.id === undefined)
                return;
            this.send(m.method === "ping" ? { jsonrpc: "2.0", id: m.id, result: {} } : { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Unsupported" } });
            return;
        }
        const p = typeof m.id === "number" ? this.pending.get(m.id) : undefined;
        if (!p)
            return;
        this.pending.delete(m.id);
        clearTimeout(p.timer);
        if (m.error)
            p.reject(new StudioError("Studio rejected the request. " + String(m.error.message ?? "").slice(0, 300)));
        else
            p.resolve(m.result);
    }
    request(method, params, timeout, signal) {
        if (this.closed)
            return Promise.reject(this.closed);
        signal?.throwIfAborted();
        const id = ++this.id;
        return new Promise((resolve, reject) => {
            const drop = () => { this.pending.delete(id); this.send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id } }); };
            const abort = () => { const p = this.pending.get(id); if (!p)
                return; clearTimeout(p.timer); drop(); reject(signal.reason); };
            const timer = setTimeout(() => { drop(); signal?.removeEventListener("abort", abort); reject(new StudioError(`Studio did not answer ${method} in ${Math.round(timeout / 1000)} s. ${ENABLE_HELP}`)); }, timeout);
            const done = (fn) => (v) => { signal?.removeEventListener("abort", abort); fn(v); };
            signal?.addEventListener("abort", abort, { once: true });
            this.pending.set(id, { resolve: done(resolve), reject: done(reject), timer });
            this.send({ jsonrpc: "2.0", id, method, params });
        });
    }
    async result(name, args, opts) {
        if (!this.tools.has(name))
            throw new StudioError(`This Studio version has no ${name} tool. Update Roblox Studio.`);
        return await this.request("tools/call", { name, arguments: args }, opts.timeout ?? 30_000, opts.signal);
    }
    /** Call one Studio tool and return its first image, still encoded. */
    async image(name, args, opts = {}) {
        const r = await this.result(name, args, opts);
        const list = Array.isArray(r?.content) ? r.content : [];
        const found = list.find((c) => c?.type === "image" && typeof c.data === "string") ?? list.find((c) => c?.type === "resource" && typeof c.resource?.blob === "string");
        const text = list.filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text).join(" ");
        if (r?.isError === true)
            throw new StudioError(`Studio could not run ${name}. ${text.slice(0, 400)}`);
        if (!found)
            throw new StudioError(`Studio returned no image from ${name}.`);
        return Buffer.from((found.data ?? found.resource.blob), "base64");
    }
    /** Call one Studio tool and return its text. Images and other content are ignored. */
    async call(name, args, opts = {}) {
        const r = await this.result(name, args, opts);
        const text = (Array.isArray(r?.content) ? r.content : []).filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text).join("\n");
        if (r?.isError === true)
            throw new StudioError(`Studio could not run ${name}. ${text.slice(0, 400)}`);
        return text || (r?.structuredContent ? JSON.stringify(r.structuredContent) : "");
    }
    stop() {
        const { pid } = this.child;
        if (pid === undefined || this.child.exitCode !== null || this.child.signalCode !== null)
            return;
        // The batch file starts the real server as a child, so end that tree only.
        if (process.platform === "win32")
            execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }, () => { });
        else
            this.child.kill("SIGTERM");
    }
    async close() {
        const { child } = this;
        const gone = child.exitCode !== null || child.signalCode !== null || child.pid === undefined ? Promise.resolve() : new Promise((r) => child.once("exit", () => r()));
        child.stdin.end();
        const timer = new AbortController();
        const ended = await Promise.race([gone.then(() => true), wait(1500, false, { signal: timer.signal }).catch(() => false)]);
        timer.abort();
        if (!ended)
            this.stop();
        this.fail(new StudioError("The Studio MCP connection is closed."));
        child.stdout.destroy();
        child.unref();
    }
}
