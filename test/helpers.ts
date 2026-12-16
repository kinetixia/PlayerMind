import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

// .test-build/test/helpers.js -> repo root
export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const FIXTURES = path.join(REPO, "test", "fixtures");

/** Copy a fixture into a fresh temp dir so tests never write into the repo. */
export async function fixture(name: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `pm-${name}-`));
  await fs.cp(path.join(FIXTURES, name), dir, { recursive: true });
  return dir;
}

export async function write(root: string, rel: string, text: string): Promise<void> {
  const p = path.join(root, ...rel.split("/"));
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, text);
  // make mtime differ even on coarse filesystems
  const t = new Date(Date.now() + 2000);
  await fs.utimes(p, t, t);
}
