// Scoped PostToolUse hook. No shell dispatch, updater, capture access or trust
// changes. An edit event is a hint to rescan, never a source of executable data.
import { promises as fs, realpathSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { isInside, readTextInside } from "../util/fsSafe.js";
import { ALWAYS_SKIP_DIRS } from "../util/redact.js";
import { UNDO, undone } from "../util/undone.js";
import { classify } from "../scan/scanner.js";
import { Workspace } from "../workspace.js";
import { studioAvailable } from "../studio/project.js";
import { newest } from "../updates/manager.js";
import { opAutopilot } from "./index.js";
import { afterPlay, afterPlaySoon, baseline, beforePlay, beforePlaySoon, catchUp, openProblems } from "./play.js";
import { work } from "../sim/background.js";
import { INTERFACE, markDue, saveView, viewState } from "./view.js";

/** Studio's own edit tool. Its input only tells whether the interface was touched. */
const STUDIO_EDIT = /^mcp__.{1,100}__multi_edit$/;
async function ready(project: string) {
  const ws = new Workspace(await fs.realpath(project));
  await ws.assertSafe();
  return await ws.isInitialized() ? ws : null;
}

interface Subject { rel: string; settings: boolean }
/** What an edit changed in the game, or what an undo put back. */
function subjects(event: unknown, project: string): Subject[] {
  const e = event as { tool_name?: unknown; tool_input?: { file_path?: unknown } };
  if (typeof e.tool_name !== "string") return [];
  const files = ["Edit", "Write", "MultiEdit"].includes(e.tool_name) ? [e.tool_input?.file_path] : undone(e, project);
  return files.map((file) => subject(file, project)).filter((s) => s !== undefined);
}
/** The project path of a changed file that belongs to the game, and whether it is a playermind setting. */
function subject(file: unknown, project: string): Subject | undefined {
  if (typeof file !== "string" || !file || file.length > 4096 || file.includes("\0")) return;
  const absolute = path.resolve(project, file);
  if (!isInside(path.resolve(project), absolute)) return;
  const rel = path.relative(project, absolute).split(path.sep).join("/");
  const settings = /^\.playermind\/(config\.json|profiles\/[^/]+\.json)$/.test(rel);
  // Folders with a dot belong to tools, such as the map data in .streetsmith.
  if (!settings && rel.split("/").some((part, i, all) => ALWAYS_SKIP_DIRS.has(part) || part.startsWith(".") && i < all.length - 1)) return;
  if (!settings && !["luau", "test", "rojo-project", "roblox-xml", "config"].includes(classify(rel, true) ?? "")
    && !/(^|\/)\.(gitignore|playermindignore)$/.test(rel) && !rel.endsWith(".json")) return;
  return { rel, settings };
}
const sessionOf = (event: unknown) => { const s = (event as { session_id?: unknown }).session_id; return typeof s === "string" ? s.slice(0, 200) : ""; };

/**
 * Before the first edit of a session, play the game once to know what was already broken. With
 * `entry`, the file of this hook, a process of its own does that and the edit doesn't wait.
 */
export async function beforeEdit(event: unknown, project?: string, entry?: string) {
  if (!project || !path.isAbsolute(project) || (event as { hook_event_name?: unknown } | null)?.hook_event_name !== "PreToolUse") return;
  // Before an undo nobody knows yet which files it will touch.
  const tool = (event as { tool_name?: unknown }).tool_name;
  if (!subjects(event, project).length && !(typeof tool === "string" && UNDO.test(tool))) return;
  const ws = await ready(project);
  if (ws) await (entry ? beforePlaySoon(ws, sessionOf(event), entry) : beforePlay(ws, sessionOf(event)));
}

export async function afterEdit(event: unknown, project?: string, entry?: string) {
  if (!project || !path.isAbsolute(project) || !event || typeof event !== "object") return;
  const other = event as { hook_event_name?: unknown; tool_name?: unknown; tool_input?: unknown };
  if (other.hook_event_name === "PostToolUse" && typeof other.tool_name === "string" && STUDIO_EDIT.test(other.tool_name)) {
    const ws = await ready(project);
    if (ws && INTERFACE.test(JSON.stringify(other.tool_input ?? ""))) await markDue(ws);
    return;
  }
  const edited = other.hook_event_name === "PostToolUse" ? subjects(event, project) : [];
  if (!edited.length) return;
  const code = edited.filter((s) => !s.settings).map((s) => s.rel);
  const ws = await ready(project);
  if (!ws) return;
  const root = ws.root;
  for (const rel of code) if (INTERFACE.test(await readTextInside(root, rel, 1_000_000).catch(() => ""))) await markDue(ws, rel);
  // First the run, because the gate counts what it found.
  const played = !code.length ? undefined : await (entry ? afterPlaySoon(ws, sessionOf(event), code, entry) : afterPlay(ws, sessionOf(event), code).then((text) => ({ text, waiting: false }))).catch(() => undefined);
  const result = await opAutopilot(root, { fromEdit: true });
  const d = result.data;
  if (!played?.text && !d.initial && !d.partial && !d.rows.length && !d.retired && !d.changes.added && !d.changes.edited && !d.changes.removed) return;
  // Send only fixed labels and counts. Keep user-controlled filenames, labels,
  // code and free-form finding text out of automatically injected context.
  return { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: [played?.text, result.summary, played?.waiting ? "This gate doesn't count the run yet that is still going." : ""].filter(Boolean).join("\n") } };
}

