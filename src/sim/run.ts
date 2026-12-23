// One rehearsal: read the place, play it in a worker and bring the report back.
import { Worker } from "node:worker_threads";
import { redact } from "../util/redact.js";
import type { World } from "./place.js";

export interface Frame { 0: string; 1: number; 2: string }
/** What one callback or loop did. A step is one round of a loop or one function call, also inside the simulated Roblox. */
export interface Cost { steps: number; runs: number; most: number; kind?: string; side: string; first: number; last: number;
  /** the line a loop waits on */
  wait?: string }
export type Scalar = number | string | boolean;
/** One value before and after. A missing side means that it wasn't there. */
export interface Change { from?: Scalar; to?: Scalar; /** as much came in by itself in the same time */ about?: number }
export type Changes = Record<string, Change>;
export interface DeedWork { server: number; client: number; made: number; sent: number; bytes: number; saves: number; at?: Record<string, string> }
/**
 * One action of the game. The names of values: leaderstats.Coins is what players see, ~profiles.Coins a table of
 * the server, @Name an attribute, *Name the humanoid, +Name a tool, ^Name the seconds until a moment, Name# a count.
 */
export interface Deed {
  kind: string; name: string; at: string; text: string;
  /** the server code that answers */
  server?: string;
  asks?: string[];
  first?: Changes; other?: Changes; world?: Changes; says?: Record<string, string>;
  work?: DeedWork;
  kicked?: boolean; probed?: boolean; gone?: boolean; unsent?: boolean;
  /** used by a newcomer with a full purse */
  base?: Changes;
  /** only after everything else had been used */
  later?: Changes;
  /** one more of the same right after the first */
  second?: Changes;
  /** belongs to another player and still works */
  foreign?: boolean;
  /** only when every counter of the player was high */
  plenty?: Changes;
  /** a switch that goes back when it is used twice */
  returns?: boolean;
  /** only without money, only with a high level. `false`: a high level is refused */
  poor?: Changes; high?: Changes | false;
  /** the second try from the same state, when it came out differently */
  varies?: Changes;
  /** works with exactly the price, and with one less */
  exact?: boolean; short?: boolean;
  /** takes no money but is refused without any */
  needs?: boolean;
  gate?: { stat: string; says: number; early: boolean; exact: boolean; /** gave the prize twice in a row, with the counter untouched */ again?: boolean };
  /** what it does with just the material it uses up, when it gave nothing before */
  fit?: Changes;
  /** what it takes from a player who has a thousand of everything, when it gives nothing then */
  full?: Changes;
  /** what it gives was already there in full */
  sated?: boolean;
  /** a material it needs, and that one less was enough */
  lacks?: [string, number];
  /** a name that was put into use → whether the player has it anywhere else */
  holds?: Record<string, boolean>;
  /** text that names the old value: where, the text, the new value */
  stale?: [string, string, string];
  /** what it pays with two and with twenty in stock, and how many it takes */
  sale?: { stat: string; two: number; usedTwo: number; twenty: number; usedTwenty: number };
  /** a name that is in a list twice after the second use */
  double?: string;
  /** a promised multiplier, and an action that brings the same with and without it */
  same?: { word: string; by: number; source: string; text: string };
  /** the words on it right before the second use */
  text2?: string;
  many?: { stat: string; times: number; stopped: boolean; reached?: Scalar; max?: number; from?: string };
  lasts?: { back: Record<string, number>; stays: Changes; watched: number; promised: number; twice?: Changes };
  still?: [string, string];
  /** what happened when another player used a thing that belongs to this one */
  stranger?: { mine: Changes; theirs: Changes };
}
export interface Crowd { players: number; seconds: number; cost: Record<string, { steps: number; runs: number; side: string; kind?: string; wait?: string }>; traffic: Record<string, { calls: number; bytes: number; class: string }> }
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
    /** what the server's own table held at that moment, where the leaderboard shows a copy of it */ behind?: Record<string, number>; /** came back whole and went down by itself */ fine?: Record<string, boolean> };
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
  /** what every action does, tried by a newcomer with a full purse and then from known states */
  deeds?: Deed[];
  /** what that newcomer had after joining */
  start?: Record<string, number | string | boolean>;
  /** a place in the world that still names its owner after that player left */
  reserved?: { name: string; key: string };
  /** words for money that only this game's controls use */
  purses?: string[];
  /** tables that two newcomers have together */
  shared?: string[];
  /** what a player who bought everything had before leaving and after coming back */
  lost?: { gone: Changes; had: Record<string, Scalar>; has: Record<string, Scalar> };
  /** things of one name in one place of the world, "place|name", during the run */
  census?: { phase: string; at: number; many: Record<string, number> }[];
  /** what three and ninety days away paid */
  away?: { stat: string; three: number; ninety: number };
  /** the same quiet seconds with more and more players */
  crowd?: Crowd[];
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
export type Phase = "play" | "measure" | "wait" | "again" | "twice" | "early" | "second" | "respawn" | "return" | "outage" | "veteran" | "traces" | "comeback" | "deeds" | "away" | "crowd" | "attack" | "cycles" | "close";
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
const tables = ["cost", "slow", "calls", "traffic", "samples", "connections", "waiting", "instances", "hints", "missing", "approx", "lines", "had", "has", "before", "asked", "writes", "changed", "again", "other", "left", "near", "changes", "proof", "first", "other", "base", "later", "poor", "plenty", "second", "high", "varies", "world", "says", "stays", "twice", "back", "mine", "theirs", "start", "fit", "full", "gone", "many", "fine", "holds"];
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
    for (const k of ["deeds", "crowd", "shared", "census", "purses"] as const) if (raw[k] !== undefined && !Array.isArray(raw[k])) delete raw[k];
    if (raw.outage) for (const k of ["writes", "kept"] as const) if (!Array.isArray(raw.outage[k])) raw.outage[k] = [];
    return raw;
  } finally {
    clearTimeout(timer);
    if (stop) signal?.removeEventListener("abort", stop);
    await worker.terminate();
  }
}
