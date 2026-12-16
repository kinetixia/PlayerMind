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
}

export function simulateEconomy(model: EconomyModel, profile: Profile): EconomyResult {
  const apm = profile.params.actionsPerMinute;
  const active = model.rewardPerAction ? (model.rewardPerAction * apm) / 60 : 0;
  const passive = model.passiveIncomePerSecond ?? 0;
  const income = active + passive;
  const res: EconomyResult = {
    incomePerSecond: income > 0 ? round(income) : null,
    secondsToFirstReward: model.rewardPerAction ? round(60 / apm) : passive > 0 ? 1 : null,
    firstItem: model.items[0]?.name ?? null,
    firstItemCost: model.items[0]?.cost ?? null,
    actionsToFirstItem: null,
    secondsToFirstItem: null,
    itemsAffordableInSession: null,
    maxGapRatio: null,
    wallAt: null,
    schedule: [],
  };
  if (income <= 0 || model.items.length === 0) return res;
  const first = model.items[0]!;
  const need = Math.max(0, first.cost - model.startingAmount);
  if (model.rewardPerAction && passive === 0) res.actionsToFirstItem = Math.ceil(need / model.rewardPerAction);
  res.secondsToFirstItem = round(need / income);

  // buy in price order, spending the balance each time
  let t = 0;
  let balance = model.startingAmount;
  const sessionSeconds = profile.params.sessionMinutes * 60;
  let affordable = 0;
  let prevGap: number | null = null;
  let maxRatio = 0;
  for (const item of model.items) {
    const gap = Math.max(0, item.cost - balance) / income;
    t += gap;
    balance = Math.max(balance, item.cost) - item.cost;
    res.schedule.push({ name: item.name, cost: item.cost, atSecond: round(t) });
    if (t <= sessionSeconds) affordable++;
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
