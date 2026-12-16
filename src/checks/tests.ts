// Runs the creator's own test commands (level B). Only commands declared in
// .playermind/config.json are eligible, they run without a shell, inside
// the project root, with a timeout, and only when the caller passes
// allowExec AND the exact commands were approved (see trust.ts). The child
// gets a minimal environment, never the caller's secrets.

import { spawn } from "node:child_process";
import type { TestCommand } from "../workspace.js";
import { resolveInside } from "../util/fsSafe.js";
import { redact } from "../util/redact.js";

export interface TestResult {
  name: string;
  command: string[];
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  outputTail: string;
  passed: boolean;
}

// Only what common Roblox tooling (rojo, lune, run-in-roblox, npm) needs to
// start. API keys, tokens and other secrets in the parent environment are not
// passed on to commands that come from a project file.
const ENV_ALLOW = [
  "PATH", "Path", "PATHEXT", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "ProgramData", "ProgramFiles", "ProgramFiles(x86)",
  "SystemRoot", "SYSTEMROOT", "windir", "ComSpec", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "USER", "USERNAME", "LOGNAME", "SHELL",
  "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS",
];

export function childEnv(parent: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PLAYERMIND: "1" };
  for (const k of ENV_ALLOW) if (parent[k] !== undefined) env[k] = parent[k];
  return env;
}

export async function runTestCommand(root: string, t: TestCommand): Promise<TestResult> {
  const cwd = t.cwd ? resolveInside(root, t.cwd) : root;
  const timeoutMs = (t.timeoutSec ?? 300) * 1000;
  const started = Date.now();
  return new Promise((resolve) => {
    const [cmd, ...args] = t.command;
    let out = "";
    let timedOut = false;
    const posix = process.platform !== "win32";
    // Own process group on POSIX so a timeout also stops grandchildren (npm -> node -> ...).
    const child = spawn(cmd!, args, { cwd, shell: false, windowsHide: true, detached: posix, stdio: ["ignore", "pipe", "pipe"], env: childEnv() });
    const keep = (c: Buffer) => {
      out += c.toString("utf8");
      if (out.length > 64_000) out = out.slice(-32_000);
    };
    child.stdout?.on("data", keep);
    child.stderr?.on("data", keep);
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (posix && child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, timeoutMs);
    const finish = (exitCode: number | null, extra = "") => {
      clearTimeout(timer);
      const tail = redact((out + extra).split(/\r?\n/).slice(-40).join("\n")).slice(-4000);
      resolve({ name: t.name, command: t.command, exitCode, timedOut, durationMs: Date.now() - started, outputTail: tail, passed: exitCode === 0 && !timedOut });
    };
    child.on("error", (e) => finish(null, `\n[playermind] could not start: ${e.message}`));
    child.on("close", (code) => finish(code));
  });
}
