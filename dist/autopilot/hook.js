// Scoped PostToolUse hook. No shell dispatch, updater, capture access or trust
// changes. An edit event is a hint to rescan, never a source of executable data.
import { promises as fs, realpathSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { isInside } from "../util/fsSafe.js";
import { ALWAYS_SKIP_DIRS } from "../util/redact.js";
import { classify } from "../scan/scanner.js";
import { Workspace } from "../workspace.js";
import { opAutopilot } from "./index.js";
export async function afterEdit(event, project) {
    if (!project || !path.isAbsolute(project) || !event || typeof event !== "object")
        return;
    const e = event;
    const file = e.tool_input?.file_path;
    if (e.hook_event_name !== "PostToolUse" || typeof e.tool_name !== "string" || !["Edit", "Write", "MultiEdit"].includes(e.tool_name)
        || typeof file !== "string" || !file || file.length > 4096 || file.includes("\0"))
        return;
    const absolute = path.resolve(project, file);
    if (!isInside(path.resolve(project), absolute))
        return;
    const rel = path.relative(project, absolute).split(path.sep).join("/");
    const settings = /^\.playermind\/(config\.json|profiles\/[^/]+\.json)$/.test(rel);
    if (!settings && rel.split("/").some(part => ALWAYS_SKIP_DIRS.has(part)))
        return;
    if (!settings && !["luau", "test", "rojo-project", "roblox-xml", "config"].includes(classify(rel, true) ?? "")
        && !/(^|\/)\.(gitignore|playermindignore)$/.test(rel) && !rel.endsWith(".json"))
        return;
    const root = await fs.realpath(project);
    const ws = new Workspace(root);
    await ws.assertSafe();
    if (!(await ws.isInitialized()))
        return;
    const result = await opAutopilot(root, { fromEdit: true });
    const d = result.data;
    if (!d.initial && !d.partial && !d.rows.length && !d.retired && !d.changes.added && !d.changes.edited && !d.changes.removed)
        return;
    // Send only fixed labels and counts. Keep user-controlled filenames, labels,
    // code and free-form finding text out of automatically injected context.
    return { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: result.summary } };
}
async function main() {
    if (process.env.PLAYERMIND_AUTOPILOT === "off")
        return;
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
        size += chunk.length;
        if (size <= 4_000_000)
            chunks.push(chunk);
    }
    if (size > 4_000_000)
        throw new Error("Oversized event");
    const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const result = await afterEdit(input, process.env.CLAUDE_PROJECT_DIR);
    if (result)
        process.stdout.write(JSON.stringify(result) + "\n");
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch(() => {
        const additionalContext = "PlayerMind could not verify the edit. Run autopilot again before drawing conclusions.";
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext } }) + "\n");
    });
}
