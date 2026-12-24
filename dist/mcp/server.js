#!/usr/bin/env node
// Minimal MCP server over stdio (newline-delimited JSON-RPC 2.0).
// No network listeners, no dependencies. Logs go to stderr only.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { launch } from "../updates/manager.js";
import { stripControl } from "../util/redact.js";
import * as path from "node:path";
import { TOOLS, validate, setUpdateManager } from "./tools.js";
import { notHere, otherGame } from "../util/other-game.js";
import { ENGINE_VERSION } from "../version.js";
const MAX_MESSAGE_CHARS = 4_000_000;
// Bound nested free-form data before schema traversal or serialisation.
function boundedArguments(value) {
    const stack = [[value, 0]];
    let remaining = 8192;
    while (stack.length) {
        const [item, depth] = stack.pop();
        if (depth > 32)
            return false;
        if (item === null || typeof item !== "object")
            continue;
        for (const k in item) {
            if (!Object.hasOwn(item, k))
                continue;
            if (--remaining < 0 || k.length > 256)
                return false;
            stack.push([item[k], depth + 1]);
        }
    }
    return true;
}
const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export function projectRoot(argv, env) {
    const i = argv.indexOf("--root");
    const fromArg = i >= 0 ? argv[i + 1] : undefined;
    const candidate = fromArg && !fromArg.includes("${") ? fromArg : env.CLAUDE_PROJECT_DIR && !env.CLAUDE_PROJECT_DIR.includes("${") ? env.CLAUDE_PROJECT_DIR : process.cwd();
    return path.resolve(candidate);
}
// A small optional catalog for clients that load every schema up front.
// The same selection applies to discovery and dispatch.
const coreNames = new Set(["init", "analyze", "query", "journeys", "matrix", "gate", "status", "rehearse", "rules"].map((n) => "playermind_" + n));
const studioNames = new Set([...coreNames, ...["profiles", "doctor", "experiment", "memory", "record_observation", "finish_run", "senses", "friction", "studio", "play", "autopilot", "feedback"].map(n => "playermind_" + n)]);
const entryNames = ["playermind_init", "playermind_status", "playermind_autopilot", "playermind_rehearse", "playermind_rules"];
// One catalog per stdio session. A client opts into list_changed notifications
// with PLAYERMIND_TOOLS=auto. Fixed modes never expand by calling a hidden tool.
export class SessionCatalog {
    names = new Set(entryNames);
    changed = false;
    select(extra) {
        const next = new Set(extra.includes("*") ? TOOLS.map(t => t.name) : [...entryNames, ...extra.map(n => "playermind_" + n)]);
        if (next.size === this.names.size && [...next].every(name => this.names.has(name)))
            return;
        this.names = next;
        this.changed = true;
    }
}
export function catalog(mode = process.env.PLAYERMIND_TOOLS, session) {
    const names = mode === "core" ? coreNames : mode === "studio" ? studioNames
        : mode === "auto" ? session?.names ?? new Set(entryNames) : undefined;
    return names ? TOOLS.filter(t => names.has(t.name)) : TOOLS;
}
export async function handle(req, root, signal, session) {
    if (req === null || typeof req !== "object" || Array.isArray(req))
        return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "invalid request" } };
    if (req.id !== undefined && typeof req.id !== "string" && !Number.isSafeInteger(req.id)) {
        return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "invalid request id" } };
    }
    const id = typeof req.id === "string" || typeof req.id === "number" ? req.id : null;
    const ok = (result) => ({ jsonrpc: "2.0", id, result });
    const fail = (code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
    if (req.jsonrpc !== "2.0" || typeof req.method !== "string")
        return fail(-32600, "invalid request");
    const isNotification = req.id === undefined;
    if (isNotification)
        return null;
    if (id === null)
        return fail(-32600, "invalid request id");
    switch (req.method) {
        case "initialize": {
            const other = await otherGame(root);
            const asked = typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : SUPPORTED_VERSIONS[0];
            return ok({
                protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
                capabilities: { tools: { listChanged: process.env.PLAYERMIND_TOOLS === "auto" } },
                serverInfo: { name: "playermind", title: "Roblox playermind", version: ENGINE_VERSION },
                instructions: other ? notHere("playermind", other) : (process.env.PLAYERMIND_TOOLS === "auto"
                    ? "Use playermind_autopilot for Roblox changes. Refresh tools after list_changed. Use focus live for Studio tools, all for every tool. "
                    : "") + "Roblox. A code, B model, tests or rehearsal, C Studio. Use rehearse to run the game without Studio, query for evidence. Profiles are synthetic. Only observed Studio runs are live.",
            });
        }
        case "notifications/initialized":
        case "notifications/cancelled":
            return null;
        case "ping":
            return ok({});
        case "tools/list": {
            const other = await otherGame(root);
            // One tool is left, so that a question about playermind still gets an answer.
            return ok({ tools: catalog(undefined, session).filter((t) => !other || t.name === "playermind_status").map(({ run: _run, title: _title, ...t }) => t) });
        }
        case "tools/call": {
            const name = req.params?.name;
            const rawArgs = req.params?.arguments === undefined ? {} : req.params.arguments;
            if (rawArgs === null || typeof rawArgs !== "object" || Array.isArray(rawArgs))
                return fail(-32602, "arguments must be an object");
            const args = rawArgs;
            const tool = catalog(undefined, session).find((t) => t.name === name);
            if (!tool)
                return fail(-32602, `unknown tool: ${String(name)}`);
            if (!boundedArguments(args))
                return fail(-32602, "arguments exceed size or depth limits");
            const other = await otherGame(root);
            if (other)
                return ok({ content: [{ type: "text", text: notHere("playermind", other) }] });
            const errors = validate(tool.inputSchema, args);
            if (errors.length)
                return ok({ content: [{ type: "text", text: stripControl(`Invalid arguments: ${errors.slice(0, 8).join("; ")}`).slice(0, 1500) }], isError: true });
            try {
                const res = await tool.run(root, args, signal);
                if (res.tools && session && process.env.PLAYERMIND_TOOLS === "auto" && !signal?.aborted)
                    session.select(res.tools);
                return ok({ content: [{ type: "text", text: stripControl(res.text) }, ...(res.images ?? [])] });
            }
            catch (e) {
                return ok({ content: [{ type: "text", text: `playermind error: ${stripControl(e.message)}` }], isError: true });
            }
        }
        default:
            return fail(-32601, `method not found: ${req.method}`);
    }
}
export function serve(root, input = process.stdin, output = process.stdout) {
    return new Promise((resolve, reject) => {
        const session = new SessionCatalog();
        let chain = Promise.resolve();
        let buffer = "";
        let oversized = false;
        let queued = 0;
        let queuedChars = 0;
        const pending = new Map();
        const executing = new Set();
        const send = (message) => output.write(JSON.stringify(message) + "\n");
        const error = (code, message) => send({ jsonrpc: "2.0", id: null, error: { code, message } });
        function queueError(code, message) {
            if (queued >= 128) {
                error(-32000, "request queue full, retry later");
                return;
            }
            queued++;
            chain = chain.then(() => {
                queued--;
                error(code, message);
            });
        }
        function enqueue(line) {
            if (!line.trim())
                return;
            let req;
            try {
                req = JSON.parse(line);
            }
            catch {
                queueError(-32700, "parse error");
                return;
            }
            if (req?.jsonrpc === "2.0" && req.method === "notifications/cancelled" && req.id === undefined) {
                const target = req.params?.requestId;
                if (typeof target === "number" || typeof target === "string")
                    pending.get(target)?.abort();
                return;
            }
            const id = typeof req?.id === "string" || typeof req?.id === "number" ? req.id : null;
            if (id !== null && pending.has(id)) {
                error(-32600, "duplicate pending request id");
                return;
            }
            if (req?.jsonrpc === "2.0" && req.id === undefined && typeof req.method === "string")
                return;
            if (queued >= 128 || queuedChars + line.length > 8_000_000) {
                send({ jsonrpc: "2.0", id, error: { code: -32000, message: "request queue full, retry later" } });
                return;
            }
            queued++;
            const chars = line.length;
            queuedChars += chars;
            const controller = new AbortController();
            if (id !== null)
                pending.set(id, controller);
            const given = req?.method === "tools/call" ? req.params?.arguments : undefined;
            // Test commands and playtests must not outlive the client that asked for them.
            if (given?.allow_exec === true || given?.confirm !== undefined)
                executing.add(controller);
            chain = chain.then(async () => {
                try {
                    if (controller.signal.aborted)
                        return;
                    const res = await handle(req, root, controller.signal, session);
                    if (res && !controller.signal.aborted)
                        send(res);
                    if (session.changed) {
                        session.changed = false;
                        send({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
                    }
                }
                catch {
                    error(-32603, "internal error");
                }
                finally {
                    queued--;
                    queuedChars -= chars;
                    executing.delete(controller);
                    if (id !== null)
                        pending.delete(id);
                }
            });
        }
        function finishLine() {
            if (oversized)
                queueError(-32600, "message too large");
            else
                enqueue(buffer);
            oversized = false;
            buffer = "";
        }
        input.setEncoding("utf8");
        input.on("data", (chunk) => {
            let start = 0;
            while (start < chunk.length) {
                const newline = chunk.indexOf("\n", start);
                const end = newline < 0 ? chunk.length : newline;
                if (buffer.length + end - start > MAX_MESSAGE_CHARS)
                    oversized = true;
                if (!oversized)
                    buffer += chunk.slice(start, end);
                if (newline >= 0)
                    finishLine();
                start = end + 1;
            }
        });
        let closed = false;
        function close() {
            if (closed)
                return;
            closed = true;
            if (buffer || oversized)
                finishLine();
            for (const controller of executing)
                controller.abort();
            chain.then(resolve, reject);
        }
        input.once("error", (err) => {
            closed = true;
            for (const controller of pending.values())
                controller.abort();
            reject(err);
        });
        input.once("end", close);
        input.once("close", close);
    });
}
export async function startServer(root, manager) {
    setUpdateManager(manager);
    process.stderr.write(`[playermind] MCP server ${ENGINE_VERSION} for ${stripControl(root)}\n`);
    return serve(root);
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const root = projectRoot(process.argv.slice(2), process.env);
    const { runtime, check, manager } = await launch(root, "mcp/server", true);
    await (runtime?.startServer ?? startServer)(root, manager);
    await check;
}
