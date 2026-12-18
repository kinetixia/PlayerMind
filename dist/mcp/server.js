#!/usr/bin/env node
// Minimal MCP server over stdio (newline-delimited JSON-RPC 2.0).
// No network listeners, no dependencies. Logs go to stderr only.
import { stripControl } from "../util/redact.js";
import * as path from "node:path";
import { createInterface } from "node:readline";
import { TOOLS, validate } from "./tools.js";
import { ENGINE_VERSION } from "../version.js";
import { stopAllTests } from "../checks/tests.js";
const MAX_MESSAGE_CHARS = 4_000_000;
const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export function projectRoot(argv, env) {
    const i = argv.indexOf("--root");
    const fromArg = i >= 0 ? argv[i + 1] : undefined;
    const candidate = fromArg && !fromArg.includes("${") ? fromArg : env.CLAUDE_PROJECT_DIR && !env.CLAUDE_PROJECT_DIR.includes("${") ? env.CLAUDE_PROJECT_DIR : process.cwd();
    return path.resolve(candidate);
}
export async function handle(req, root) {
    if (req === null || typeof req !== "object" || Array.isArray(req))
        return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "invalid request" } };
    const id = typeof req.id === "string" || typeof req.id === "number" ? req.id : null;
    const ok = (result) => ({ jsonrpc: "2.0", id, result });
    const fail = (code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
    if (req.jsonrpc !== "2.0" || typeof req.method !== "string")
        return fail(-32600, "invalid request");
    const isNotification = req.id === undefined;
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
            const rawArgs = req.params?.arguments ?? {};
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
                const res = await tool.run(root, args);
                return ok({ content: [{ type: "text", text: stripControl(res.text) }] });
            }
            catch (e) {
                return ok({ content: [{ type: "text", text: `PlayerMind error: ${stripControl(e.message)}` }], isError: true });
            }
        }
        default:
            return isNotification ? null : fail(-32601, `method not found: ${req.method}`);
    }
}
export function serve(root, input = process.stdin, output = process.stdout) {
    return new Promise((resolve) => {
        const rl = createInterface({ input, crlfDelay: Infinity });
        let chain = Promise.resolve();
        rl.on("line", (line) => {
            if (line.length > MAX_MESSAGE_CHARS) {
                output.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "message too large" } }) + "\n");
                return;
            }
            const trimmed = line.trim();
            if (!trimmed)
                return;
            // Cancellation can't wait its turn behind the request it cancels: requests run one at a
            // time, so handle it now. The only long-running work is the creator's test commands.
            if (trimmed.includes('"notifications/cancelled"')) {
                try {
                    if (JSON.parse(trimmed)?.method === "notifications/cancelled") {
                        const n = stopAllTests();
                        if (n)
                            process.stderr.write(`[playermind] request cancelled: stopped ${n} test command(s)\n`);
                        return;
                    }
                }
                catch {
                    /* fall through to the normal parse error */
                }
            }
            chain = chain.then(async () => {
                let req;
                try {
                    req = JSON.parse(trimmed);
                }
                catch {
                    output.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }) + "\n");
                    return;
                }
                let res;
                try {
                    res = await handle(req, root);
                }
                catch (e) {
                    // Never let one bad message stop the server or leak a stack trace.
                    process.stderr.write(`[playermind] internal error: ${e?.message ?? e}\n`);
                    res = { jsonrpc: "2.0", id: null, error: { code: -32603, message: "internal error" } };
                }
                if (res)
                    output.write(JSON.stringify(res) + "\n");
            });
        });
        rl.on("close", () => {
            // the client went away: nobody will read the result of a test that is still running
            stopAllTests();
            chain.then(() => resolve());
        });
    });
}
const isMain = process.argv[1] && path.basename(process.argv[1]) === "server.js" && process.argv[1].includes("mcp");
if (isMain) {
    const root = projectRoot(process.argv.slice(2), process.env);
    process.stderr.write(`[playermind] MCP server ${ENGINE_VERSION} for ${root}\n`);
    serve(root).then(() => process.exit(0));
}
