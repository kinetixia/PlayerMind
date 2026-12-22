// One writer at a time for a small file, also between processes. A lock left behind by a process
// that crashed or was killed is taken over, so it can't block the file for good.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { readFileNoFollow } from "./fsSafe.js";
export class LockError extends Error {
}
/** Whoever holds a lock only reads and writes a few small files. */
const DEAD = 1000, OLD = 10 * 60_000, TAKING = 5000;
/** Run `work` alone. Throws a LockError with `busy` when another process keeps the lock. */
export async function withLock(lock, busy, work) {
    const mark = `${process.pid} ${randomUUID()}`;
    for (let attempt = 0;; attempt++) {
        // An exclusive create follows no links and overwrites nothing.
        if (await create(lock, mark))
            break;
        if (attempt >= 100)
            throw new LockError(busy);
        if (!await takeOver(lock))
            await wait(25);
    }
    try {
        return await work();
    }
    finally {
        // Remove only the own mark. If it is gone, the work is done all the same.
        if (await read(lock) === mark)
            await fs.unlink(lock).catch(() => { });
    }
}
async function create(file, mark) {
    try {
        await fs.writeFile(file, mark, { flag: "wx", mode: 0o600 });
        return true;
    }
    catch (e) {
        // Windows answers EPERM or EBUSY while a file is being deleted.
        const code = e.code ?? "";
        if (code === "EEXIST" || process.platform === "win32" && /^(?:EPERM|EBUSY|EACCES)$/.test(code))
            return false;
        throw e;
    }
}
const read = (file) => readFileNoFollow(file, 100).then((b) => b.toString("utf8"), () => null);
async function left(lock) {
    const st = await fs.lstat(lock).catch(() => null);
    if (!st?.isFile())
        return false;
    const age = Date.now() - st.mtimeMs, pid = Number(/^\d+/.exec(await read(lock) ?? "")?.[0] ?? 0);
    return age > OLD || age > DEAD && !(pid > 0 && alive(pid));
}
/** Remove a lock whose owner is gone. Only one process does so, or it could remove the next one's lock. */
async function takeOver(lock) {
    if (!await left(lock))
        return false;
    const taking = lock + ".take";
    if (!await create(taking, String(process.pid)).catch(() => false)) {
        const st = await fs.lstat(taking).catch(() => null);
        if (st?.isFile() && Date.now() - st.mtimeMs > TAKING)
            await fs.unlink(taking).catch(() => { });
        return false;
    }
    try {
        if (!await left(lock))
            return false;
        await fs.unlink(lock).catch(() => { });
        return true;
    }
    finally {
        await fs.unlink(taking).catch(() => { });
    }
}
function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (e) {
        return e.code === "EPERM";
    }
}
