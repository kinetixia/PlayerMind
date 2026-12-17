// Deterministic economy model (execution level B). It does arithmetic on
// constants extracted from source plus explicit profile assumptions.
// It is NOT a runtime observation and says so in every result.

import type { EconomyModel, Profile } from "../types.js";

export const THRESHOLDS = {
  /** first upgrade "passes" if affordable within patienceSeconds x this factor */
  firstUpgradePatienceFactor: 3,
  /** a progression wall is a gap this many times longer than the previous gap */
  wallGapRatio: 4,
};

export const FORMULAS = [
  "income/s = rewardPerAction x actionsPerMinute / 60 + passiveIncomePerSecond",
  "secondsToAfford(item) = max(0, cost - balance) / income/s, buying items in price order",
  `first-upgrade passes when secondsToAfford(cheapest) <= patienceSeconds x ${THRESHOLDS.firstUpgradePatienceFactor}`,
  `progression wall when one gap is >= ${THRESHOLDS.wallGapRatio}x the previous gap (and > 60 s)`,
  "first-reward passes when the time to the first reward (60 / actionsPerMinute, or 1 s of passive income) <= patienceSeconds",
  "after buying an item with a Multiplier next to its price, rewardPerAction is multiplied by the highest multiplier owned (multipliers are assumed not to stack); an item with an income key next to its price adds that much income/s",
];

export type Overrides = Record<string, number>;

export class OverrideError extends Error {}

/** Apply parameter overrides: reward, start, passive, or an item path like Upgrades[1].Price */
export function applyOverrides(model: EconomyModel, overrides: Overrides = {}): EconomyModel {
  const m: EconomyModel = structuredClone(model);
  for (const [key, value] of Object.entries(overrides)) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new OverrideError(`override ${key} must be a non-negative number`);
    if (key === "reward") m.rewardPerAction = value;
    else if (key === "start") m.startingAmount = value;
    else if (key === "passive") m.passiveIncomePerSecond = value;
    else {
      const item = m.items.find((i) => i.path === key || i.name === key);
      if (!item) throw new OverrideError(`unknown economy key "${key}". Use reward, start, passive or one of: ${m.items.slice(0, 8).map((i) => i.path).join(", ")}`);
      item.cost = value;
    }
  }
  m.items.sort((a, b) => a.cost - b.cost || a.path.localeCompare(b.path));
  return m;
}

export interface EconomyResult {
  incomePerSecond: number | null;
  secondsToFirstReward: number | null;
  firstItem: string | null;
  firstItemCost: number | null;
  actionsToFirstItem: number | null;
  secondsToFirstItem: number | null;
  itemsAffordableInSession: number | null;
  maxGapRatio: number | null;
  wallAt: string | null;
  schedule: { name: string; cost: number; atSecond: number }[];
  /** values from the source that the model could not use, and why */
  ignored: string[];
  /** first item that cannot be bought within one session, if any */
  unreachableAfter: string | null;
  /** purchases in the schedule whose multiplier or income changed the income after them */
  effectsApplied: number;
}

const pos = (n: number | null | undefined): number => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0);

/** Drop values that make the arithmetic meaningless (NaN, Infinity, negative). */
export function sanitizeModel(model: EconomyModel): { model: EconomyModel; ignored: string[] } {
  const ignored: string[] = [];
  const m: EconomyModel = { ...model, items: [] };
  const r = model.rewardPerAction;
  if (r != null && pos(r) === 0) { ignored.push(`reward per action ${String(r)} is not a positive finite number`); delete m.rewardPerAction; }
  const p = model.passiveIncomePerSecond;
  if (p != null && p !== 0 && pos(p) === 0) { ignored.push(`passive income ${String(p)} is not a positive finite number`); m.passiveIncomePerSecond = 0; }
  const s = model.startingAmount;
  if (!(typeof s === "number" && Number.isFinite(s) && s >= 0)) { ignored.push(`starting amount ${String(s)} treated as 0`); m.startingAmount = 0; }
  for (const it of model.items) {
    if (typeof it.cost === "number" && Number.isFinite(it.cost) && it.cost >= 0) m.items.push(it);
    else ignored.push(`${it.path}: cost ${String(it.cost)} is not a non-negative finite number`);
  }
  return { model: m, ignored };
}

export function simulateEconomy(input: EconomyModel, profile: Profile): EconomyResult {
  const { model, ignored } = sanitizeModel(input);
  const apm = pos(profile.params.actionsPerMinute);
  const reward = pos(model.rewardPerAction);
  const active = reward && apm ? (reward * apm) / 60 : 0;
  const passive = pos(model.passiveIncomePerSecond);
  const income = active + passive;
  const res: EconomyResult = {
    incomePerSecond: income > 0 && Number.isFinite(income) ? round(income) : null,
    secondsToFirstReward: active > 0 ? round(60 / apm) : passive > 0 ? 1 : null,
    firstItem: model.items[0]?.name ?? null,
    firstItemCost: model.items[0]?.cost ?? null,
    actionsToFirstItem: null,
    secondsToFirstItem: null,
    itemsAffordableInSession: null,
    maxGapRatio: null,
    wallAt: null,
    schedule: [],
    ignored,
    unreachableAfter: null,
    effectsApplied: 0,
  };
  if (!(income > 0) || !Number.isFinite(income) || model.items.length === 0) return res;
  const first = model.items[0]!;
  const need = Math.max(0, first.cost - model.startingAmount);
  if (active > 0 && passive === 0) res.actionsToFirstItem = Math.ceil(need / reward);
  res.secondsToFirstItem = round(need / income);

  // buy in price order, spending the balance each time
  let t = 0;
  let balance = model.startingAmount;
  const sessionSeconds = profile.params.sessionMinutes * 60;
  let affordable = 0;
  let prevGap: number | null = null;
  let maxRatio = 0;
  let multiplier = 1;
  let extraIncome = 0;
  for (const item of model.items) {
    const now = active * multiplier + passive + extraIncome;
    const gap = Math.max(0, item.cost - balance) / now;
    t += gap;
    balance = Math.max(balance, item.cost) - item.cost;
    const fx = item.effect;
    if (fx && Number.isFinite(fx.value) && fx.value > 0) {
      if (fx.kind === "multiplier" && active > 0 && fx.value > multiplier) {
        multiplier = fx.value;
        res.effectsApplied++;
      } else if (fx.kind === "income") {
        extraIncome += fx.value;
        res.effectsApplied++;
      }
    }
    res.schedule.push({ name: item.name, cost: item.cost, atSecond: round(t) });
    if (t <= sessionSeconds) affordable++;
    else if (res.unreachableAfter === null) res.unreachableAfter = item.name;
    if (prevGap !== null && prevGap > 0) {
      const ratio = gap / prevGap;
      if (ratio > maxRatio) {
        maxRatio = ratio;
        if (ratio >= THRESHOLDS.wallGapRatio && gap > 60) res.wallAt = item.name;
      }
    }
    prevGap = gap;
  }
  res.itemsAffordableInSession = affordable;
  res.maxGapRatio = model.items.length >= 2 ? round(maxRatio) : null;
  return res;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
