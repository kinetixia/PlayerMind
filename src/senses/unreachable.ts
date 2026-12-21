// Controls that are on screen but take no press. Shared by the live record and the findings.
export const SCREEN_PROBE = "execute_luau client screen probe";
export const UNREACHABLE = ["blocked", "topbar", "jump-button"];
export interface Unreachable { name: string; code: string; detail: string; file?: string; line?: number }
/** Controls that a recorded screen check could not press. Notes can be edited by hand, so check every field. */
export function unreachableIn(data: unknown): Unreachable[] {
  const list = (data as { unreachable?: unknown } | undefined)?.unreachable;
  return (Array.isArray(list) ? list.slice(0, 12) : []).filter((u): u is Unreachable => !!u && typeof u === "object" && UNREACHABLE.includes(u.code)
    && [u.name, u.detail].every((s) => typeof s === "string" && s.length <= 400) && (u.file === undefined || (typeof u.file === "string" && u.file.length <= 400 && Number.isSafeInteger(u.line))));
}
