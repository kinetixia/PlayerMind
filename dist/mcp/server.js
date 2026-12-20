#!/usr/bin/env node
// Minimal MCP server over stdio (newline-delimited JSON-RPC 2.0).
// No network listeners, no dependencies. Logs go to stderr only.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { launch } from "../updates/manager.js";
import { stripControl } from "../util/redact.js";
import * as path from "node:path";
import { TOOLS, validate, setUpdateManager } from "./tools.js";
import { ENGINE_VERSION } from "../version.js";
const MAX_MESSAGE_CHARS = 4_000_000;
const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export function projectRoot(argv, env) {
    const i = argv.indexOf("--root");
    const fromArg = i >= 0 ? argv[i + 1] : undefined;
    const candidate = fromArg && !fromArg.includes("${") ? fromArg : env.CLAUDE_PROJECT_DIR && !env.CLAUDE_PROJECT_DIR.includes("${") ? env.CLAUDE_PROJECT_DIR : process.cwd();
    return path.resolve(candidate);
}
export async function handle(req, root, signal) {
    if (req === null || typeof req !== "object" || Array.isArray(req))
        return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "invalid request" } };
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
            const asked = typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : SUPPORTED_VERSIONS[0];
            return ok({
                protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
                capabilities: { tools: { listChanged: false } },
                serverInfo: { name: "playermind", title: "Roblox PlayerMind", version: ENGINE_VERSION },
                instructions: "PlayerMind is a local experiment lab for Roblox games. Start with playermind_status or playermind_analyze; prefer playermind_query and playermind_memory over re-reading source. Levels: A static, B deterministic, C live (via the Roblox Studio MCP). Never present profiles as real players or offline results as playtests.",
            });
        }
        case "notifications/initialized":
        case "notifications/cancelled":
            return null;
        case "ping":
            return ok({});
        case "tools/list":
            return ok({ tools: TOOLS.map(({ run: _run, ...t }) => t) });
        case "tools/call": {
            const name = req.params?.name;
            const rawArgs = req.params?.arguments === undefined ? {} : req.params.arguments;
            if (rawArgs === null || typeof rawArgs !== "object" || Array.isArray(rawArgs))
                return fail(-32602, "arguments must be an object");
            const args = rawArgs;
            const tool = TOOLS.find((t) => t.name === name);
            if (!tool)
                return fail(-32602, `unknown tool: ${String(name)}`);
            const errors = validate(tool.inputSchema, args);
            if (errors.length)
                return ok({ content: [{ type: "text", text: `Invalid arguments: ${errors.join("; ")}` }], isError: true });
            try {
                const res = await tool.run(root, args, signal);
                return ok({ content: [{ type: "text", text: stripControl(res.text) }] });
            }
            catch (e) {
                return ok({ content: [{ type: "text", text: `PlayerMind error: ${stripControl(e.message)}` }], isError: true });
            }
        }
        default:
            return fail(-32601, `method not found: ${req.method}`);
    }
}
export function serve(root, input = process.stdin, output = process.stdout) {
    return new Promise((resolve, reject) => {
        let chain = Promise.resolve();
        let buffer = "";
        let oversized = false;
        let queued = 0;
        let queuedChars = 0;
        const pending = new Map();
        const executing = new Set();
        const send = (message) => output.write(JSON.stringify(message) + "\n");
        const error = (code, message) => send({ jsonrpc: "2.0", id: null, error: { code, message } });
        function enqueue(line) {
            if (!line.trim())
                return;
            let req;
            try {
                req = JSON.parse(line);
            }
            catch {
                chain = chain.then(() => { error(-32700, "parse error"); });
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
            if (req?.method === "tools/call" && req.params?.arguments?.allow_exec === true)
                executing.add(controller);
            chain = chain.then(async () => {
                try {
                    if (controller.signal.aborted)
                        return;
                    const res = await handle(req, root, controller.signal);
                    if (res && !controller.signal.aborted)
                        send(res);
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
                chain = chain.then(() => { error(-32600, "message too large"); });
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
