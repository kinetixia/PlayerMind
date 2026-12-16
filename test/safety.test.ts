import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { resolveInside, PathSafetyError, toPosix, isInside, readTextInside } from "../src/util/fsSafe.js";
import { IgnoreMatcher } from "../src/util/ignore.js";
import { redact } from "../src/util/redact.js";
import { assertSafeId, validateConfig, ConfigError } from "../src/workspace.js";
import { validateRef } from "../src/compare/sources.js";
import { fixture } from "./helpers.js";

test("resolveInside rejects traversal, absolute, drive, UNC and NUL paths", () => {
  const root = path.resolve("/tmp/project");
  for (const bad of ["../x", "a/../../x", "/etc/passwd", "C:\\Windows\\x", "c:/x", "\\\\server\\share\\x", "//server/share", "a\\..\\..\\x", "a\0b", ""]) {
    assert.throws(() => resolveInside(root, bad), PathSafetyError, `should reject ${JSON.stringify(bad)}`);
  }
  assert.equal(resolveInside(root, "src/server/Main.server.luau"), path.join(root, "src", "server", "Main.server.luau"));
  assert.equal(resolveInside(root, "src\\server\\Main.luau"), path.join(root, "src", "server", "Main.luau"), "Windows separators are normalised");
});

test("Windows and macOS path helpers", () => {
  assert.equal(toPosix("src\\server\\Main.luau"), "src/server/Main.luau");
  assert.ok(isInside("/a/b", "/a/b/c"));
  assert.ok(!isInside("/a/b", "/a/bc"));
  assert.ok(!isInside("/a/b", "/a"));
  // path.win32 semantics are what Windows users get
  assert.equal(path.win32.relative("C:\\proj", "C:\\proj\\src\\x.luau").replace(/\\/g, "/"), "src/x.luau");
});

test("symlinks that escape the project are refused", async (t) => {
  if (process.platform === "win32") return t.skip("symlinks need admin rights on Windows");
  const root = await fixture("obby");
  await fs.symlink("/etc/hostname", path.join(root, "escape.luau"));
  await assert.rejects(readTextInside(root, "escape.luau"), PathSafetyError);
});

test("gitignore matcher semantics", () => {
  const m = new IgnoreMatcher().add(["# comment", "ignored/", "*.log", "/rooted.txt", "!keep.log", "docs/**/draft.md", "build"].join("\n"));
  assert.ok(m.ignores("ignored/a.luau", false));
  assert.ok(m.ignores("deep/ignored", true));
  assert.ok(m.ignores("x/y.log", false));
  assert.ok(!m.ignores("keep.log", false));
  assert.ok(m.ignores("rooted.txt", false));
  assert.ok(!m.ignores("sub/rooted.txt", false));
  assert.ok(m.ignores("docs/a/b/draft.md", false));
  assert.ok(m.ignores("build/out.luau", false));
  const nested = new IgnoreMatcher().add("*.tmp", "pkg");
  assert.ok(nested.ignores("pkg/a.tmp", false));
  assert.ok(!nested.ignores("other/a.tmp", false));
});

test("redaction removes credential-looking values", () => {
  const s = redact(`key = "_|WARNING:-DO-NOT-SHARE-THIS.--abc" token: "abcdef123456" https://discord.com/api/webhooks/1/abc ghp_abcdefghijklmnopqrstuvwxyz0123`);
  assert.ok(!s.includes("DO-NOT-SHARE"));
  assert.ok(!s.includes("abcdef123456"));
  assert.ok(!s.includes("webhooks/1"));
  assert.ok(!s.includes("ghp_"));
});

test("ids, refs and config are validated", () => {
  assert.throws(() => assertSafeId("../../etc"), ConfigError);
  assert.throws(() => assertSafeId("a/b"), ConfigError);
  assert.equal(assertSafeId("run-20260101T000000Z-abc123"), "run-20260101T000000Z-abc123");
  assert.throws(() => validateRef("--upload-pack=evil"));
  assert.throws(() => validateRef("HEAD; rm -rf /"));
  assert.equal(validateRef("main~1"), "main~1");
  assert.throws(() => validateConfig({ tests: [{ name: "x", command: "rm -rf /" }] }), /argv array/);
  assert.throws(() => validateConfig({ maxFileBytes: -1 }));
  assert.deepEqual(validateConfig({}).tests, []);
});
