// Player agents (execution level B, model only). Each agent has an explicit decision
// rule, a measurable goal and a record of every decision it made, and plays through the
// economy model read from the game's config: earn at its profile's pace, choose what to
// buy next, wait, buy, or give up. It never runs the game. A run here answers "what does
// this decision rule do with these numbers", not "what will real players do".
//
// The exploit tester is different: it doesn't follow a timeline, it checks the same model
// for ways to get currency or power for nothing, and each hit needs a controlled test place
// before it means anything.

import type { EconomyItem, EconomyModel, Profile, SourceRef } from "../types.js";
import { sanitizeModel, nextMultiplier, multiplierNote, THRESHOLDS } from "../economy/simulate.js";

export type AgentId = "beginner" | "casual" | "competitive" | "explorer" | "grinder" | "exploit-tester";

export interface Decision {
  /** seconds of play since the start */
  t: number;
  balance: number;
  action: "buy" | "wait" | "quit" | "stop" | "stuck" | "note";
  detail: string;
  /** why the rule chose this */
  reason: string;
}

export type GoalResult = "met" | "not-met" | "not-applicable";

export interface AgentRun {
  agent: AgentId;
  name: string;
  profileId: string;
  rule: string;
  goal: string;
  result: GoalResult;
  /** one line on why the goal was or wasn't met */
  verdict: string;
  /** how the run ended */
  end: "owns-everything" | "quit" | "stuck" | "out-of-time" | "nothing-worth-buying" | "checks-only" | "no-model";
  metrics: Record<string, number | string | null>;
  /** points where this agent gives up, gets stuck, or plays the same action for a long time */
  problems: { kind: "quit-point" | "softlock" | "monotony" | "content-runs-out" | "gated-category" | "dead-currency" | "abuse"; at?: number; text: string; source?: SourceRef }[];
  decisions: Decision[];
  /** decisions left out of `decisions` to keep it short */
  decisionsOmitted: number;
  assumptions: string[];
}

export interface AgentsReport {
  modelOnly: true;
  disclaimer: string;
  currency?: string;
  /** how sure the config reading behind the model is */
  confidence?: EconomyModel["confidence"];
  /**
   * Problems are only reported when the model is trustworthy enough: prices and rewards read with high
   * confidence, in a game where "actions per minute" is a sensible pace (simulator, tycoon). Otherwise
   * they are kept here as leads, and the agents' problems lists are empty.
   */
  withheld?: { reason: string; leads: { agent: AgentId; kind: AgentRun["problems"][number]["kind"]; text: string }[] };
  agents: AgentRun[];
  /** why there is nothing to simulate, when there isn't */
  missing?: string;
}

export const AGENT_DISCLAIMER =
  "Model simulation, not gameplay: each agent follows a fixed decision rule through the prices, rewards and effects read from your code, at its profile's assumed pace. Nothing was run in Roblox, and real players don't follow one rule.";

const MAX_DECISIONS = 40;
/** stretches of the same action longer than this are reported as monotony */
const MONOTONY_SECONDS = 10 * 60;

interface Spec {
  id: AgentId;
  name: string;
  profileId: string;
  rule: string;
  goal: string;
  /** play time available, in sessions of the profile's length */
  sessions: number;
  /** gives up when the next purchase is further away than patience x this (null: never) */
  quitFactor: number | null;
  choose: (left: EconomyItem[], s: State) => { item: EconomyItem; reason: string } | null;
}

interface State {
  t: number;
  balance: number;
  mult: number;
  mode: EconomyModel["multiplierMode"];
  extra: number;
  active: number;
  passive: number;
  owned: EconomyItem[];
  tried: Set<string>;
  horizon: number;
}

