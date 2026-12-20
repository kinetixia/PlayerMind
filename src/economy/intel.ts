// Economy intelligence (execution level B): arithmetic on the values read from
// the game's config, under assumptions every result repeats. It answers the
// questions a designer asks before shipping a balance change: how long does each
// upgrade take, which upgrades pay back, which ones are useless, does one way of
// buying beat all others, can a player loop currency, what do drop odds cost,
// and how much slower is free-to-play. It never observes real players.

import type { EconomyModel, EconomyItem, Finding, Profile, SourceRef } from "../types.js";
import { shortId } from "../util/hash.js";
import { sanitizeModel, nextMultiplier, multiplierNote } from "./simulate.js";

export const INTEL_ASSUMPTIONS = [
  "Income is constant: rewardPerAction x actionsPerMinute / 60 plus passive income per second, from the profile's pace.",
  "Income items add their income per second as soon as they're bought.",
  "Items without an effect next to their price are treated as unlocks: they cost money and change nothing in the model.",
  "Robux items are kept out of the in-game timeline; free-to-play means none of them.",
  "Drop chances are normalised within their table (weights or percentages both work).",
];

export interface ItemValue {
  name: string;
  path: string;
  cost: number;
  effect: EconomyItem["effect"] | null;
  /** extra currency per second once bought, when bought in shop order */
  gainPerSecond: number | null;
  /** seconds of play for the item to earn back its own price */
  paybackSeconds: number | null;
  /** why it adds nothing in the model, when it doesn't */
  useless?: string;
  /** a cheaper or equal item that does at least as much */
  dominatedBy?: string;
  source: SourceRef;
}

export interface StrategyResult {
  id: "shop-order" | "best-payback";
  label: string;
  /** seconds until every item with an effect is owned, or null if not reached in the horizon */
  secondsToAllUpgrades: number | null;
  itemsInSession: number;
  incomeAtSessionEnd: number;
  order: string[];
}

export interface ProfileEconomy {
  profileId: string;
  incomePerSecond: number;
  sessionSeconds: number;
  strategies: StrategyResult[];
  /** the last item bought in shop order, and when: if it's early in the session, content runs out */
  allItemsAt: number | null;
}

export interface OddsResult {
  group: string;
  total: number;
  scale: "percent" | "fraction" | "weights";
  opens: { p50: number; p90: number; p95: number };
  session: { profileId: string; opens: number; chance: number }[];
  rarest: { name: string; chance: number; expectedOpens: number };
  price?: number;
  /** expected currency and play time to get the rarest entry, per profile */
  expected?: { currency: number; secondsByProfile: Record<string, number> };
  source: SourceRef;
}

export interface EconomyIntel {
  currency?: string;
  items: ItemValue[];
  profiles: ProfileEconomy[];
  loops: { name: string; cost: number; sell: number; source: SourceRef }[];
  odds: OddsResult[];
  paid: { name: string; robux: number; effect?: EconomyItem["effect"]; source: SourceRef }[];
  /** free-to-play vs a paid multiplier, per profile: seconds to own every in-game upgrade */
  freeVsPaid: { pass: string; robux: number; multiplier: number; byProfile: { profileId: string; free: number | null; paid: number | null }[] } | null;
  multiplierMode: NonNullable<EconomyModel["multiplierMode"]>;
  multiplierEvidence?: EconomyModel["multiplierEvidence"];
  assumptions: string[];
  notes: string[];
  /** how sure the config extraction is (from the economy model) */
  confidence?: EconomyModel["confidence"];
}

const round = (n: number) => Math.round(n * 100) / 100;

interface SimOpts {
  apm: number;
  horizon: number;
  session: number;
  /** a multiplier owned from the start (a paid pass) */
  baseMultiplier?: number;
  order: "shop" | "payback";
}

