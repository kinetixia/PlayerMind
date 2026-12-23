// One rehearsal: read the place, play it in a worker and bring the report back.
import { Worker } from "node:worker_threads";
import { redact } from "../util/redact.js";
/** An empty Luau table can arrive as a list. */
const tables = ["cost", "slow", "calls", "traffic", "samples", "connections", "waiting", "instances", "hints", "missing", "approx", "lines", "had", "has", "before", "asked", "writes", "changed", "again", "other", "left", "near", "changes", "proof", "first", "other", "base", "later", "poor", "plenty", "second", "high", "varies", "world", "says", "stays", "twice", "back", "mine", "theirs", "start", "fit", "full", "gone", "many", "fine", "holds"];
const revive = (key, v) => typeof v === "string" ? redact(v) : Array.isArray(v) && !v.length && tables.includes(key) ? {} : v;
const lists = ["errors", "warnings", "stuck", "actions", "exploits", "spam", "snapshots", "phases", "never", "missed", "untried", "paid"];
export async function runWorld(world, o = {}) {
    const { signal, ...options } = o;
    const seconds = Math.min(Math.max(options.seconds ?? 20, 1), 120);
    signal?.throwIfAborted();
    const data = JSON.stringify({ tree: world.tree, open: world.open, partial: world.partial, options: { ...options, seconds } });
    const worker = new Worker(new URL("./worker.js", import.meta.url), { workerData: data, env: {}, execArgv: [], stdin: false, stdout: true, stderr: true, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
    let timer, stop;
    try {
        const answer = await new Promise((resolve, reject) => {
            // The simulator watches the clock itself. This is for code that never lets it look.
            timer = setTimeout(() => reject(new Error(`The run took longer than ${seconds + 25} seconds and was stopped.`)), (seconds + 25) * 1000);
            stop = () => reject(signal?.reason ?? new Error("Stopped."));
            signal?.addEventListener("abort", stop, { once: true });
            worker.once("message", resolve);
            worker.once("error", (e) => reject(new Error("The simulator stopped: " + String(e.message).slice(0, 200))));
            worker.once("exit", () => reject(new Error("The simulator stopped early.")));
        });
        if (!answer.report)
            throw new Error(answer.error ?? "The simulator returned nothing.");
        const raw = JSON.parse(answer.report, revive);
        for (const k of lists)
            if (!Array.isArray(raw[k]))
                raw[k] = [];
        for (const k of ["deeds", "crowd", "shared", "census", "purses"])
            if (raw[k] !== undefined && !Array.isArray(raw[k]))
                delete raw[k];
        if (raw.outage)
            for (const k of ["writes", "kept"])
                if (!Array.isArray(raw.outage[k]))
                    raw.outage[k] = [];
        return raw;
    }
    finally {
        clearTimeout(timer);
        if (stop)
            signal?.removeEventListener("abort", stop);
        await worker.terminate();
    }
}
