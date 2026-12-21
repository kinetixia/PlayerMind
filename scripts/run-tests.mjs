// Cross-platform test runner: finds compiled test files and hands them to node --test.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const dir = join(".test-build", "test");
const files = readdirSync(dir).filter((f) => f.endsWith(".test.js")).map((f) => join(dir, f));
const filter = process.argv.slice(2);
const chosen = filter.length ? files.filter((f) => filter.some((x) => f.includes(x))) : files;
// Tests must never touch the real per-user trust file.
const env = { ...process.env, PLAYERMIND_OFFLINE: "1", PLAYERMIND_TOOLS: "all", PLAYERMIND_STUDIO: "off", PLAYERMIND_TRUST_FILE: join(tmpdir(), `playermind-test-trust-${process.pid}.json`) };
const r = spawnSync(process.execPath, ["--test", ...chosen], { stdio: "inherit", env });
process.exit(r.status ?? 1);