/** Walk one buying strategy; returns when each item was bought. */
function walk(model: EconomyModel, o: SimOpts): { bought: { item: EconomyItem; at: number }[]; incomeAt: (t: number) => number } {
  const reward = model.rewardPerAction && model.rewardPerAction > 0 ? model.rewardPerAction : 0;
  const active = reward && o.apm ? (reward * o.apm) / 60 : 0;
  const passive = model.passiveIncomePerSecond && model.passiveIncomePerSecond > 0 ? model.passiveIncomePerSecond : 0;
  let mult = Math.max(1, o.baseMultiplier ?? 1);
  let extra = 0;
  let t = 0;
  let balance = model.startingAmount;
  // Shop order is already known. Avoid moving the entire array after each purchase.
  const left = o.order === "payback" ? [...model.items] : null;
  let cursor = 0;
  const bought: { item: EconomyItem; at: number }[] = [];
  const changes: { at: number; income: number }[] = [{ at: 0, income: active * mult + passive }];
  const gainOf = (it: EconomyItem): number => {
    const fx = it.effect;
    if (!fx || !(fx.value > 0)) return 0;
    if (fx.kind === "multiplier") return active * (nextMultiplier(mult, fx.value, model.multiplierMode) - mult);
    return fx.value;
  };
  while (cursor < model.items.length && t <= o.horizon) {
    let idx = 0;
    if (left) {
      // the best gain per price first; items that change nothing wait until the end, cheapest first
      let best = 0;
      for (let i = 0; i < left.length; i++) {
        const score = gainOf(left[i]!) / Math.max(left[i]!.cost, 1e-9);
        if (score > best) {
          best = score;
          idx = i;
        }
      }
    }
    const it = left ? left.splice(idx, 1)[0]! : model.items[cursor]!;
    cursor++;
    const income = active * mult + passive + extra;
    if (!Number.isFinite(income) || (income <= 0 && balance < it.cost)) break;
    if (balance < it.cost) t += (it.cost - balance) / income;
    if (t > o.horizon) break;
    balance = Math.max(balance, it.cost) - it.cost;
    const fx = it.effect;
    if (fx && fx.value > 0) {
      if (fx.kind === "multiplier") mult = nextMultiplier(mult, fx.value, model.multiplierMode);
      else if (fx.kind === "income") extra += fx.value;
    }
    bought.push({ item: it, at: t });
    changes.push({ at: t, income: active * mult + passive + extra });
  }
  const incomeAt = (time: number) => {
    let v = changes[0]!.income;
    for (const c of changes) if (c.at <= time) v = c.income;
    return v;
  };
  return { bought, incomeAt };
}

