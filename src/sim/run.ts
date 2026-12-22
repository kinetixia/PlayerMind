// One rehearsal: read the place, play it in a worker and bring the report back.
import { Worker } from "node:worker_threads";
import { redact } from "../util/redact.js";
import type { World } from "./place.js";

export interface Frame { 0: string; 1: number; 2: string }
/** What one callback or loop did. A step is one round of a loop or one function call, also inside the simulated Roblox. */
export interface Cost { steps: number; runs: number; most: number; kind?: string; side: string; first: number; last: number;
  /** the line a loop waits on */
  wait?: string }
export interface Raw {
  phases: { name: string; seconds: number; wall: number; stopped?: boolean; /** ended before all of it was done, so that later parts got their turn */ cut?: boolean }[];
  timeout?: string;
  broken?: { phase: string; error: string };
  errors: { message: string; frames: Frame[]; side: "client" | "server"; phase: string; action?: string; at: number; count: number; order: number; script?: string; from?: string; hard?: boolean; soft?: boolean; far?: boolean; syntax?: boolean }[];
  warnings: { message: string; place?: string; count: number; side: string; phase: string }[];
  stuck: { path: string; name: string; place: string; side: string; class?: string; phase: string; script?: string; invoke?: boolean; noHandler?: boolean; hard?: boolean }[];
  actions: { kind: string; name: string; at: string; changed?: Record<string, [number, number]>; /** used once more in a later round */ round?: boolean; again?: Record<string, [number, number]>; answer?: string }[];
  exploits: { remote: string; at: string; change: string; stat?: string; from?: number; to?: number | string; usual?: number; real: boolean; other?: Record<string, [number, number]> }[];
  spam: { remote: string; at: string; stat: string; one: number; thirty: number }[];
  snapshots: { name: string; connections: Record<string, number>; waiting: Record<string, number>; instances: Record<string, number>; memory: number; at: number }[];
  measure?: {
    seconds: number; frames: number; steps: number;
    cost: Record<string, Cost>;
    calls: Record<string, { calls: number; items: number }>;
    /** changes of properties and attributes that the server sends to every client, by place */
    changes?: Record<string, { n: number; what: string }>;
    traffic: Record<string, { calls: number; bytes: number; class: string }>;
    samples: Record<string, number>;
  };
  /** callbacks and loops that came round a few times while the player waited 100 seconds */
  slow?: Record<string, Cost>;
  /** numbers of a new player, as long after joining as in back.has */
  fresh?: Record<string, number>;
  back?: { had: Record<string, number>; has: Record<string, number>; before: Record<string, number>; saved: number; /** saves before the player was back */ leaving?: number; ever: number; stores: boolean;
    /** amounts that came out of the save */ proof?: Record<string, true>; /** the whole save could be read */ clear?: boolean;
    /** what the server's own table held at that moment, where the leaderboard shows a copy of it */ behind?: Record<string, number> };
  /** leaderboard numbers that stayed behind the number they copy */
  stale?: Record<string, { action: { kind: string; name: string; at?: string }; shown: number; real: number }>;
  /** texts that show another amount than the player has, seconds after joining */
  texts?: { stat: string; text: string; real: number; at?: string; name: string }[];
  outage?: { writes: { store: string; key: string; at: string; old?: unknown; value?: unknown; hard?: boolean }[];
    /** the player's saved data after a normal visit and after the same visit with failing data stores */
    kept: { store: string; key: string; at?: string; old?: unknown; value?: unknown }[];
    /** the player's numbers soon after joining, before and after the failure */
    had: Record<string, number>; has: Record<string, number>; kicked?: string };
  noReceipt?: string;
  /** a value that no data store takes, although the game tried to save it */
  unsavable?: { store: string; at: string; why: string };
  /** saves in 100 seconds with one player who stands still, by place */
  writes?: Record<string, number>;
  /** a purchase that came before the player's data was answered as granted, but gave nothing */
  early?: { name: string; at: string };
  /** where a player who came back was kicked although the data stores worked */
  locked?: string;
  /** controls that never got onto the screen */
  missed: string[];
  /** controls that nobody tried, because many others are made by the same line */
  untried?: string[];
  /** things that paid again and again for something the player did once */
  paid: { name: string; kind: string; at: string; stat: string; amount: number; after: string; how: string; /** it paid more after the player did more */ grows: boolean }[];
  /** the server still held the player's object two minutes after the player left */
  held?: boolean;
  /** what stands beside a missing thing, by its path */
  near?: Record<string, string[]>;
  /** what the player had made and stayed in the world, by the place that made it */
  left?: Record<string, number>;
  /** the player was also tried with a full purse */
  rich?: boolean;
  /** earned right before the server shut down, and the player's saves that finished in time */
  closed?: { stat: string; saved: number; handlers: number; at?: string; waited: number };
  tags?: { asked: Record<string, string>; present: string[] };
  remotes?: number;
  moreToTry?: boolean;
  /** "wrong name|class" → the closest name that exists */
  hints: Record<string, string>;
  missing: Record<string, string>;
  approx: Record<string, string>;
  kicked?: { player: string; place: string; phase: string }[];
  lines: Record<string, { total: number; hit: number; cold: number[] }>;
  never: string[];
  time: number; wall: number; prints: number;
}
export type Phase = "play" | "measure" | "wait" | "again" | "twice" | "early" | "second" | "respawn" | "return" | "outage" | "veteran" | "traces" | "comeback" | "attack" | "cycles" | "close";
export interface RunOptions {
  phases?: Phase[];
  /** real seconds the whole run may take */
  seconds?: number;
  /** things a player tries at most */
  actions?: number;
  /** simulated seconds of the performance measurement */
  measure?: number;
  device?: "phone";
  signal?: AbortSignal;
}

