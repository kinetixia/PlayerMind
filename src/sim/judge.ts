// Turn the raw report of a run into problems with a file, a line and a fix.
// Two rules keep this honest. A thread that met something the project doesn't contain can't
// prove anything. And what the simulator only approximates is never called certain.
import { createHash } from "node:crypto";
import { contradictions } from "./deeds.js";
import type { World } from "./place.js";
import type { Frame, Raw } from "./run.js";

export type ProblemKind =
  | "syntax" | "error" | "stuck" | "no-handler" | "store-error" | "data-loss" | "not-saved"
  | "exploit" | "other-player" | "spam" | "receipt-twice" | "receipt-refused" | "no-receipt" | "receipt-lost" | "unsavable" | "locked-out" | "unknown-tag" | "below-zero" | "stale-number" | "stale-text" | "misspelled" | "bad-input" | "leak" | "paid-again" | "left-behind" | "not-saved-close"
  | "wrong-way" | "price-differs" | "exact-price" | "unpaid" | "never-taken" | "amount-differs" | "time-differs" | "never-ends" | "opposite" | "level-ignored" | "too-early" | "over-limit"
  | "still-used" | "one-way" | "not-yours" | "other-name" | "not-owned" | "sell-profit" | "still-reserved" | "away-unlimited"
  | "used-up" | "claims-again" | "shared-data" | "not-kept" | "over-full" | "grows" | "not-shown"
  /** a rule that the creator wrote down, only in playermind */
  | "own-rule";
export interface Place { file: string; line: number; script: string; label?: string }
export interface Problem {
  kind: ProblemKind;
  /** the same problem in another run, also after lines moved */
  key: string;
  title: string;
  /** what happened in the run */
  detail: string;
  fix: string;
  severity: "critical" | "high" | "medium" | "low";
  /** sure: nothing unknown was involved. likely: the script also uses things outside the project. */
  certainty: "sure" | "likely" | "possible";
  side: "client" | "server";
  at?: Place;
  /** from the line that failed to the one that started it */
  trace: Place[];
  count: number;
}

const WHEN: Record<string, string> = {
  start: "when the server starts", join: "when a player joins", play: "while a player tries the game", measure: "while a player stands still",
  wait: "after two minutes in the game", again: "while a player keeps playing", second: "with a second player in the server", respawn: "after the player dies", return: "when the player leaves and comes back",
  outage: "while Roblox's data stores are down", cycles: "when players join and leave", twice: "while a new player tries one thing after the other", veteran: "while a rich player plays", traces: "while a player plays and leaves", comeback: "when the player comes back", early: "when a purchase arrives while the player is loading", deeds: "while a player with a full purse uses everything", away: "when a player comes back after weeks", crowd: "with six players in the server", attack: "when a remote message arrives", close: "when the server shuts down",
};
const names: Record<string, string> = { button: "pressing", text: "typing in", prompt: "using", click: "clicking", touch: "touching", tool: "using", action: "using the action", key: "pressing", chat: "saying", purchase: "buying product", receipt: "buying product" };
const short = (s: string) => s.replace(/^Players\.[^.]+\.(PlayerGui|Backpack|Character)\./, "");
function action(a: string | undefined): string {
  if (!a) return "";
  const i = a.indexOf(" "), kind = a.slice(0, i), name = short(a.slice(i + 1));
  return names[kind] ? `by ${names[kind]} ${name}` : a.startsWith("message to ") ? `by a message to ${short(a.slice(11))}` : "";
}
const at = (place: string | undefined): [string, number] => { const m = /^(.*):(\d+)$/.exec(place ?? ""); return m ? [m[1]!, Number(m[2])] : [place ?? "?", 1]; };
const quote = (n: unknown) => typeof n === "number" ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : String(n);

function childrenOf(world: World, full: string): string[] {
  let list = world.tree;
  for (const n of full.split(".")) {
    const next = list.find((x) => x.n === n);
    if (!next) return [];
    list = next.k ?? [];
  }
  return list.map((x) => x.n);
}
/** One letter too many, too few, wrong or swapped. Names that differ in a number are different things. */
function closest(name: string, all: string[]): string | undefined {
  if (name.length < 4 || all.includes(name)) return undefined;
  const one = (a: string, b: string): boolean => {
    if (a.toLowerCase() === b.toLowerCase()) return true;
    if (a.replace(/\d+/g, "") === b.replace(/\d+/g, "")) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    const x = a.slice(i), y = b.slice(i);
    return x.slice(1) === y || x === y.slice(1) || x.slice(1) === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
  };
  return all.find((x) => x.length >= 4 && one(name, x));
}

export function placeOf(world: World, script: string, line: number, label?: string): Place {
  return { file: world.files.get(script) ?? script, line: Math.max(1, line), script, ...(label ? { label } : {}) };
}