const income = (s: State) => s.active * s.mult + s.passive + s.extra;
const gainOf = (it: EconomyItem, s: State): number => {
  const fx = it.effect;
  if (!fx || !(fx.value > 0)) return 0;
  if (fx.kind === "multiplier") return s.active * (nextMultiplier(s.mult, fx.value, s.mode) - s.mult);
  return fx.value;
};
/** the shop section an item belongs to: Upgrades[3].Price -> Upgrades */
export const categoryOf = (it: EconomyItem): string => it.path.split(/[.[]/)[0] || it.path;
const cheapest = (list: EconomyItem[]) => list.reduce((a, b) => (b.cost < a.cost ? b : a));
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
export const dur = (sec: number | null | undefined): string =>
  sec === null || sec === undefined ? "never" : sec < 90 ? `${Math.round(sec)} s` : sec < 5400 ? `${Math.round(sec / 60)} min` : `${Math.round((sec / 3600) * 10) / 10} h`;

const SPECS: Spec[] = [
  {
    id: "beginner",
    name: "Beginner",
    profileId: "first-time",
    rule: "Doesn't know the game: always saves for the cheapest thing left. Gives up when the next purchase is more than 3x its patience away.",
    goal: "Buy something within its patience and still be playing when the first session ends.",
    sessions: 1,
    quitFactor: THRESHOLDS.firstUpgradePatienceFactor,
    choose: (left) => ({ item: cheapest(left), reason: "cheapest item left" }),
  },
  {
    id: "casual",
    name: "Casual",
    profileId: "casual",
    rule: "Plays short sessions and buys whatever is cheapest that visibly does something; items with no effect only once nothing else is left. Gives up like the beginner.",
    goal: "Buy at least one thing in each of its first 3 sessions.",
    sessions: 3,
    quitFactor: THRESHOLDS.firstUpgradePatienceFactor,
    choose: (left) => {
      const useful = left.filter((i) => i.effect && i.effect.value > 0);
      return useful.length ? { item: cheapest(useful), reason: "cheapest item that does something" } : { item: cheapest(left), reason: "only items without an effect are left" };
    },
  },
  {
    id: "competitive",
    name: "Competitive",
    profileId: "competitive",
    rule: "Optimises: buys the item with the most extra income per coin spent; items that change nothing come last. Never gives up.",
    goal: "Own every upgrade within 10 sessions.",
    sessions: 10,
    quitFactor: null,
    choose: (left, s) => {
      let best: EconomyItem | null = null;
      let score = 0;
      for (const it of left) {
        const v = gainOf(it, s) / Math.max(it.cost, 1e-9);
        if (v > score) {
          score = v;
          best = it;
        }
      }
      return best ? { item: best, reason: `best income per coin (+${fmt(gainOf(best, s))}/s for ${fmt(best.cost)})` } : { item: cheapest(left), reason: "nothing left adds income; cheapest first" };
    },
  },
  {
    id: "explorer",
    name: "Explorer",
    profileId: "collector",
    rule: "Wants to see every part of the game: buys the cheapest item of a shop section it hasn't tried yet, then the cheapest of anything.",
    goal: "Try every shop section within its first session.",
    sessions: 3,
    quitFactor: null,
    choose: (left, s) => {
      const fresh = left.filter((i) => !s.tried.has(categoryOf(i)));
      return fresh.length ? { item: cheapest(fresh), reason: `first item from section ${categoryOf(cheapest(fresh))}` } : { item: cheapest(left), reason: "every section tried; cheapest left" };
    },
  },
  {
    id: "grinder",
    name: "Grinder",
    profileId: "progression",
    rule: "Maximises currency: buys the item that earns its price back fastest; when nothing pays back within 30 minutes, buys the cheapest thing left (unlocks, eggs, areas) as a goal to grind for.",
    goal: "Still have something to spend on after 5 sessions (currency that piles up with nothing left to buy means the economy needs a sink or more content).",
    sessions: 5,
    quitFactor: null,
    choose: (left, s) => {
      const worth = left.filter((i) => gainOf(i, s) > 0 && i.cost / gainOf(i, s) <= 1800);
      if (!worth.length) return { item: cheapest(left), reason: "nothing pays back within 30 min; cheapest thing left to grind for" };
      const best = worth.reduce((a, b) => (b.cost / gainOf(b, s) < a.cost / gainOf(a, s) ? b : a));
      return { item: best, reason: `pays back in ${dur(best.cost / gainOf(best, s))}` };
    },
  },
];

function trimLog(log: Decision[]): { decisions: Decision[]; omitted: number } {
  if (log.length <= MAX_DECISIONS) return { decisions: log, omitted: 0 };
  const head = log.slice(0, MAX_DECISIONS - 10);
  const tail = log.slice(-10);
  return { decisions: [...head, ...tail], omitted: log.length - head.length - tail.length };
}

const ASSUMPTIONS = [
  "Income per second = reward per action x the profile's actions per minute / 60, plus passive income, plus income items owned.",
  "Items with no effect next to their price change nothing in the model.",
  "Play time is continuous; sessions are the profile's session length back to back. Offline earnings, events, codes and trading aren't modelled.",
  "Robux items aren't bought (they're outside the in-game economy).",
];

function runTimeline(spec: Spec, model: EconomyModel, profile: Profile): AgentRun {
  const apm = profile.params.actionsPerMinute > 0 ? profile.params.actionsPerMinute : 0;
  const reward = model.rewardPerAction && model.rewardPerAction > 0 ? model.rewardPerAction : 0;
  const session = Math.max(60, profile.params.sessionMinutes * 60);
  const s: State = {
    t: 0,
    balance: model.startingAmount,
    mult: 1,
    mode: model.multiplierMode,
    extra: 0,
    active: reward && apm ? (reward * apm) / 60 : 0,
    passive: model.passiveIncomePerSecond && model.passiveIncomePerSecond > 0 ? model.passiveIncomePerSecond : 0,
    owned: [],
    tried: new Set(),
    horizon: session * spec.sessions,
  };
  const log: Decision[] = [];
  const problems: AgentRun["problems"] = [];
  const left = [...model.items];
  const patience = profile.params.patienceSeconds;
  const purchasesBySession = new Array(spec.sessions).fill(0) as number[];
  let end: AgentRun["end"] = "out-of-time";
  let firstBuyAt: number | null = null;
  let quitAt: number | null = null;
  const sections = new Set(model.items.map(categoryOf));
  let sectionsInFirstSession = 0;

  while (left.length) {
    const now = income(s);
    const pick = spec.choose(left, s);
    if ((!(now > 0) || !Number.isFinite(now)) && !(pick && pick.item.cost <= s.balance)) {
      if (!s.owned.length) {
        // nothing earns from the start: the config playermind read has no earning rate, which says more
        // about what could be read than about the game
        log.push({ t: s.t, balance: s.balance, action: "stop", detail: "no earning rate in the model", reason: "no reward per action, passive income or income item was found next to the prices" });
        end = "no-model";
      } else {
        log.push({ t: s.t, balance: s.balance, action: "stuck", detail: "no way to earn", reason: `the starting money went on ${s.owned.map((i) => i.name).join(", ")}, none of which earns` });
        problems.push({ kind: "softlock", at: s.t, text: `Spends the starting ${fmt(model.startingAmount)} on ${s.owned.map((i) => i.name).join(", ")} and is left with no way to earn and ${left.length} item(s) it can't afford.`, source: s.owned[s.owned.length - 1]!.source });
        end = "stuck";
      }
      break;
    }
    if (!pick) {
      log.push({ t: s.t, balance: s.balance, action: "stop", detail: "nothing worth buying", reason: `none of the ${left.length} item(s) left pays back within 30 min` });
      end = "nothing-worth-buying";
      break;
    }
    const { item, reason } = pick;
    const wait = item.cost <= s.balance ? 0 : (item.cost - s.balance) / now;
    if (spec.quitFactor !== null && wait > patience * spec.quitFactor) {
      log.push({ t: s.t, balance: s.balance, action: "quit", detail: `next goal ${item.name} (${fmt(item.cost)}) is ${dur(wait)} away`, reason: `more than ${spec.quitFactor} x patience (${dur(patience * spec.quitFactor)})` });
      problems.push({ kind: "quit-point", at: s.t, text: `Gives up at ${dur(s.t)}: saving for ${item.name} (${fmt(item.cost)}) would take ${dur(wait)} at ${fmt(now)}/s.`, source: item.source });
      end = "quit";
      quitAt = s.t;
      break;
    }
    if (s.t + wait > s.horizon) {
      log.push({ t: s.t, balance: s.balance, action: "wait", detail: `saving for ${item.name} (${fmt(item.cost)})`, reason: `${reason}; play time ends after ${dur(s.horizon - s.t)}, before it's affordable` });
      end = "out-of-time";
      s.balance += now * (s.horizon - s.t);
      if (s.horizon - s.t > MONOTONY_SECONDS) problems.push({ kind: "monotony", at: s.t, text: `From ${dur(s.t)} on, ${dur(s.horizon - s.t)} of the same earning action with nothing new to buy (next: ${item.name}).`, source: item.source });
      s.t = s.horizon;
      break;
    }
    if (wait > MONOTONY_SECONDS) problems.push({ kind: "monotony", at: s.t, text: `${dur(wait)} of the same earning action between ${dur(s.t)} and ${dur(s.t + wait)} before ${item.name}.`, source: item.source });
    if (wait > 0) log.push({ t: s.t, balance: s.balance, action: "wait", detail: `earns ${fmt(now)}/s for ${dur(wait)}`, reason: `saving for ${item.name} (${fmt(item.cost)}): ${reason}` });
    s.t += wait;
    s.balance = Math.max(s.balance, item.cost) - item.cost;
    left.splice(left.indexOf(item), 1);
    s.owned.push(item);
    const cat = categoryOf(item);
    if (!s.tried.has(cat)) {
      s.tried.add(cat);
      if (s.t <= session) sectionsInFirstSession++;
    }
    const fx = item.effect;
    let effect = "no effect in the model";
    if (fx && fx.value > 0) {
      if (fx.kind === "multiplier" && nextMultiplier(s.mult, fx.value, s.mode) > s.mult) {
        s.mult = nextMultiplier(s.mult, fx.value, s.mode);
        effect = `multiplier now x${fmt(s.mult)}`;
      } else if (fx.kind === "income") {
        s.extra += fx.value;
        effect = `+${fmt(fx.value)}/s`;
      } else effect = `x${fmt(fx.value)} doesn't beat the x${fmt(s.mult)} already owned`;
    }
    log.push({ t: s.t, balance: s.balance, action: "buy", detail: `${item.name} for ${fmt(item.cost)} (${effect})`, reason });
    firstBuyAt ??= s.t;
    const si = Math.min(spec.sessions - 1, Math.floor(s.t / session));
    purchasesBySession[si] = (purchasesBySession[si] ?? 0) + 1;
  }
  if (!left.length) {
    end = "owns-everything";
    log.push({ t: s.t, balance: s.balance, action: "stop", detail: "owns every item", reason: "nothing left to buy" });
    if (spec.id === "competitive" && s.t < session && model.items.length >= 3) problems.push({ kind: "content-runs-out", at: s.t, text: `Owns all ${model.items.length} items after ${dur(s.t)}, inside one ${dur(session)} session.` });
  }
  const remaining = Math.max(0, s.horizon - s.t);
  const incomeEnd = income(s);
  if (spec.id === "grinder" && end !== "stuck") {
    const idle = end === "owns-everything" ? remaining : 0;
    if (idle > session) problems.push({ kind: "dead-currency", at: s.t, text: `Owns everything after ${dur(s.t)}: about ${fmt(Math.round(incomeEnd * idle))} currency piles up over the remaining ${dur(idle)} of its play time with nothing left to buy.` });
  }
  if (spec.id === "explorer") {
    for (const cat of sections) {
      const its = model.items.filter((i) => categoryOf(i) === cat);
      const entry = cheapest(its);
      const others = model.items.filter((i) => categoryOf(i) !== cat).map((i) => i.cost).sort((a, b) => a - b);
      const median = others.length ? others[Math.floor(others.length / 2)]! : 0;
      if (!s.tried.has(cat) || (median > 0 && entry.cost > median * 20)) problems.push({ kind: "gated-category", text: `Section ${cat} starts at ${fmt(entry.cost)}${median ? `, ${Math.round(entry.cost / median)}x the median price elsewhere` : ""}${s.tried.has(cat) ? "" : "; not reached in its play time"}.`, source: entry.source });
    }
  }

  const metrics: AgentRun["metrics"] = {
    playSeconds: Math.round(Math.min(s.t, s.horizon)),
    itemsBought: s.owned.length,
    itemsTotal: model.items.length,
    firstPurchaseSeconds: firstBuyAt === null ? null : Math.round(firstBuyAt),
    incomePerSecondAtEnd: Math.round(incomeEnd * 100) / 100,
    balanceAtEnd: Math.round(s.balance),
  };
  if (quitAt !== null) metrics.quitAtSeconds = Math.round(quitAt);
  if (spec.id === "explorer") {
    metrics.sections = sections.size;
    metrics.sectionsTriedInFirstSession = sectionsInFirstSession;
  }
  if (spec.id === "casual") metrics.purchasesPerSession = purchasesBySession.join("/");
  if (spec.id === "grinder") metrics.currencyPerHourAtEnd = Math.round(incomeEnd * 3600);

  let result: GoalResult = "not-applicable";
  let verdict = "";
  if (end === "no-model") {
    const { decisions, omitted } = trimLog(log);
    return { agent: spec.id, name: spec.name, profileId: profile.id, rule: spec.rule, goal: spec.goal, result: "not-applicable", verdict: "No earning rate (reward per action, passive income or income item) was found next to the prices, so there is no timeline to play. Earning may be set in Studio or computed in code playermind doesn't read as config.", end, metrics: { itemsTotal: model.items.length }, problems: [], decisions, decisionsOmitted: omitted, assumptions: [...ASSUMPTIONS, multiplierNote(model.multiplierMode)] };
  }
  switch (spec.id) {
    case "beginner": {
      const ok = firstBuyAt !== null && firstBuyAt <= patience * THRESHOLDS.firstUpgradePatienceFactor && end !== "quit" && end !== "stuck";
      result = ok ? "met" : "not-met";
      verdict = ok ? `First purchase after ${dur(firstBuyAt)} and still playing at the end of the session.` : end === "quit" ? `Gives up after ${dur(quitAt)}${firstBuyAt === null ? " without buying anything" : ""}.` : end === "stuck" ? "Gets stuck: no way to earn in the model." : `First purchase only after ${dur(firstBuyAt)}.`;
      break;
    }
    case "casual": {
      const ok = purchasesBySession.every((n) => n > 0) && end !== "quit" && end !== "stuck";
      result = ok ? "met" : "not-met";
      const empty = purchasesBySession.findIndex((n) => n === 0);
      verdict = ok ? `Buys something in every session (${purchasesBySession.join("/")}).` : end === "quit" ? `Gives up after ${dur(quitAt)}.` : `Session ${empty + 1} ends with nothing bought (${purchasesBySession.join("/")}).`;
      break;
    }
    case "competitive":
      result = end === "owns-everything" ? "met" : "not-met";
      verdict = end === "owns-everything" ? `Owns everything after ${dur(s.t)} of play.` : `${s.owned.length} of ${model.items.length} items after ${dur(s.horizon)} of play.`;
      break;
    case "explorer":
      result = sectionsInFirstSession >= sections.size ? "met" : "not-met";
      verdict = `${sectionsInFirstSession} of ${sections.size} shop section(s) tried in the first session.`;
      break;
    case "grinder": {
      const dead = problems.some((p) => p.kind === "dead-currency");
      result = dead || end === "stuck" ? "not-met" : "met";
      verdict = dead ? `Runs out of things to buy after ${dur(s.t)}.` : end === "stuck" ? "Gets stuck: no way to earn in the model." : `Still finds something worth buying through ${dur(Math.min(s.t, s.horizon))}; ${fmt(Math.round(incomeEnd * 3600))} currency per hour at the end.`;
      break;
    }
  }
  const { decisions, omitted } = trimLog(log);
  return { agent: spec.id, name: spec.name, profileId: profile.id, rule: spec.rule, goal: spec.goal, result, verdict, end, metrics, problems, decisions, decisionsOmitted: omitted, assumptions: [...ASSUMPTIONS, multiplierNote(model.multiplierMode)] };
}

/** Checks a careful abuser would try first, on the model only. Each one needs a controlled test place to confirm. */
function exploitTester(model: EconomyModel, raw: EconomyModel): AgentRun {
  const problems: AgentRun["problems"] = [];
  const log: Decision[] = [];
  const note = (detail: string, reason: string) => log.push({ t: 0, balance: model.startingAmount, action: "note", detail, reason });
  for (const s of raw.extras?.sells ?? []) {
    if (s.cost !== undefined && s.sell > s.cost) {
      problems.push({ kind: "abuse", text: `${s.name}: sells for ${fmt(s.sell)} but costs ${fmt(s.cost)}. Buy and sell in a loop for +${fmt(s.sell - s.cost)} each time, if the game allows selling what was just bought.`, source: s.source });
      note(`buy ${s.name} and sell it back`, `sell ${fmt(s.sell)} > cost ${fmt(s.cost)}`);
    }
  }
  for (const it of model.items) {
    if (it.cost === 0 && it.effect && it.effect.value > 0) {
      problems.push({ kind: "abuse", text: `${it.name} costs 0 and gives ${it.effect.kind === "multiplier" ? `x${fmt(it.effect.value)}` : `+${fmt(it.effect.value)}/s`}. If buying it twice stacks in code, it can be bought forever for free.`, source: it.source });
      note(`buy ${it.name} repeatedly`, "free item with an effect");
    }
    if (it.effect?.kind === "multiplier" && it.effect.value >= 1000) {
      problems.push({ kind: "abuse", text: `${it.name} multiplies by ${fmt(it.effect.value)}: one purchase dwarfs everything else. Check the value isn't a typo.`, source: it.source });
      note(`buy ${it.name} first`, `multiplier x${fmt(it.effect.value)}`);
    }
  }
  for (const r of raw.notes ?? []) if (/negative|NaN|Infinity/i.test(r)) note("config value", r);
  if (!problems.length) note("no abuse found in the model", "sell-back above cost, free items with an effect and extreme multipliers were checked");
  return {
    agent: "exploit-tester",
    name: "Exploit tester",
    profileId: "adversarial",
    rule: "Doesn't play the timeline. Checks the economy model for ways to get currency or power for nothing: sell-back above cost, free items with an effect, extreme multipliers.",
    goal: "Find no abuse in the model. Remote and server-trust exploits are in /playermind:security.",
    result: problems.length ? "not-met" : "met",
    verdict: problems.length ? `${problems.length} possible abuse(s) in the model; none tried in a running game.` : "Nothing found in the model.",
    end: "checks-only",
    metrics: { checks: 3, hits: problems.length },
    problems,
    decisions: log,
    decisionsOmitted: 0,
    assumptions: ["Only in a controlled test place: these are leads read from config, not exploits that were carried out.", "Whether a loop works depends on server code (cooldowns, ownership checks) that the model doesn't see."],
  };
}

export function runAgents(economy: EconomyModel | null, profiles: Profile[], opts: { gameType?: string } = {}): AgentsReport {
  if (!economy) return { modelOnly: true, disclaimer: AGENT_DISCLAIMER, agents: [], missing: "No prices or rewards were found in the code, so there is no economy for the agents to play through. Content built only in Studio isn't visible offline." };
  const { model } = sanitizeModel(economy);
  const agents: AgentRun[] = [];
  for (const spec of SPECS) {
    const p = profiles.find((x) => x.id === spec.profileId);
    if (!p) continue;
    if (!model.items.length) {
      agents.push({ agent: spec.id, name: spec.name, profileId: p.id, rule: spec.rule, goal: spec.goal, result: "not-applicable", verdict: "No in-game prices were found, so there is nothing to buy in the model.", end: "no-model", metrics: {}, problems: [], decisions: [], decisionsOmitted: 0, assumptions: [...ASSUMPTIONS, multiplierNote(model.multiplierMode)] });
      continue;
    }
    agents.push(runTimeline(spec, model, p));
  }
  agents.push(exploitTester(model, economy));
  const r: AgentsReport = { modelOnly: true, disclaimer: AGENT_DISCLAIMER, confidence: economy.confidence, agents };
  // Measured on 25 held-out games (BENCHMARKS.md, 0.6.0): without this gate the agents reported 39 problems in
  // 8 games, and in all 8 the economy behind them was misread (crafting costs, ability energy, pad numbers and
  // rebirth constants read as shop prices; coin pick-ups in an obby read as clicks). With it: 2 in 1 game.
  const pace = !opts.gameType || ["simulator", "tycoon", "unknown"].includes(opts.gameType);
  const why = economy.confidence !== "high" ? `the prices and rewards were read with ${economy.confidence} confidence` : !pace ? `in a ${opts.gameType} game, earning isn't a steady number of actions per minute` : "";
  if (why) {
    const leads = agents.flatMap((a) => a.problems.map((p) => ({ agent: a.agent, kind: p.kind, text: p.text })));
    for (const a of agents) {
      if (a.problems.length) a.verdict += ` (${a.problems.length} possible problem(s) withheld: ${why}.)`;
      a.problems = [];
    }
    r.withheld = { reason: why, leads };
  }
  if (economy.currency) r.currency = economy.currency;
  return r;
}

export function agentsMarkdown(r: AgentsReport, opts: { decisions?: number } = {}): string {
  const L = ["# Player agents (model simulation)", `> ${r.disclaimer}`, ""];
  if (r.missing) {
    L.push(r.missing);
    return L.join("\n");
  }
  const where = (s?: SourceRef) => (s ? ` (${s.file}:${s.lineStart})` : "");
  const show = opts.decisions ?? 6;
  if (r.withheld) L.push(`Problems are not reported for this game: ${r.withheld.reason}, and on real games that made most agent results wrong. ${r.withheld.leads.length} lead(s) are kept in the JSON output (--json) for anyone who wants to check them by hand. The decision logs below show what the model contains.`, "");
  for (const a of r.agents) {
    L.push(`## ${a.name} (profile ${a.profileId}): goal ${a.result === "met" ? "MET" : a.result === "not-met" ? "NOT MET" : "n/a"} in the model`);
    L.push(`Rule: ${a.rule}`);
    L.push(`Goal: ${a.goal}`);
    if (a.verdict) L.push(`Result: ${a.verdict}`);
    const m = Object.entries(a.metrics).filter(([, v]) => v !== null && v !== undefined);
    if (m.length) L.push(`Metrics: ${m.map(([k, v]) => `${k}=${v}`).join(", ")}`);
    for (const p of a.problems.slice(0, 6)) L.push(`- [${p.kind}] ${p.text}${where(p.source)}`);
    if (a.problems.length > 6) L.push(`- ... ${a.problems.length - 6} more`);
    if (a.decisions.length && show > 0) {
      L.push(`Decisions (${a.decisions.length + a.decisionsOmitted}${a.decisions.length > show ? `, first ${show}` : ""}):`);
      for (const d of a.decisions.slice(0, show)) L.push(`  ${dur(d.t).padStart(6)} | ${d.action} ${d.detail} | because ${d.reason}`);
    }
    L.push("");
  }
  L.push("Assumptions:", ...(r.agents[0]?.assumptions ?? ASSUMPTIONS).map((x) => `- ${x}`));
  L.push("", "To check a result in the real game, run the matching journey live: /playermind:experiment <journey> <profile> --level C.");
  return L.join("\n");
}