/** An empty Luau table can arrive as a list. */
const tables = ["cost", "slow", "calls", "traffic", "samples", "connections", "waiting", "instances", "hints", "missing", "approx", "lines", "had", "has", "before", "asked", "writes", "changed", "again", "other", "left", "near", "changes", "proof"];
const revive = (key: string, v: unknown) => typeof v === "string" ? redact(v) : Array.isArray(v) && !v.length && tables.includes(key) ? {} : v;
const lists = ["errors", "warnings", "stuck", "actions", "exploits", "spam", "snapshots", "phases", "never", "missed", "untried", "paid"] as const;

export async function runWorld(world: World, o: RunOptions = {}): Promise<Raw> {
  const { signal, ...options } = o;
  const seconds = Math.min(Math.max(options.seconds ?? 20, 1), 120);
  signal?.throwIfAborted();
  const data = JSON.stringify({ tree: world.tree, open: world.open, partial: world.partial, options: { ...options, seconds } });
  const worker = new Worker(new URL("./worker.js", import.meta.url), { workerData: data, env: {}, execArgv: [], stdin: false, stdout: true, stderr: true, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
  let timer: NodeJS.Timeout | undefined, stop: (() => void) | undefined;
  try {
    const answer = await new Promise<{ report?: string; error?: string }>((resolve, reject) => {
      // The simulator watches the clock itself. This is for code that never lets it look.
      timer = setTimeout(() => reject(new Error(`The run took longer than ${seconds + 25} seconds and was stopped.`)), (seconds + 25) * 1000);
      stop = () => reject(signal?.reason ?? new Error("Stopped."));
      signal?.addEventListener("abort", stop, { once: true });
      worker.once("message", resolve);
      worker.once("error", (e) => reject(new Error("The simulator stopped: " + String((e as Error).message).slice(0, 200))));
      worker.once("exit", () => reject(new Error("The simulator stopped early.")));
    });
    if (!answer.report) throw new Error(answer.error ?? "The simulator returned nothing.");
    const raw = JSON.parse(answer.report, revive) as Raw;
    for (const k of lists) if (!Array.isArray(raw[k])) (raw as unknown as Record<string, unknown>)[k] = [];
    if (raw.outage) for (const k of ["writes", "kept"] as const) if (!Array.isArray(raw.outage[k])) raw.outage[k] = [];
    return raw;
  } finally {
    clearTimeout(timer);
    if (stop) signal?.removeEventListener("abort", stop);
    await worker.terminate();
  }
}