/** What to change, for the messages Luau and Roblox use most. */
function advice(message: string, hint?: string): string {
  if (hint) return `Did you mean ${hint}?`;
  let m;
  if ((m = /attempt to index nil with '?([^'\n]+)'?/.exec(message))) return `The value before .${m[1]} is nil at this moment. Find out why it's missing, or check it before use.`;
  if (/attempt to call a nil value/.test(message)) return "This function doesn't exist here. Check its name, and that it is defined above this line.";
  if (/attempt to perform arithmetic/.test(message)) return "One side of the calculation isn't a number. Give it a starting value, or check it first.";
  if (/attempt to compare/.test(message)) return "The two sides can't be compared. Check that both are numbers.";
  if (/attempt to concatenate/.test(message)) return "One part of the text is missing. Use tostring() or check it first.";
  if ((m = /^(.*?) is not a valid member of (\w+)/.exec(message))) return `Nothing called ${m[1]} is there at this moment. Check the name and where it is created. If it appears later, use WaitForChild. If it can be missing, use FindFirstChild.`;
  if (/Unable to assign property/.test(message)) return "Give the property a value of the right type.";
  if (/Requested module|require/i.test(message)) return "Fix the module first. Every script that requires it fails with it.";
  if (/exhausted allowed execution time/.test(message)) return "This loop never waits. Add task.wait() inside it.";
  return "Read this line with the message above.";
}

const NAMED = /is not a valid member of|Unable to assign property|Unable to create an Instance/;

/** The name of a limit with this value in the script that the place is in: local MAX_UNITS = 8. */
const limitIn = (world: World) => (where: string | undefined, n: number): string | undefined => {
  const text = where && sources(world).get(where.slice(0, where.lastIndexOf(":")));
  for (const line of text || []) {
    const m = /^\s*(?:local\s+)?([\w.]*(?:max|limit|cap(?:acity)?)[\w]*)\s*(?::\s*number\s*)?=\s*(\d+)\s*(?:--.*)?$/i.exec(line);
    if (m && Number(m[2]) === n) return m[1];
  }
  return undefined;
};
/** The limit that carries the name of a number: MAX_ENERGY for Energy. */
const maximumOf = (world: World) => (where: string | undefined, name: string): { name: string; n: number } | undefined => {
  const text = where && sources(world).get(where.slice(0, where.lastIndexOf(":"))), want = name.toLowerCase().replace(/[^a-z]/g, "");
  const found = (text || []).flatMap((line) => {
    const m = /^\s*(?:local\s+)?(\w+)\s*(?::\s*number\s*)?=\s*(\d+)\s*(?:--.*)?$/.exec(line), bare = m?.[1]!.toLowerCase().replace(/[^a-z]/g, "");
    return m && want && (bare === "max" + want || bare === want + "max") ? [{ name: m[1]!, n: Number(m[2]) }] : [];
  });
  return found.length === 1 ? found[0] : undefined;
};
export function judge(raw: Raw, world: World): Problem[] {
  const out: Problem[] = [], early = new Set<string>();
  const text = (script: string) => sources(world).get(script);
  const add = (p: Omit<Problem, "key" | "trace" | "count" | "at"> & { at?: Place; trace?: Place[]; count?: number; id: string; startup?: boolean }) => {
    const { id, startup, ...rest } = p;
    // The words of the line survive edits above it. Its number doesn't.
    const line = p.at && text(p.at.script)?.[p.at.line - 1]?.trim();
    const key = p.kind + ":" + createHash("sha256").update([p.at?.script ?? "", line ?? "", id].join("|")).digest("hex").slice(0, 20);
    if (out.some((x) => x.key === key)) return;
    if (startup) early.add(key);
    out.push({ ...rest, key, trace: p.trace ?? (p.at ? [p.at] : []), count: p.count ?? 1 });
  };
  const place = (where: string | undefined) => { const [script, line] = at(where); return placeOf(world, script, line); };
  const trace = (frames: Frame[]) => frames.map((f) => placeOf(world, f[0], f[1], f[2] || undefined));

  // A module that fails takes every script down that requires it. That is one problem, not many.
  const follows = (m: string) => /Requested module experienced an error while loading/.test(m);
  const dragged = new Set(raw.errors.filter((e) => follows(e.message)).map((e) => e.script ?? e.frames[0]?.[0])).size;
  const cause = raw.errors.some((e) => !follows(e.message) && (e.syntax || e.phase === "start" || e.phase === "join"));
  const spots = new Set(raw.errors.flatMap((e) => e.frames[0] ? [`${e.frames[0][0]}:${e.frames[0][1]}`] : []));
  for (const e of raw.errors) {
    if (cause && follows(e.message)) continue;
    // No line of the game was involved: the simulator itself slipped.
    if (!e.frames.length && !e.from) continue;
    if (/Http requests are not enabled/i.test(e.message)) continue;
    const [f] = e.frames, spot = f ? placeOf(world, f[0], f[1]) : e.from ? place(e.from) : undefined;
    // Roblox puts the place in front of the message. It is shown anyway.
    const message = (f && e.message.startsWith(`${f[0]}:${f[1]}: `) ? e.message.slice(`${f[0]}:${f[1]}: `.length) : e.message).split("\n")[0]!;
    // The same error on its way out of a callback or a module, seen a second time.
    const carried = /^([^:\n]+:\d+): /.exec(message)?.[1];
    if (carried && f && spots.has(carried)) continue;
    const plain = message.replace(/"[^"]*"/g, '"…"').replace(/\d+/g, "#");
    const how = [WHEN[e.phase] ?? "", action(e.action)].filter(Boolean).join(", ");
    const base = { side: e.side, at: spot, trace: trace(e.frames), count: e.count, id: plain };
    if (e.syntax) { add({ ...base, kind: "syntax", title: `The script doesn't compile: ${message}`, detail: `Nothing in this script runs.${dragged ? ` ${dragged} script${dragged === 1 ? " that requires" : "s that require"} a broken module stop${dragged === 1 ? "s" : ""} too.` : ""}`, fix: "Fix this line first.", severity: "critical", certainty: "sure" }); continue; }
    if (e.phase === "outage" && /^502: /.test(message)) {
      add({ ...base, kind: "store-error", title: "A failed data store call stops this script", detail: `It happens ${how}. Everything after this line is skipped for that player.`, fix: "Put the call in pcall, try again a few times, and don't save for a player whose data never loaded.", severity: "medium", certainty: e.hard ? "likely" : "sure" });
      continue;
    }
    const m = /^(.*?) is not a valid member of "?(\w+)/.exec(message);
    // A name that stands in the code is wrong for honest players too. Only a name that came with the message isn't.
    const written = !!m && !!spot && !!text(spot.script)?.[spot.line - 1]?.includes(m[1]!);
    if (e.phase === "attack" && !written) {
      if (!out.some((p) => p.kind === "bad-input" && p.at?.script === spot?.script && p.at?.line === spot?.line)) add({ ...base, kind: "bad-input", title: `A changed message makes the server script fail: ${message}`, detail: `It happens ${how}. The error stops this one message only.`, fix: "Check the type of every value from the client with typeof before using it.", severity: "low", certainty: e.hard ? "possible" : e.far || e.soft ? "likely" : "sure" });
      continue;
    }
    const hint = m ? raw.hints[`${m[1]}|${m[2]}`] : undefined;
    // A wrong name is wrong whatever the script met before, unless this very thread met it.
    const certainty = e.hard ? "possible" : NAMED.test(message) ? (e.far && !hint ? "likely" : "sure") : e.soft || e.far ? "likely" : "sure";
    add({
      ...base, kind: "error", title: message, startup: e.phase === "start",
      detail: `The ${e.side === "client" ? "client" : "server"} script stopped here ${how}.${e.count > 1 ? ` ${e.count} times in one run.` : ""}`,
      fix: advice(message, hint), certainty,
      severity: e.side === "server" || e.phase === "join" || e.phase === "start" ? "high" : "medium",
    });
  }

  for (const s of raw.stuck) {
    const where = short(s.path);
    if (s.invoke) {
      if (s.noHandler) add({ kind: "no-handler", id: where, side: side(s.side), at: place(s.place), title: `${where} never answers`, detail: `The script asks and waits forever, because nothing sets ${s.name === "OnInvoke" ? "OnInvoke" : s.name}.`, fix: `Set ${s.name} before anything calls it.`, severity: "high", certainty: s.hard || raw.missing[s.path] ? "possible" : "sure" });
      continue;
    }
    // A script waiting on a character that is gone waits for nothing the game still needs.
    // While loading fails or takes long, waiting is right: the game may be about to try again or to kick.
    if (["respawn", "attack", "close", "outage", "early"].includes(s.phase)) continue;
    add({ kind: "stuck", id: s.name, side: side(s.side), at: place(s.place), title: `Waits forever for ${s.name}`, detail: `${where} never gets a child called ${s.name}. Nothing after this line runs.`, fix: `Check the name and the place. If ${s.name} is optional, give WaitForChild a time limit and handle nil.`, severity: "high", certainty: s.hard ? "possible" : world.partial ? "likely" : "sure" });
  }

  // One hole is one report, however many buttons send the message.
  const holes = new Map<string, number>(), holeOf = (x: Raw["exploits"][number]) => [x.remote.split("(")[0], /argument \d+/.exec(x.change)?.[0] ?? x.change, !!x.other].join("|");
  for (const x of raw.exploits) holes.set(holeOf(x), (holes.get(holeOf(x)) ?? 0) + 1);
  for (const x of raw.exploits) {
    const remote = short(x.remote), ways = holes.get(holeOf(x)) ?? 0;
    if (!ways) continue;
    holes.set(holeOf(x), 0);
    if (x.other) {
      const [stat, change] = Object.entries(x.other)[0] ?? ["", [0, 0]];
      add({ kind: "other-player", id: remote, side: "server", at: place(x.at), title: `A player can change ${label(stat)} of another player through ${remote}`, detail: `A message that named another player changed that player's ${label(stat)} from ${quote(change[0])} to ${quote(change[1])}.`, fix: "Use the player that Roblox passes to the handler. Take another player as a value only where the game means it, and check it.", severity: "medium", certainty: "likely" });
      continue;
    }
    add({
      kind: "exploit", id: `${remote} ${x.stat}`, side: "server", at: place(x.at),
      title: `Any player can give themselves ${label(x.stat!)} through ${remote}`,
      detail: `${x.real ? "The game's own message" : "A message"} with ${x.change} changed ${label(x.stat!)} from ${quote(x.from)} to ${quote(x.to)}.${x.usual ? ` The honest message changes it by ${quote(x.usual)}.` : ""}${ways > 1 ? ` The same value works in ${ways - 1} more way${ways === 2 ? "" : "s"}.` : ""}`,
      fix: "Work the amount out on the server. Treat what the client sends only as a wish, and check its type, range and price.",
      severity: "critical", certainty: "sure",
    });
  }
  // What is refused without money isn't free, even when a prize is higher than the price.
  const priced = new Set((raw.deeds ?? []).filter((d) => d.needs || Object.values(d.base ?? {}).some((c) => typeof c.from === "number" && typeof c.to === "number" && c.to < c.from)).flatMap((d) => d.asks ?? []));
  for (const x of raw.spam) if (!priced.has(x.remote)) add({ kind: "spam", id: `${x.remote} ${x.stat}`, side: "server", at: place(x.at), title: `${short(x.remote)} pays for every message, however fast they come`, detail: `One message gave ${quote(x.one)} ${label(x.stat)}. Thirty at once gave ${quote(x.thirty)}.`, fix: "Remember when each player was last paid with os.clock() and ignore messages that come too soon.", severity: "medium", certainty: "sure" });

  // Something the project doesn't have can still be in the place. A neighbour with almost the same name makes that unlikely.
  for (const [full, where] of Object.entries(raw.missing)) {
    const cut = full.lastIndexOf("."), name = full.slice(cut + 1), twin = cut > 0 ? closest(name, [...childrenOf(world, full.slice(0, cut)), ...(Array.isArray(raw.near?.[full]) ? raw.near[full]! : [])]) : undefined;
    if (twin) add({ kind: "misspelled", id: full, side: /^Starter|^ReplicatedFirst/.test(where) ? "client" : "server", at: place(where), title: `${full.slice(0, cut)} has no ${name}, but it has ${twin}`, detail: `The script asks for ${name}. Only ${twin} is there. If ${name} doesn't exist in the place either, the script stops at this line.`, fix: `Write ${twin}, if that is what was meant.`, severity: "medium", certainty: "likely" });
  }

  // The player only did what the game offers, so a balance below zero means that nobody asked for the money.
  for (const a of raw.actions) if (a.kind !== "receipt") for (const [stat, [from, to]] of Object.entries(a.changed ?? {}))
    if (from >= 0 && to < 0 && owned(stat) && !out.some((p) => p.kind === "below-zero")) add({ kind: "below-zero", id: stat, side: "server", at: place(a.at), title: `${label(stat)} falls below zero, so the player gets something without paying`, detail: `The player had ${quote(from)} ${label(stat)}, used ${short(a.name)}, and had ${quote(to)} afterwards. Nothing was cheated.`, fix: "On the server, compare the balance with the price first and stop when it isn't enough.", severity: "high", certainty: "likely" });

  for (const [stat, x] of Object.entries(raw.stale ?? {})) add({ kind: "stale-number", id: stat, side: "server", at: place(x.action.at), title: stat.startsWith("@") ? `The attribute ${stat.slice(1)} keeps an old amount` : `The leaderboard shows an old amount of ${label(stat)}`, detail: `After the player used ${short(x.action.name)}, the server had ${quote(x.real)} ${label(stat)} for the player and ${stat.startsWith("@") ? "the attribute" : "the leaderboard"} still showed ${quote(x.shown)}. It stayed wrong for more than ten seconds.`, fix: `Set ${stat.startsWith("@") ? "the attribute" : "leaderstats"} in the function that changes the amount, so that no place can forget it.`, severity: "medium", certainty: "likely" });
  for (const x of raw.texts ?? []) add({ kind: "stale-text", id: x.stat, side: "client", at: place(x.at), title: `The screen says "${x.text}", but the player has ${quote(x.real)}`, detail: `The player came back, and seconds later ${short(x.name)} still showed "${x.text}". The text is probably set only when the amount changes.`, fix: "Set the text once when the script starts, with the amount the player has then, and after that at every change.", severity: "medium", certainty: "likely" });

  for (const a of raw.actions) if (a.kind === "receipt") {
    const granted = /PurchaseGranted/.test(a.answer ?? "");
    if (a.changed && !granted) add({ kind: "receipt-refused", id: a.name, side: "server", at: place(a.at), title: `Product ${a.name} is given again at every visit`, detail: `ProcessReceipt gave the item but answered ${a.answer === "nil" ? "nothing" : a.answer}. Roblox then repeats the purchase.`, fix: "Return Enum.ProductPurchaseDecision.PurchaseGranted after the item was given and saved.", severity: "high", certainty: "sure" });
    else if (a.changed && a.again) add({ kind: "receipt-twice", id: a.name, side: "server", at: place(a.at), title: `The same purchase of product ${a.name} pays twice`, detail: "ProcessReceipt was called twice with one PurchaseId, as Roblox does after a server crash. The player got the item both times.", fix: "Save the PurchaseId with the player's data and answer PurchaseGranted without giving the item when it is already there.", severity: "medium", certainty: "sure" });
  }
  if (raw.noReceipt) add({ kind: "no-receipt", id: "", side: "server", at: place(raw.noReceipt), title: "Players can pay for a product and get nothing", detail: "The game offers a developer product, but no script set MarketplaceService.ProcessReceipt during the run.", fix: "Set ProcessReceipt in one server script and give the item there.", severity: "high", certainty: Object.keys(raw.missing).length || world.partial ? "possible" : "likely" });

  if (raw.unsavable) {
    const what = /Cannot store (.+?) in data store/.exec(raw.unsavable.why)?.[1] ?? "a value";
    add({ kind: "unsavable", id: what, side: "server", at: place(raw.unsavable.at), title: `This save fails every time: ${what} can't be stored`, detail: `The game tried to save a table that holds ${what === "Dictionary" ? "a table with keys that are neither text nor numbers" : what}. ${raw.unsavable.store} refuses the whole save, so the player's progress is lost.`, fix: "Save only numbers, texts, true or false and plain tables of them. Keep players, parts, positions and other objects in a table of their own.", severity: "critical", certainty: "sure" });
  }
  for (const x of raw.paid) {
    const what = short(x.name), how = action(`${x.how} ${x.after}`).replace(/^by /, "");
    add({ kind: "paid-again", id: x.stat, side: "server", at: place(x.at), title: `${what} pays again and again for the same thing`, detail: `A new player got nothing from ${what}. After ${how || short(x.after)} it paid ${quote(x.amount)} ${label(x.stat)}, and then the same amount three more times, although the player did nothing in between.${x.grows ? " Doing it once more made the payment bigger, so it pays for what the player brings and never takes it." : ""}`, fix: `Take away what was paid for on the server, together with the payment: empty the bag, remove the item or mark the reward as taken.${x.grows ? "" : " If it is meant to pay every time, ignore this."}`, severity: x.grows ? "high" : "medium", certainty: "likely" });
  }
  for (const [key, n] of Object.entries(raw.left ?? {})) add({ kind: "left-behind", id: "", side: "server", at: place(key), title: "What a player made stays in the world after the player leaves", detail: `Two minutes after the player left, ${n} ${n === 1 ? "object" : "objects"} made here ${n === 1 ? "was" : "were"} still there, and the server still kept the player in a table or a connection.`, fix: "In Players.PlayerRemoving, destroy what belongs to the player and remove the player from every table. If these objects are meant to stay, keep the UserId instead of the player.", severity: "medium", certainty: "likely" });
  const end = raw.closed, kept = raw.back?.leaving;
  if (end && !end.saved && kept && !Object.keys(raw.missing).length) add({ kind: "not-saved-close", id: "", side: "server", at: end.at ? place(end.at) : undefined, title: `${label(end.stat)} earned since the last save is lost when the server shuts down`, detail: end.handlers ? `The player's save starts when the player leaves, but BindToClose was done after ${quote(Math.round(end.waited * 10) / 10)} seconds and no save of this player had finished by then.` : "The player's save starts when the player leaves. Nothing makes a closing server wait for it, because no script uses game:BindToClose.", fix: "In game:BindToClose, save every player and wait until the saves are done, for 30 seconds at most.", severity: "high", certainty: "likely" });
  if (raw.early) add({ kind: "receipt-lost", id: raw.early.name, side: "server", at: place(raw.early.at), title: `Product ${raw.early.name} can be paid for and never given`, detail: "The purchase arrived right after the player joined, before their data was loaded. ProcessReceipt answered PurchaseGranted, but the player got nothing, and Roblox doesn't ask again.", fix: "Return Enum.ProductPurchaseDecision.NotProcessedYet while the player or their data isn't there. Roblox then repeats the purchase at the next visit.", severity: "high", certainty: "sure" });
  if (raw.locked) add({ kind: "locked-out", id: "", side: "server", at: raw.locked === "?" ? undefined : place(raw.locked), title: "A player who leaves and comes back is kicked", detail: "The data stores worked the whole time. The player left, joined again a few seconds later and was kicked.", fix: "If the save has a lock, give it back in the last save when the player leaves, and clear it completely.", severity: "high", certainty: Object.keys(raw.missing).length ? "likely" : "sure" } as Parameters<typeof add>[0]);
  if (raw.tags && !world.partial) for (const [tag, where] of Object.entries(raw.tags.asked)) {
    if (raw.tags.present.includes(tag)) continue;
    const near = raw.tags.present.find((t) => !(t in raw.tags!.asked) && close(t, tag));
    if (near) add({ kind: "unknown-tag", id: tag, side: "server", at: place(where), title: `Nothing in the game has the tag ${tag}`, detail: `The place has objects tagged ${near}, and no script asks for that tag. Everything this code does for tagged objects never happens.`, fix: `Did you mean ${near}?`, severity: "high", certainty: "likely" });
  }

  if (raw.outage) for (const l of wiped(raw.outage)) {
    const p = l.proof;
    add({
      kind: "data-loss", id: l.store, side: "server", at: place(l.at),
      title: p ? "A data store failure wipes the player's progress" : "A data store failure loses part of the saved data",
      detail: `The player joined while loading failed and left again. After that ${l.store} held ${l.what}. `
        + (p ? `At the next visit the player had ${quote(p.has)} ${label(p.stat)} instead of ${quote(p.had)}.`
          : l.shown ? `At the next visit ${label(l.shown)} was still there, so check whether this part matters.` : "The game shows the player no number to compare, so check whether this part matters."),
      fix: "Mark a player as loaded only after loading worked, and don't save for anyone else.",
      severity: p || !l.shown ? "critical" : "high", certainty: p && !l.hard ? "sure" : "likely",
    });
  }
  const whole = raw.back;
  // A leaderboard that was behind the real number says nothing about what was saved.
  const known = (m: Record<string, number>) => Object.fromEntries(Object.entries(m).filter(([k]) => whole?.behind?.[k] === undefined || whole.behind[k] === whole.before[k]));
  const b = whole && { ...whole, before: known(whole.before), had: known(whole.had) };
  if (b?.stores) {
    const late = !(b.leaving ?? b.saved), fix = "Save in Players.PlayerRemoving and in game:BindToClose.", missing = Object.keys(raw.missing).length;
    // What the player really earned counts more than what the simulator put there. An older amount that
    // comes back is proof. A number that starts at zero again can also belong to one round only.
    // Money of one round starts over too, and a timer that pays right after joining makes it look like an
    // old amount. So the amount has to be in the save, unless the save is packed and can't be read.
    const fell = Object.keys(b.before).filter((k) => owned(k) && !b.fine?.[k] && b.has[k] !== undefined && b.before[k]! > b.has[k]!);
    const proof = (k: string) => b.proof?.[k] === true;
    const saved = (k: string) => proof(k) || b.clear === false && k.startsWith("leaderstats.") && b.has[k]! > 0 && b.has[k] !== raw.fresh?.[k];
    const older = fell.find(proof) ?? fell.find(saved), k = older ?? (late && !b.saved ? fell.find((x) => x.startsWith("leaderstats.")) : undefined);
    // Money that was spent since the last save comes back too: the amount is an old one, only higher.
    const stale = late && !k ? Object.keys(b.before).find((x) => x.startsWith("leaderstats.") && b.has[x] !== b.before[x] && saved(x) && b.had[x]! - b.has[x]! >= 4000) : undefined;
    if (k) add({ kind: "not-saved", id: "", side: "server", title: `${label(k)} earned since the last save is lost when a player leaves`, detail: `The player left with ${quote(b.before[k])} ${label(k)} and came back with ${quote(b.has[k])}. ${late ? "Nothing was saved when the player left." : "The save at leaving didn't hold the newest amount."}`, fix, severity: "critical", certainty: missing ? "possible" : older && proof(older) ? "sure" : "likely" });
    else if (stale) add({ kind: "not-saved", id: "", side: "server", title: `What happened to ${label(stale)} since the last save is lost when a player leaves`, detail: `The player left with ${quote(b.before[stale])} ${label(stale)} and came back with ${quote(b.has[stale])}, an amount from an earlier save. Nothing was saved when the player left.`, fix, severity: "critical", certainty: missing ? "possible" : "likely" });
    // A save of the minute that comes later belongs to somebody else: this player is gone.
    else if (late) {
      const gone = Object.keys(b.had).filter((k) => (k.startsWith("leaderstats.") || b.ever > 0 && b.proof?.[k]) && b.had[k]! - (b.has[k] ?? 0) >= 4000);
      const changedByPlay = raw.actions.some((a) => a.changed && gone.some((k) => a.changed![k]));
      if (gone.length) add({ kind: "not-saved", id: "", side: "server", title: `${gone.map(label).join(" and ")} ${gone.length > 1 ? "are" : "is"} lost when a player leaves`, detail: `The player left with ${quote(b.had[gone[0]!])} ${label(gone[0]!)} and came back with ${quote(b.has[gone[0]!] ?? 0)}. The game opened a data store, but nothing was saved when the player left.`, fix, severity: "critical", certainty: b.ever === 0 && changedByPlay && !missing ? "sure" : gone.some((k) => b.proof?.[k]) && !missing ? "likely" : "possible" });
    }
  }

  for (const [set, word, per] of [["respawn", "respawn", "each time a player dies"], ["visit", "visit", "for every player who came and left"]] as const) {
    const s = raw.snapshots.filter((x) => x.name.startsWith(set + " ") || x.name === `quiet ${word}s` || x.name === `before ${word}s`);
    if (s.length < 5) continue;
    for (const what of ["connections", "waiting", "instances"] as const) {
      for (const key of Object.keys(s.at(-1)![what])) {
        const n = s.map((x) => x[what][key] ?? 0), [quiet, before] = n;
        const steps = n.slice(2).map((v, i) => v - n[i + 1]!);
        // The first round may still be catching up. After that it has to grow every time.
        if (before! > quiet! || steps.slice(1).some((d) => d < 1)) continue;
        const bar = key.indexOf("|"), from = n[1]!, to = n.at(-1)!;
        const more = Math.round((to - from) / steps.length * 10) / 10;
        const noun = what === "connections" ? "event connection" : what === "waiting" ? "running loop or waiting thread" : "instance";
        const nouns = noun === "running loop or waiting thread" ? "running loops or waiting threads" : noun + "s";
        add({ kind: "leak", id: what + " " + word, side: side(key.slice(0, bar)), at: place(key.slice(bar + 1)), title: `${more} more ${more === 1 ? noun : nouns} stay${more === 1 ? "s" : ""} behind ${per}`, detail: `${from} before, ${to} after ${steps.length} ${word}s. The server gets slower the longer it runs.`.replace("The server", key.startsWith("client") ? "The player's game" : "The server"),
          fix: what === "connections" ? "Keep the connection and disconnect it when the character or player goes, or connect once outside this event." : what === "waiting" ? "Let the loop end when its character or player is gone, for example while character.Parent do." : "Destroy what was made for the character or player when it goes.",
          severity: what === "instances" ? "low" : "medium", certainty: "sure" });
      }
    }
  }
  // What stays after every single round of playing. A game may build on purpose, so this is never certain.
  // Something with a pause of its own happens in every second or third round only.
  const rounds = raw.snapshots.filter((x) => x.name.startsWith("round "));
  // A model has many parts, made on many lines. The first line stands for all of them.
  const grown = new Set<string>();
  if (rounds.length >= 5) for (const what of ["connections", "waiting", "instances"] as const) for (const key of Object.keys(rounds.at(-1)![what])) {
    const n = rounds.map((x) => x[what][key] ?? 0), steps = n.slice(1).map((v, i) => v - n[i]!);
    const grew = steps.filter((d) => d > 0).length, more = Math.round((n.at(-1)! - n[0]!) / grew * 10) / 10;
    if (grew < 3 || steps.some((d) => d < 0) || steps.slice(-3).every((d) => !d) || more < (what === "instances" ? 5 : 1)) continue;
    const noun = { connections: "event connections", waiting: "running loops or waiting threads", instances: "instances" }[what], bar = key.indexOf("|"), spot = place(key.slice(bar + 1));
    if (out.some((p) => p.kind === "leak" && p.at?.file === spot.file && p.at.line === spot.line)) continue;
    const same = [what, spot.file, ...n].join("|");
    if (what === "instances" && grown.has(same)) continue;
    grown.add(same);
    add({ kind: "leak", id: what + " round", side: side(key.slice(0, bar)), at: spot, title: `${more} more ${noun} stay behind each time the player does the same things again`, detail: `${n.join(", ")} after ${n.length} rounds of playing. ${key.startsWith("client") ? "The player's game" : "The server"} gets slower the longer it runs.`,
      fix: what === "instances" ? "Destroy what is no longer needed, for example with Debris:AddItem, or use the old ones again. If the game builds these on purpose, set a limit." : what === "waiting" ? "Let the loop end when its job is done." : "Disconnect the connection when its job is done, or connect once outside this function.", severity: more >= 20 || what !== "instances" ? "medium" : "low", certainty: "likely" });
  }
  const absent = Object.keys(raw.missing).length;
  for (const { where, ...p } of contradictions(raw, closest, limitIn(world), maximumOf(world))) {
    // Two reports about one cause: the run that got below zero, and the experiment that shows why.
    if (p.kind === "wrong-way" || p.kind === "unpaid") for (const x of out.filter((x) => x.kind === "below-zero" && (!p.paid || x.title.toLowerCase().startsWith(p.paid.toLowerCase() + " ")))) out.splice(out.indexOf(x), 1);
    if (p.kind === "below-zero") for (const x of out.filter((x) => x.kind === "below-zero" && x.title.startsWith(p.id + " "))) out.splice(out.indexOf(x), 1);
    const { paid: _, ...rest } = p;
    add({ ...rest, side: "server", ...(where ? { at: place(where) } : {}), certainty: absent && p.certainty === "sure" ? "likely" : p.certainty });
  }
  // When a server script fell over at the start, everything that waits for it is a result, not a cause.
  if (out.some((p) => p.side === "server" && p.certainty === "sure" && (p.kind === "syntax" || p.kind === "error" && early.has(p.key)))) for (const p of out) if (["stuck", "no-handler", "not-saved", "no-receipt"].includes(p.kind)) {
    if (p.certainty === "sure") p.certainty = "likely";
    p.detail += " A server script failed earlier, so this may only be a result.";
  }
  const rank = { critical: 0, high: 1, medium: 2, low: 3 }, trust = { sure: 0, likely: 1, possible: 2 };
  return out.sort((x, y) => trust[x.certainty] - trust[y.certainty] || rank[x.severity] - rank[y.severity] || x.key.localeCompare(y.key));
}