export function economyIntel(input: EconomyModel, profiles: Profile[]): EconomyIntel {
  const { model, ignored } = sanitizeModel(input);
  const notes = [...ignored];
  const reward = model.rewardPerAction && model.rewardPerAction > 0 ? model.rewardPerAction : 0;
  const passive = model.passiveIncomePerSecond && model.passiveIncomePerSecond > 0 ? model.passiveIncomePerSecond : 0;
  if (!reward && !passive) notes.push("No base income found. Check the starting balance and any starter income items.");

  // --- value of each item, at a reference pace (the progression profile, or the first one) ---
  const ref = profiles.find((p) => p.id === "progression") ?? profiles[0];
  const refActive = ref && reward ? (reward * ref.params.actionsPerMinute) / 60 : 0;
  const items: ItemValue[] = [];
  let mult = 1;
  for (const it of model.items) {
    const fx = it.effect ?? null;
    let gain: number | null = null;
    let useless: string | undefined;
    if (fx && fx.value > 0) {
      if (fx.kind === "multiplier") {
        const next = nextMultiplier(mult, fx.value, model.multiplierMode);
        if (next === mult) useless = `its x${fx.value} multiplier is not higher than the x${mult} from a cheaper item, and multipliers are assumed not to stack`;
        gain = refActive * (next - mult);
        mult = next;
      } else gain = fx.value;
    }
    items.push({
      name: it.name,
      path: it.path,
      cost: it.cost,
      effect: fx,
      gainPerSecond: gain === null ? null : round(gain),
      paybackSeconds: gain && gain > 0 ? round(it.cost / gain) : null,
      ...(useless ? { useless } : {}),
      source: it.source,
    });
  }
  // Candidates arrive in increasing cost, strongest first on ties. The best
  // two distinct names suffice because a level cannot dominate its own name.
  const incomeItems = items.filter((it) => it.effect?.kind === "income")
    .sort((a, b) => a.cost - b.cost || b.effect!.value - a.effect!.value);
  let best: ItemValue | undefined;
  let runnerUp: ItemValue | undefined;
  for (const a of incomeItems) {
    const value = a.effect!.value;
    const candidate = best?.name === a.name ? runnerUp : best;
    if (candidate && candidate.effect!.value >= value && (candidate.cost < a.cost || candidate.effect!.value > value)) {
      a.dominatedBy = candidate.name;
    }
    if (!best || value > best.effect!.value) {
      if (best?.name !== a.name) runnerUp = best;
      best = a;
    } else if (a.name !== best.name && (!runnerUp || value > runnerUp.effect!.value)) {
      runnerUp = a;
    }
  }

  // With only flat income, the payback ranking is constant across purchases
  // and profiles. Stable sorting preserves shop order for equal ratios.
  const score = (i: EconomyItem) => Math.max(0, i.effect?.value ?? 0) / Math.max(i.cost, 1e-9);
  const fixedOrder = model.items.some((i) => i.effect?.kind === "multiplier") ? null
    : { ...model, items: [...model.items].sort((a, b) => score(b) - score(a)) };
  const effectItems = model.items.filter((i) => i.effect && i.effect.value > 0).length;

  // --- strategies per profile ---
  const out: ProfileEconomy[] = [];
  for (const p of profiles) {
    const session = p.params.sessionMinutes * 60;
    const horizon = Math.max(session * 50, 3600);
    const apm = Math.max(0, p.params.actionsPerMinute);
    const income = (reward * apm) / 60 + passive;
    if (!model.items.length || (!(income > 0) && model.startingAmount < model.items[0]!.cost)) continue;
    const strategies: StrategyResult[] = [];
    const shop = walk(model, { apm, horizon, session, order: "shop" });
    for (const order of ["shop", "payback"] as const) {
      const w = order === "shop" ? shop : fixedOrder
        ? walk(fixedOrder, { apm, horizon, session, order: "shop" })
        : walk(model, { apm, horizon, session, order });
      const upgradesOwned = w.bought.filter((b) => b.item.effect && b.item.effect.value > 0);
      strategies.push({
        id: order === "shop" ? "shop-order" : "best-payback",
        label: order === "shop" ? "Cheapest first (shop order)" : "Best payback first",
        secondsToAllUpgrades: effectItems && upgradesOwned.length === effectItems ? round(upgradesOwned.at(-1)!.at) : null,
        itemsInSession: w.bought.filter((b) => b.at <= session).length,
        incomeAtSessionEnd: round(w.incomeAt(session)),
        order: w.bought.slice(0, 12).map((b) => b.item.name),
      });
    }
    out.push({
      profileId: p.id,
      incomePerSecond: round(income),
      sessionSeconds: session,
      strategies,
      allItemsAt: shop.bought.length === model.items.length ? round(shop.bought.at(-1)!.at) : null,
    });
  }

  // --- loops: buy for less than it sells for ---
  const loops = (input.extras?.sells ?? []).filter((s) => s.cost !== undefined && s.cost > 0 && s.sell >= s.cost).map((s) => ({ name: s.name, cost: s.cost!, sell: s.sell, source: s.source }));

  // --- drop odds ---
  const odds: OddsResult[] = [];
  for (const g of input.extras?.odds ?? []) {
    const entries = g.entries.filter((e) => Number.isFinite(e.weight) && e.weight > 0);
    if (entries.length < 2) continue;
    const total = entries.reduce((a, e) => a + e.weight, 0);
    const scale: OddsResult["scale"] = Math.abs(total - 100) < 0.5 ? "percent" : Math.abs(total - 1) < 0.005 ? "fraction" : "weights";
    const rare = entries.reduce((a, e) => (e.weight < a.weight ? e : a));
    const chance = rare.weight / total;
    // Independent draws with replacement. Keep tiny probabilities at full precision.
    const logMiss = Math.log1p(-chance);
    const quantile = (p: number) => Math.max(1, Math.ceil(Math.log1p(-p) / logMiss));
    if (!Number.isFinite(total) || !Number.isSafeInteger(quantile(0.95))) {
      notes.push(`${g.group} is outside the numeric range for reliable opening counts.`);
      continue;
    }
    const r: OddsResult = {
      group: g.group, total, scale, rarest: { name: rare.name, chance, expectedOpens: round(1 / chance) }, source: g.source,
      opens: { p50: quantile(0.5), p90: quantile(0.9), p95: quantile(0.95) }, session: [],
    };
    if (g.price !== undefined && g.price > 0) {
      r.price = g.price;
      const currency = g.price / chance;
      const secondsByProfile: Record<string, number> = {};
      for (const p of profiles) {
        const inc = (reward * Math.max(0, p.params.actionsPerMinute)) / 60 + passive;
        if (inc > 0) secondsByProfile[p.id] = round(currency / inc);
        if (inc > 0 || model.startingAmount >= g.price) {
          const opens = Math.floor((model.startingAmount + inc * p.params.sessionMinutes * 60) / g.price);
          if (Number.isSafeInteger(opens)) r.session.push({ profileId: p.id, opens, chance: opens ? -Math.expm1(opens * logMiss) : 0 });
        }
      }
      r.expected = { currency: round(currency), secondsByProfile };
    }
    odds.push(r);
  }

  // --- free-to-play vs the best paid multiplier ---
  const paid = (input.extras?.paid ?? []).map((p) => ({ name: p.name, robux: p.robux, ...(p.effect ? { effect: p.effect } : {}), source: p.source }));
  const pass = paid.filter((p) => p.effect?.kind === "multiplier" && p.effect.value > 1).sort((a, b) => b.effect!.value - a.effect!.value)[0];
  let freeVsPaid: EconomyIntel["freeVsPaid"] = null;
  if (pass && reward && model.items.length) {
    const byProfile = profiles.map((p) => {
      const session = p.params.sessionMinutes * 60;
      const horizon = Math.max(session * 50, 3600);
      const apm = Math.max(0, p.params.actionsPerMinute);
      const free = walk(model, { apm, horizon, session, order: "shop" });
      const paidRun = walk(model, { apm, horizon, session, order: "shop", baseMultiplier: pass.effect!.value });
      const done = (w: ReturnType<typeof walk>) => (w.bought.length === model.items.length ? round(w.bought.at(-1)!.at) : null);
      return { profileId: p.id, free: done(free), paid: done(paidRun) };
    });
    freeVsPaid = { pass: pass.name, robux: pass.robux, multiplier: pass.effect!.value, byProfile };
  }

  return {
    ...(input.currency ? { currency: input.currency } : {}),
    items,
    profiles: out,
    loops,
    odds,
    paid,
    freeVsPaid,
    multiplierMode: model.multiplierMode ?? "highest",
    multiplierEvidence: model.multiplierEvidence,
    assumptions: [...INTEL_ASSUMPTIONS, multiplierNote(model.multiplierMode)],
    notes: [...input.notes, ...notes],
    confidence: input.confidence,
  };
}

