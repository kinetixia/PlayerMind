// oops is Kinetixia's undo plugin. It writes files without an edit event, so its answer says what changed.
// The answer only names files to look at again. Each name still goes through the checks of an edit.
import { existsSync } from "node:fs";
import * as path from "node:path";

export const UNDO = /^mcp__(?:plugin_oops_)?oops__oops_(?:undo|restore)$/;

/** oops counts from the folder with the git repository, which can lie above the project. */
function top(project: string): string {
  for (let at = project; ; at = path.dirname(at)) {
    if (existsSync(path.join(at, ".git"))) return at;
    if (at === path.dirname(at)) return project;
  }
}

/** The files an undo put back, as full paths. None when it wrote nothing, or wrote in another project. */
export function undone(event: { tool_name?: unknown; tool_input?: unknown; tool_response?: unknown }, project: string): string[] {
  if (typeof event.tool_name !== "string" || !UNDO.test(event.tool_name)) return [];
  if ((event.tool_input as { project?: unknown } | undefined)?.project !== undefined) return [];
  const answer = event.tool_response as { content?: unknown } | null | undefined;
  const blocks = Array.isArray(answer) ? answer : Array.isArray(answer?.content) ? answer.content : [];
  const text = typeof answer === "string" ? answer : String((blocks[0] as { text?: unknown } | undefined)?.text ?? "");
  const [first, ...lines] = text.slice(0, 100_000).split("\n");
  if (!/^(?:Undone: |The files are back as they were )/.test(first!)) return [];
  const root = top(path.resolve(project)), files: string[] = [];
  for (const line of lines) {
    const name = /^- (.{1,1000}): [^:]+$/.exec(line)?.[1];
    if (!name) break;
    files.push(path.resolve(root, name));
  }
  return files;
}