/** At most two letters apart, and not a short word. */
function close(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 2 || Math.min(a.length, b.length) < 4 || a.length > 60 || b.length > 60) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) row = row.reduce<number[]>((r, _, j) => [...r, j ? Math.min(r[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1]!.toLowerCase() === b[j - 1]!.toLowerCase() ? 0 : 1)) : i], []);
  return row.at(-1)! <= 2;
}
const side = (s: string) => s === "client" ? "client" as const : "server" as const;
const label = (stat: string) => stat.startsWith("~") ? stat.slice(1).split(".").reverse().find((x) => /[a-z]/i.test(x)) ?? stat.slice(1) : stat.replace(/^leaderstats\./, "").replace(/^@/, "the attribute ");
/** What the player collects: shown in the list of players, or a number that the server keeps for the player. */
const owned = (stat: string) => /^(?:leaderstats\.|~)/.test(stat);
const cache = new WeakMap<World, Map<string, string[]>>();
/** The lines of every script, by its path in the game. */
export function sources(world: World): Map<string, string[]> {
  let map = cache.get(world);
  if (!map) {
    map = new Map();
    const walk = (list: World["tree"]) => { for (const n of list) { if (n.s) map!.set(n.s.path, n.s.text.split(/\r?\n/)); if (n.k) walk(n.k); } };
    walk(world.tree);
    cache.set(world, map);
  }
  return map;
}
interface Loss { path: string[]; from?: number; to?: number; what: string }
/** Every part of the saved data that is gone or fell below half. */
function losses(old: unknown, value: unknown, path: string[] = []): Loss[] {
  const name = path.length ? path.join(".") + " " : "";
  if (typeof old === "number") {
    const to = typeof value === "number" ? value : value === undefined || value === null ? 0 : undefined;
    return to !== undefined && old > 0 && to < old / 2 ? [{ path, from: old, to, what: `${name}${quote(to)} instead of ${quote(old)}` }] : [];
  }
  if (!old || typeof old !== "object" || path.length > 4 || !Object.keys(old).length) return [];
  const empty = value === undefined || value === null || typeof value === "object" && !Object.keys(value).length;
  if (!empty && typeof value !== "object") return [];
  const inside = Object.entries(old).flatMap(([k, v]) => losses(v, (value as Record<string, unknown> | undefined)?.[k], Array.isArray(old) ? path : [...path, k]));
  return empty ? [{ path, what: name ? `${name}empty` : "nothing for this player" }, ...inside] : inside;
}
/**
 * Saved data that a data store failure cost the player. A save changes more than progress: it gives
 * back a lock or marks the player as offline. So a loss counts only when the same visit without the
 * failure keeps the data, and it is proven only when the player has less at the next visit.
 */
