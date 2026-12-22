// Run Luau in the official VM, compiled to WebAssembly. The module can reach a clock and its own
// memory. It has no files, no network and no process, so a game's code can't either.
import { brotliDecompressSync } from "node:zlib";
import { api, runtime, vm } from "./blob.js";

interface Exports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  vm_open(megabytes: number): number;
  vm_alloc(size: number): number;
  vm_run(name: number, code: number, codeSize: number, arg: number, argSize: number): number;
  vm_result(): number;
  vm_result_size(): number;
}
declare namespace WebAssembly {
  interface Memory { buffer: ArrayBuffer }
  class Module { constructor(bytes: Uint8Array) }
  class Instance { constructor(module: Module, imports: object); exports: unknown }
}
const unpack = (s: string) => brotliDecompressSync(Buffer.from(s, "base64"));
let compiled: WebAssembly.Module | undefined;

/** Play one place from start to end and return the raw report. Blocks, so call it in a worker. */
export function play(world: string, megabytes = 768): string {
  compiled ??= new WebAssembly.Module(unpack(vm));
  let memory: WebAssembly.Memory;
  const view = () => new DataView(memory.buffer);
  const none = () => 0;
  const e = new WebAssembly.Instance(compiled, {
    env: { emscripten_notify_memory_growth() {} },
    wasi_snapshot_preview1: {
      // Bad file descriptor: there is nothing to write to.
      fd_write: () => 8, fd_close: none, environ_get: none,
      environ_sizes_get(count: number, size: number) { view().setUint32(count, 0, true); view().setUint32(size, 0, true); return 0; },
      clock_time_get(_id: number, _precision: bigint, out: number) { view().setBigUint64(out, BigInt(Math.round(performance.now() * 1e6)), true); return 0; },
    },
  }).exports as Exports;
  memory = e.memory;
  e._initialize();
  if (e.vm_open(megabytes)) throw new Error("The Luau VM did not start.");
  const put = (b: Buffer) => {
    const at = e.vm_alloc(b.length + 1);
    if (!at) throw new Error("The place is too large to run.");
    const to = new Uint8Array(memory.buffer, at, b.length + 1);
    to.set(b);
    to[b.length] = 0;
    return at;
  };
  let out = "";
  for (const [name, code] of JSON.parse(unpack(runtime).toString("utf8")) as [string, string][]) {
    const source = Buffer.from(code), arg = name === "instance" ? unpack(api) : Buffer.from(name === "stage" ? world : "");
    const status = e.vm_run(put(Buffer.from("=rt/" + name)), put(source), source.length, put(arg), arg.length);
    out = Buffer.from(memory.buffer, e.vm_result(), e.vm_result_size()).toString("utf8");
    if (status) throw new Error("The simulated Roblox stopped: " + out.slice(0, 300));
  }
  return out;
}
