// Runs the creator's own test commands (level B). Only commands declared in
// .playermind/config.json are eligible, they run without a shell, inside
// the project root, with a timeout, and only when the caller passes
// allowExec (which the plugin asks the creator to approve first).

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

export async function runTestCommand(root: string, t: TestCommand): Promise<TestResult> {
  const cwd = t.cwd ? resolveInside(root, t.cwd) : root;
  const timeoutMs = (t.timeoutSec ?? 300) * 1000;
  const started = Date.now();
  return new Promise((resolve) => {
    const [cmd, ...args] = t.command;
    let out = "";
    let timedOut = false;
    const child = spawn(cmd!, args, { cwd, shell: false, windowsHide: true, env: { ...process.env, PLAYERMIND: "1" } });
    const keep = (c: Buffer) => {
      out += c.toString("utf8");
      if (out.length > 64_000) out = out.slice(-32_000);
    };
    child.stdout?.on("data", keep);
    child.stderr?.on("data", keep);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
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