function wiped(o: NonNullable<Raw["outage"]>) {
  const stats = Object.keys(o.had).filter((k) => o.had[k]! > 0 && o.has[k] !== undefined);
  const fell = (k: string) => o.has[k]! < o.had[k]! / 2;
  const shown = stats.find((k) => !fell(k));
  return o.kept.flatMap((x) => {
    const writes = o.writes.filter((w) => w.store === x.store && w.key === x.key).reverse();
    const rows = losses(x.old, x.value).map((l) => {
      const leaf = l.path.at(-1)?.toLowerCase();
      // The number a player sees and the saved one share a name, or a value too large for chance.
      const same = stats.filter((k) => leaf && k.split(/[.@]/).at(-1)!.toLowerCase() === leaf
        || l.from !== undefined && (!leaf || l.from >= 100) && Math.abs(l.from - o.had[k]!) <= l.from * 0.1);
      return { ...l, same, stat: same.find(fell) };
    });
    const proven = rows.find((l) => l.stat), whole = rows[0]?.from === undefined && !rows[0]?.path.length;
    // When every number inside is still there for the player, the game has another copy of it.
    const open = rows.filter((l) => l.from !== undefined ? !l.same.length : !rows.some((r) => r.from !== undefined && r.path.length > l.path.length && l.path.every((p, i) => p === r.path[i])));
    const l = proven ?? open[0];
    if (!l) return [];
    const at = writes.find((w) => losses(w.old, w.value).some((r) => r.path.join(".") === l.path.join(".")))?.at ?? x.at ?? writes[0]?.at;
    if (!at) return [];
    return [{ store: x.store, at, what: whole ? rows[0]!.what : l.what, shown, hard: writes.some((w) => w.hard),
      proof: proven && { stat: proven.stat!, had: o.had[proven.stat!]!, has: o.has[proven.stat!]! } }];
  });
}