/** Claude is about to finish. Say once what these edits broke, or that nobody looked at a changed interface. */
export async function beforeStop(event: unknown, project?: string) {
  const e = event as { hook_event_name?: unknown; stop_hook_active?: unknown } | null;
  if (!project || !path.isAbsolute(project) || e?.hook_event_name !== "Stop" || e.stop_hook_active === true) return;
  const ws = await ready(project);
  if (!ws) return;
  const reasons: string[] = [];
  const late = await catchUp(ws, sessionOf(event)).catch(() => undefined);
  if (late) reasons.push(late);
  const broken = await openProblems(ws, sessionOf(event)).catch(() => undefined);
  if (broken) reasons.push(broken);
  if (studioAvailable() && (await ws.config()).view?.mode !== "off") {
    const state = await viewState(ws);
    if (state.due && !state.due.asked) {
      state.due.asked = true;
      await saveView(ws, state);
      reasons.push("The game's interface changed and nobody has looked at it in the running game yet. playermind_autopilot takes its own screenshot as one player and compares it with the last look. Call it with focus auto, fix problems that belong to this task, and then finish. If it can't reach Studio, tell the creator that the look is missing.");
    }
  }
  if (reasons.length) return { decision: "block", reason: reasons.join(" ") };
}

export async function main() {
  if (process.env.PLAYERMIND_AUTOPILOT === "off") return;
  const chunks: Buffer[] = [];
  if (process.argv[2] === "--background") {
    for await (const chunk of process.stdin) chunks.push(chunk);
    return work(Buffer.concat(chunks).toString("utf8"), ".playermind", ".rocore", async (job, signal) => {
      const ws = await ready(job.root);
      if (ws) await baseline(ws, job, signal);
    }).catch(() => {});
  }
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size <= 4_000_000) chunks.push(chunk);
  }
  if (size > 4_000_000) throw new Error("Oversized event");
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8")), entry = fileURLToPath(import.meta.url);
  if (input?.hook_event_name === "PreToolUse") {
    // Knowing the state before the edit helps. It must never hold an edit up by failing.
    await beforeEdit(input, process.env.CLAUDE_PROJECT_DIR, entry).catch(() => {});
    return;
  }
  if (input?.hook_event_name === "Stop") {
    const stop = await beforeStop(input, process.env.CLAUDE_PROJECT_DIR).catch(() => undefined);
    if (stop) process.stdout.write(JSON.stringify(stop) + "\n");
    return;
  }
  const result = await afterEdit(input, process.env.CLAUDE_PROJECT_DIR, entry);
  if (result) process.stdout.write(JSON.stringify(result) + "\n");
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const run = (await newest(process.env.CLAUDE_PROJECT_DIR ?? "", "autopilot/hook").catch(() => null) as { main?: typeof main } | null)?.main ?? main;
  run().catch(() => {
    const additionalContext = "playermind could not verify the edit. Run autopilot again before drawing conclusions.";
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext } }) + "\n");
  });
}
