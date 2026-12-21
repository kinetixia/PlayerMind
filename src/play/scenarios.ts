// Test scenarios derived from the analysed code. A scenario is a proposal: it stays
// GENERATED until a session has run it on the current code.
import type { AgentId } from "../agents/index.js";
import type { Mechanic, MechanicKind, ProjectIndex } from "../types.js";
import { parseGoal, type Goal } from "./goal.js";

export interface PlayScenario {
  id: string;
  area: string;
  title: string;
  agent: AgentId;
  /** absent when the code doesn't say what the agent should reach */
  goal?: Goal;
  needs?: string;
  preconditions: string[];
  expected: string;
  evidence: string[];
}

export function scenariosFor(index: ProjectIndex, handled: string[]): PlayScenario[] {
  const by = (...kinds: MechanicKind[]) => index.mechanics.filter((m) => kinds.includes(m.kind));
  const refs = (list: Mechanic[]) => [...new Set(list.flatMap((m) => m.provenance.sources.map((s) => `${s.file}:${s.lineStart}`)))].slice(0, 6);
  const out: PlayScenario[] = [];
  const solo = "Solo playtest in Studio";
  const board = [...by("currency").filter((m) => /leaderstat/.test(m.detail ?? "")), ...by("leaderstat")];
  const names = [...new Set(board.map((m) => m.name))].slice(0, 8);
  const economy = index.economy;
  const coin = board.find((m) => m.kind === "currency" && (!economy?.currency || m.name === economy.currency));

  if (names.length) out.push({
    id: "P-join", area: "client-server", title: "Joining gives a character and leaderstats", agent: "beginner",
    goal: parseGoal({ title: "Join with a character and leaderstats", onJoin: true, conditions: names.map((name) => ({ kind: "stat", name, op: "present" })) }),
    preconditions: [solo], expected: `The character spawns and ${names.join(", ")} exist within 8 s`, evidence: refs([...board, ...by("lifecycle")]),
  });
  if (coin) {
    const amount = Math.max(1, economy?.rewardPerAction ?? 1);
    out.push({
      id: "P-earn", area: "currency", title: `A new player can earn ${coin.name}`, agent: "beginner",
      goal: parseGoal({ preset: "earn", stat: coin.name, amount }),
      preconditions: [solo], expected: `${coin.name} rises by at least ${amount} after the agent uses something`, evidence: refs([coin, ...by("reward")]),
    });
    const item = economy?.items.filter((i) => i.cost > 0 && (!i.currency || i.currency === coin.name)).sort((a, b) => a.cost - b.cost)[0];
    if (item) out.push({
      id: "P-buy", area: "shop", title: `The cheapest purchase works: ${item.name}`, agent: "competitive",
      goal: parseGoal({ preset: "buy", stat: coin.name, amount: item.cost, item: item.name.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 80) || "item" }),
      preconditions: [solo, `Enough ${coin.name} can be earned within the time limit`], expected: `${coin.name} drops by at least ${item.cost} at once`,
      evidence: [`${item.source.file}:${item.source.lineStart}`, ...refs(by("shop"))].slice(0, 6),
    });
  }
  const stage = board.find((m) => m.kind === "leaderstat" && /stage|checkpoint|level/i.test(m.name));
  if (stage) out.push({
    id: "P-stage", area: "progression", title: `The agent can raise ${stage.name}`, agent: "competitive",
    goal: parseGoal({ title: `Advance one ${stage.name}`, conditions: [{ kind: "stat", name: stage.name, op: "gained", value: 1 }] }),
    preconditions: [solo, "The path can be walked. The agent doesn't time jumps"], expected: `${stage.name} rises by 1`, evidence: refs([stage, ...by("checkpoint")]),
  });
  out.push({
    id: "P-explore", area: "interactions", title: "Prompts, click detectors and touch pads work without script errors or dead ends", agent: "explorer",
    goal: parseGoal({ preset: "explore" }),
    preconditions: [solo], expected: "Every listed interaction can be reached and used, with no script error and no stuck character", evidence: refs(by("tycoon-button", "shop", "zone", "reward")),
  });
  if (handled.length) out.push({
    id: "P-remotes", area: "client-server", title: "Remotes withstand malformed values", agent: "exploit-tester",
    goal: parseGoal({ preset: "remotes" }),
    preconditions: [solo, "An unpublished copy of the place"], expected: "No malformed value changes leaderstats beyond the normal reward",
    evidence: [...new Set([...(index.contracts?.remotes.unchecked ?? []), ...(index.contracts?.remotes.unfollowed ?? [])].flatMap((x) => /\(([^()]+:\d+)\)$/.exec(x)?.[1] ?? []))].concat(refs(by("remote"))).slice(0, 6),
  });

  const open = (id: string, area: string, title: string, agent: AgentId, found: Mechanic[], needs: string, expected: string) => {
    if (found.length) out.push({ id, area, title, agent, needs, preconditions: [solo], expected, evidence: refs(found) });
  };
  open("P-tutorial", "tutorial", "A beginner can finish the tutorial", "beginner", by("tutorial"), "a condition that marks the end of the tutorial, such as an attribute or a leaderstat", "The tutorial's end condition becomes true");
  open("P-inventory", "inventory", "The player can get an item", "casual", by("inventory", "pet", "egg"), "the name of a Tool (goal preset item), or an attribute that changes", "The item is in the backpack");
  open("P-quest", "quests", "A quest can be completed", "competitive", by("quest"), "a condition that marks the quest as complete", "The quest's end condition becomes true");
  open("P-zones", "teleports", "Every zone can be reached", "explorer", by("zone"), "instance paths of the zones for goal preset visit", "The character arrives in each zone");
  open("P-save", "save and load", "Progress survives a rejoin", "casual", by("persistence"), "a test place with DataStore access and a second session. Agents can't rejoin with the same data, so test this by hand", "The same values after rejoining");
  return out;
}
