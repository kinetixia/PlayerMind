#!/usr/bin/env node
// Minimal MCP server over stdio (newline-delimited JSON-RPC 2.0).
// No network listeners, no dependencies. Logs go to stderr only.
import * as path from "node:path";
import { createInterface } from "node:readline";
import { TOOLS, validate } from "./tools.js";
import { ENGINE_VERSION } from "../version.js";
const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export function projectRoot(argv, env) {
    const i = argv.indexOf("--root");
    const fromArg = i >= 0 ? argv[i + 1] : undefined;
    const candidate = fromArg && !fromArg.includes("${") ? fromArg : env.CLAUDE_PROJECT_DIR && !env.CLAUDE_PROJECT_DIR.includes("${") ? env.CLAUDE_PROJECT_DIR : process.cwd();
    return path.resolve(candidate);
}
export async function handle(req, root) {
    const id = req.id ?? null;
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
            const args = (req.params?.arguments ?? {});
            const tool = TOOLS.find((t) => t.name === name);
            if (!tool)
                return fail(-32602, `unknown tool: ${String(name)}`);
            const errors = validate(tool.inputSchema, args);
            if (errors.length)
                return ok({ content: [{ type: "text", text: `Invalid arguments: ${errors.join("; ")}` }], isError: true });
            try {
                const res = await tool.run(root, args);
                return ok({ content: [{ type: "text", text: res.text }] });
            }
            catch (e) {
                return ok({ content: [{ type: "text", text: `PlayerMind error: ${e.message}` }], isError: true });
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
            const trimmed = line.trim();
            if (!trimmed)
                return;
            chain = chain.then(async () => {
                let req;
                try {
                    req = JSON.parse(trimmed);
                }
                catch {
                    output.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }) + "\n");
                    return;
                }
                const res = await handle(req, root);
                if (res)
                    output.write(JSON.stringify(res) + "\n");
            });
        });
        rl.on("close", () => {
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
