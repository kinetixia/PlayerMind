// Runs the creator's own test commands (level B). Only commands declared in
// .playermind/config.json are eligible, they run without a shell, inside
// the project root, with a timeout, and only when the caller passes
// allowExec AND the exact commands were approved (see trust.ts). The child
// gets a minimal environment, never the caller's secrets.
import { spawn, spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolveInside, isInside, PathSafetyError } from "../util/fsSafe.js";
import { redact } from "../util/redact.js";
// Only what common Roblox tooling (rojo, lune, run-in-roblox, npm) needs to
// start. API keys, tokens and other secrets in the parent environment are not
// passed on to commands that come from a project file.
const ENV_ALLOW = [
    "PATH", "Path", "PATHEXT", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "ProgramData", "ProgramFiles", "ProgramFiles(x86)",
    "SystemRoot", "SYSTEMROOT", "windir", "ComSpec", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "USER", "USERNAME", "LOGNAME", "SHELL",
    "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS",
];
export function childEnv(parent = process.env) {
    const env = { PLAYERMIND: "1" };
    for (const k of ENV_ALLOW)
        if (parent[k] !== undefined)
            env[k] = parent[k];
    return env;
}
// ---- stopping test processes ----
//
// Test commands run in their own process group (POSIX) so a timeout can stop grandchildren too.
// The flip side: Ctrl+C or Claude Code closing the MCP server doesn't reach that group, and the
// timeout timer dies with PlayerMind. So every running test is tracked here and killed when
// PlayerMind exits, is interrupted, or the caller cancels the request.
const running = new Set();
let hooked = false;
function killTree(child) {
    if (!child.pid)
        return;
    // A POSIX grandchild can still own the output pipe after its parent exits.
    if (process.platform === "win32" && (child.exitCode !== null || child.signalCode !== null))
        return;
    try {
        if (process.platform === "win32") {
            // taskkill /T stops the whole tree (npm -> node -> ...); child.kill() would stop only the first process
            spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore", timeout: 10_000 });
        }
        else {
            process.kill(-child.pid, "SIGKILL");
        }
    }
    catch {
        try {
            child.kill("SIGKILL");
        }
        catch {
            /* already gone */
        }
    }
}
/** Stop every test command PlayerMind started. Returns how many were running. */
export function stopAllTests() {
    const n = running.size;
    for (const c of running)
        killTree(c);
    return n;
}
function onSignal(sig) {
    stopAllTests();
    // keep the default behaviour of the signal once our children are gone
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    process.removeListener("SIGHUP", onSignal);
    process.kill(process.pid, sig);
}
function hookExit() {
    if (hooked)
        return;
    hooked = true;
    process.on("exit", stopAllTests);
    process.on("SIGINT", onSignal);
    process.on("SIGTERM", onSignal);
    if (process.platform !== "win32")
        process.on("SIGHUP", onSignal);
}
function unhookExit() {
    if (!hooked || running.size > 0)
        return;
    hooked = false;
    process.removeListener("exit", stopAllTests);
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    process.removeListener("SIGHUP", onSignal);
}
/** Working folder for a test command: inside the project, and not a link that leads out of it. */
export function testCwd(root, cwd) {
    if (!cwd)
        return root;
    const abs = resolveInside(root, cwd);
    let real;
    try {
        real = realpathSync(abs);
    }
    catch {
        throw new PathSafetyError(`test folder does not exist: ${cwd}`);
    }
    if (!isInside(realpathSync(root), real))
        throw new PathSafetyError(`test folder leads outside the project (a link?): ${cwd}`);
    return real;
}
export const DEFAULT_TEST_TIMEOUT_SEC = 300;
export async function runTestCommand(root, t, signal) {
    if (signal?.aborted)
        return { name: t.name, command: t.command, exitCode: null, timedOut: false, durationMs: 0, outputTail: "[playermind] cancelled before start", passed: false };
    const started = Date.now();
    let cwd;
    try {
        cwd = testCwd(root, t.cwd);
    }
    catch (e) {
        return { name: t.name, command: t.command, exitCode: null, timedOut: false, durationMs: 0, outputTail: `[playermind] not started: ${e.message}`, passed: false };
    }
    const timeoutMs = (t.timeoutSec ?? DEFAULT_TEST_TIMEOUT_SEC) * 1000;
    return new Promise((resolve) => {
        const [cmd, ...args] = t.command;
        let out = "";
        let timedOut = false;
        let cancelled = false;
        const posix = process.platform !== "win32";
        hookExit();
        // Own process group on POSIX so a timeout also stops grandchildren (npm -> node -> ...).
        const child = spawn(cmd, args, { cwd, shell: false, windowsHide: true, detached: posix, stdio: ["ignore", "pipe", "pipe"], env: childEnv() });
        running.add(child);
        const keep = (c) => {
            out += c.toString("utf8");
            if (out.length > 64_000)
                out = out.slice(-32_000);
        };
        child.stdout?.on("data", keep);
        child.stderr?.on("data", keep);
        const timer = setTimeout(() => {
            timedOut = true;
            killTree(child);
        }, timeoutMs);
        const onAbort = () => {
            cancelled = true;
            killTree(child);
        };
        if (signal?.aborted)
            onAbort();
        else
            signal?.addEventListener("abort", onAbort, { once: true });
        let done = false;
        const finish = (exitCode, extra = "") => {
            if (done)
                return;
            done = true;
            clearTimeout(timer);
            signal?.removeEventListener("abort", onAbort);
            running.delete(child);
            unhookExit();
            if (cancelled)
                extra += "\n[playermind] stopped: the request was cancelled";
            const tail = redact((out + extra).split(/\r?\n/).slice(-40).join("\n")).slice(-4000);
            resolve({ name: t.name, command: t.command, exitCode, timedOut, durationMs: Date.now() - started, outputTail: tail, passed: exitCode === 0 && !timedOut && !cancelled });
        };
        child.on("error", (e) => {
            const hint = process.platform === "win32" && /EINVAL|ENOENT/.test(e.code ?? "") && !/\.exe$/i.test(cmd)
                ? " (on Windows, .cmd and .bat scripts such as npm can't run without a shell; point the command at the .exe, e.g. [\"node\", \"path/to/script.js\"])"
                : "";
            finish(null, `\n[playermind] could not start: ${e.message}${hint}`);
        });
        child.on("close", (code) => finish(code));
    });
}
