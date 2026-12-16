import { createHash, randomBytes } from "node:crypto";

export function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Short stable id from parts. Not a security boundary, only an identifier. */
export function shortId(...parts: string[]): string {
  return sha256(parts.join("\u0000")).slice(0, 12);
}

/** Deterministic JSON (sorted keys) for hashing structured values. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

export function timestampId(prefix: string, now = new Date()): string {
  const t = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return `${prefix}-${t}-${randomBytes(3).toString("hex")}`;
}