const dur = (s: number | null | undefined): string => {
  if (s === null || s === undefined) return "not reached";
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${round(s / 3600)} h`;
};

export function economyIntelMarkdown(x: EconomyIntel): string {
  const L: string[] = ["# Economy intelligence (level B: calculated from your config, not observed)"];
  L.push("");
  if (x.profiles.length) {
    L.push("## Time to progress, per profile");
    L.push("| profile | income/s | items in one session (shop order) | everything bought | all upgrades, shop order | all upgrades, best payback |");
    L.push("|---|---|---|---|---|---|");
    for (const p of x.profiles) {
      const [shop, best] = p.strategies;
      L.push(`| ${p.profileId} | ${p.incomePerSecond} | ${shop?.itemsInSession ?? 0} in ${dur(p.sessionSeconds)} | ${dur(p.allItemsAt)} | ${dur(shop?.secondsToAllUpgrades)} | ${dur(best?.secondsToAllUpgrades)} |`);
    }
    L.push("");
  }
  const withFx = x.items.filter((i) => i.effect);
  if (withFx.length) {
    L.push("## Upgrades and what they pay back (reference pace: progression profile)");
    for (const i of withFx.slice(0, 25)) {
      const flags = [i.useless ? `adds nothing: ${i.useless}` : "", i.dominatedBy ? `dominated by ${i.dominatedBy}` : ""].filter(Boolean).join("; ");
      L.push(`- ${i.name} (${i.cost}, ${i.effect!.kind} ${i.effect!.value} via ${i.effect!.key}): +${i.gainPerSecond ?? 0}/s, pays back in ${dur(i.paybackSeconds)}${flags ? ` | ${flags}` : ""} (${i.source.file}:${i.source.lineStart})`);
    }
    L.push("");
  }
  if (x.loops.length) {
    L.push("## Currency loops");
    for (const l of x.loops) L.push(`- ${l.name}: costs ${l.cost}, sells for ${l.sell} (${l.source.file}:${l.source.lineStart}). Buying and selling it again and again makes money.`);
    L.push("");
  }
  if (x.odds.length) {
    L.push("## Drop odds", "Independent draws with replacement, no pity. Session odds spend the full starting balance and base earnings on draws.");
    for (const o of x.odds) {
      L.push(`- ${o.group}: rarest is ${o.rarest.name} at ${Number((o.rarest.chance * 100).toPrecision(4))}% (about ${Math.round(o.rarest.expectedOpens)} opens on average)${o.expected ? `, ${Math.round(o.expected.currency)} currency at ${o.price} each; ${Object.entries(o.expected.secondsByProfile).map(([p, s]) => `${p} ${dur(s)}`).join(", ")}` : ""} (${o.source.file}:${o.source.lineStart})`);
      L.push(`  Opens for 50% / 90% / 95% chance of at least one: ${o.opens.p50} / ${o.opens.p90} / ${o.opens.p95}.`);
      if (o.session.length) L.push(`  One session: ${o.session.slice(0, 3).map((p) => `${p.profileId} ${p.opens} draws (${Number((p.chance * 100).toPrecision(3))}%)`).join(", ")}.`);
    }
    L.push("");
  }
  if (x.paid.length) {
    L.push("## Robux items (kept out of the timeline)");
    L.push(x.paid.slice(0, 15).map((p) => `${p.name} ${p.robux} R$${p.effect ? ` (${p.effect.kind} ${p.effect.value})` : ""}`).join(", "));
    if (x.freeVsPaid) {
      L.push("");
      L.push(`Free-to-play vs ${x.freeVsPaid.pass} (x${x.freeVsPaid.multiplier}, ${x.freeVsPaid.robux} R$), time to buy everything: ${x.freeVsPaid.byProfile.map((b) => `${b.profileId} ${dur(b.free)} free vs ${dur(b.paid)} paid`).join("; ")}`);
    }
    L.push("");
  }
  L.push("## Assumptions");
  for (const a of x.assumptions) L.push(`- ${a}`);
  if (x.notes.length) {
    L.push("");
    L.push("## Notes");
    for (const n of x.notes) L.push(`- ${n}`);
  }
  return L.join("\n");
}

/** Findings worth a creator's attention, each tied to the numbers that produced it. */
export function economyIntelFindings(x: EconomyIntel): Finding[] {
  const out: Finding[] = [];
  const mk = (rule: string, key: string, f: Omit<Finding, "id" | "rule" | "level" | "provenance"> & { sources: SourceRef[]; status: "confirmed" | "inferred" | "hypothetical"; confidence: "high" | "medium" | "low" }): Finding => {
    const { sources, status, confidence, ...rest } = f;
    return { id: `F-${shortId(rule, key)}`, rule, level: "B-deterministic", provenance: { sources, method: "economy-model", confidence, status, limits: "Calculated from config values under the assumptions listed by /playermind:economy. Not observed in a running game." }, ...rest };
  };
  for (const l of x.loops) {
    out.push(mk("economy/sell-loop", `${l.source.file}:${l.source.lineStart}`, {
      title: l.sell > l.cost ? `${l.name} sells for ${l.sell} but costs ${l.cost}: buying and selling makes money` : `${l.name} sells for its full price (${l.cost})`,
      category: "integrity",
      severity: l.sell > l.cost ? "high" : "medium",
      profiles: ["adversarial", "competitive"],
      scenario: "shop",
      evidence: `In the config, ${l.name} has a price of ${l.cost} and a sell value of ${l.sell}. ${l.sell > l.cost ? `If the game lets a player buy and sell it repeatedly, every cycle earns ${round(l.sell - l.cost)} currency.` : "Buying and selling it breaks even, so any sell bonus or multiplier turns it into a money loop."}`,
      sources: [l.source],
      status: "inferred",
      confidence: "medium",
      suggestedFix: "Keep every sell value below the price (a common rule is 30 to 60%), and compute both on the server from config.",
      retest: "Run /playermind:economy again; the loop disappears from the list.",
    }));
  }
  // "adds nothing" and "dominant strategy" depend on how multipliers combine in code, which a config
  // doesn't show: "adds nothing" was wrong 8 of 8 times on real games (BENCHMARKS.md), so they stay in
  // /playermind:economy as calculations and are not reported as findings.
  const dominated = x.items.filter((i) => i.dominatedBy && !i.useless);
  if (dominated.length) {
    out.push(mk("economy/dominated-upgrade", dominated.map((u) => u.path).join(","), {
      title: `${dominated.length === 1 ? `"${dominated[0]!.name}" is` : `${dominated.length} upgrades are`} worse than a cheaper option`,
      category: "confusing-economy",
      severity: "low",
      profiles: ["progression", "competitive"],
      scenario: "progression",
      evidence: dominated.slice(0, 4).map((u) => `${u.name} (${u.cost}, ${u.effect!.kind} ${u.effect!.value}) is matched or beaten by ${u.dominatedBy}`).join("; ") + ".",
      sources: dominated.slice(0, 3).map((u) => u.source),
      status: "confirmed",
      confidence: "medium",
      suggestedFix: "Raise the effect of the dearer item or lower its price, so a higher price always buys more.",
      retest: "Run /playermind:economy again.",
    }));
  }
  const prog = x.profiles.find((p) => p.profileId === "progression");
  const effectItems = x.items.filter((i) => i.effect && i.effect.value > 0).length;
  if (prog?.allItemsAt !== null && prog?.allItemsAt !== undefined && prog.allItemsAt < prog.sessionSeconds * 0.25 && effectItems >= 3 && x.confidence === "high") {
    out.push(mk("economy/content-runs-out", "all-items", {
      title: `Everything in the shop is bought within ${dur(prog.allItemsAt)} at a steady pace`,
      category: "dead-end",
      severity: "low",
      profiles: ["progression", "competitive"],
      scenario: "progression",
      evidence: `With ${x.items.length} priced items and an income of ${prog.incomePerSecond}/s, the progression profile owns everything after ${dur(prog.allItemsAt)}, a quarter of its ${dur(prog.sessionSeconds)} session. After that there's nothing left to buy in the scanned config. A design hypothesis: rebirths, zones or content outside the config may continue the loop.`,
      sources: x.items.slice(-1).map((i) => i.source),
      status: "hypothetical",
      confidence: "low",
      suggestedFix: "Add later tiers, a rebirth, or raise late prices so the last purchase lands well into a long session.",
      retest: "Run /playermind:economy again.",
    }));
  }
  for (const o of x.odds) {
    const s = o.expected?.secondsByProfile.progression;
    if (s && s > 20 * 3600) {
      out.push(mk("economy/extreme-drop-odds", o.group, {
        title: `Getting ${o.rarest.name} takes about ${dur(s)} of play on average`,
        category: "slow-first-reward",
        severity: "info",
        profiles: ["collector", "progression"],
        scenario: "progression",
        evidence: `${o.rarest.name} has a ${Number((o.rarest.chance * 100).toPrecision(4))}% chance in ${o.group}. At ${o.price} per open that's about ${Math.round(o.expected!.currency)} currency on average, or ${dur(s)} at the progression profile's pace. Reaching a 90% chance takes ${o.opens.p90} independent opens.`,
        sources: [o.source],
        status: "inferred",
        confidence: "medium",
        suggestedFix: "If it's meant to be reachable without paying, add a pity counter or raise its chance; if it's meant to be ultra-rare, show the odds in the UI.",
        retest: "Run /playermind:economy again.",
      }));
    }
  }
  return out;
}
