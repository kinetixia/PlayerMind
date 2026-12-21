// Live (level C) experiments are executed by Claude through an existing
// Roblox Studio MCP connection (Roblox's official server). PlayerMind does
// not drive Studio itself; it supplies the protocol, read-only probes and a
// place to record what was actually observed.

import type { Journey, Profile, ProjectIndex, StudioLink } from "../types.js";
import type { Device } from "./playtest.js";

export interface LiveStep {
  n: number;
  intent: string;
  capability: string; // what the Studio integration must be able to do
  suggestedTools: string[]; // names as documented by Roblox; confirm against the live tool list
  observe: string;
  probe?: string; // read-only Luau to run in the Server datamodel
}

export interface LivePlan {
  journeyId: string;
  profileId: string;
  device: Device;
  players: number;
  studio?: { id: string; name: string; different: number };
  prerequisites: string[];
  steps: LiveStep[];
  rules: string[];
}

/** Read-only probe: returns leaderstat values for each player in the session (no names or ids). */
export const PROBE_LEADERSTATS = `-- PlayerMind read-only probe: leaderstats snapshot (no player names or ids)
local Players = game:GetService("Players")
local HttpService = game:GetService("HttpService")
local out = {}
for i, p in ipairs(Players:GetPlayers()) do
  local stats = {}
  local ls = p:FindFirstChild("leaderstats")
  if ls then
    for _, v in ipairs(ls:GetChildren()) do
      if (v:IsA("IntValue") or v:IsA("NumberValue")) and math.abs(v.Value) < math.huge then
        stats[v.Name] = v.Value
      end
    end
  end
  out[i] = stats
end
return HttpService:JSONEncode(out)`;

/** Counts only Tools in the standard Roblox containers, without inventory or player identifiers. */
export const PROBE_INVENTORY = `-- PlayerMind read-only probe: inventory counts
local function countTools(container)
  if not container then return nil end
  local count = 0
  for _, child in ipairs(container:GetChildren()) do
    if child:IsA("Tool") then count += 1 end
  end
  return count
end
local out = {}
for i, player in ipairs(game:GetService("Players"):GetPlayers()) do
  out[i] = {stored = countTools(player:FindFirstChildOfClass("Backpack")), equipped = countTools(player.Character)}
end
return game:GetService("HttpService"):JSONEncode(out)`;

/** Read-only probe: lists RemoteEvents/RemoteFunctions by path. */
export const PROBE_REMOTES = `-- PlayerMind read-only probe: list remotes
local found = {}
for _, inst in ipairs(game:GetDescendants()) do
  if inst:IsA("RemoteEvent") or inst:IsA("RemoteFunction") or inst:IsA("UnreliableRemoteEvent") then
    table.insert(found, inst:GetFullName())
  end
  if #found >= 200 then break end
end
return game:GetService("HttpService"):JSONEncode(found)`;

export const LIVE_RULES = [
  "Pass studio_id in every Studio tool call. Use the ID in this plan. If there is none, call list_roblox_studios and ask the creator only when several places could be the right one. A place that was closed and reopened gets a new ID.",
  "Discover the available Studio MCP tools first; tool names below are from Roblox's docs and may change. If a capability is missing, record the step as not-run instead of improvising.",
  "Use an isolated test place with test data. Skip steps requiring a real payment, a production data write or a production account.",
  "Run only the listed Server probes and the playermind_senses Client probe in their respective datamodels with execute_luau. Do not edit scripts, insert assets or publish during an experiment.",
  "Record short measured facts via playermind_record_observation. Mark interpretations, missing capabilities and imports inferred. Never log raw screenshots or private content.",
  "A step you could not perform is 'not run', not 'pass'.",
  "playermind_studio with action observe runs the listed probes itself and records what they return. Prefer it to copying probe output.",
  "Stop the playtest when finished (start_stop_play).",
];

export interface LiveSetup { device?: Device; players?: number; studioId?: string; link?: StudioLink; problem?: string }

const SCREENS: Record<Exclude<Device, "desktop">, string> = {
  phone: "a phone in landscape, for example 844 by 390, with touch on and mouse off",
  tablet: "a tablet in landscape, for example 1180 by 820, with touch on and mouse off",
  gamepad: "a console screen of 1920 by 1080 with a gamepad and no touch",
};

export function buildLivePlan(journey: Journey, profile: Profile, index: ProjectIndex, setup: LiveSetup = {}): LivePlan {
  const { device = "desktop", players = journey.scenario === "multiplayer" ? 2 : 1, studioId, link, problem } = setup;
  const steps: LiveStep[] = [];
  let n = 1;
  const push = (s: Omit<LiveStep, "n">) => steps.push({ n: n++, ...s });
  if (device !== "desktop") push({
    intent: `Simulate ${SCREENS[device]}`,
    capability: "device simulation in Studio",
    suggestedTools: ["skill", "execute_luau"],
    observe: "Set it up in Edit mode with Roblox's device simulation skill, or ask the creator to pick a device in Test > Device. Simulation changes the screen and input. It does not show how fast a real device runs the game.",
  });
  push(players > 1 ? {
    intent: `Start a test server with ${players} players`,
    capability: "multi-client test session",
    suggestedTools: ["start_stop_play", "get_studio_state"],
    observe: `Use start_stop_play only if its schema offers several clients. Otherwise ask the creator to choose Test > Clients and Servers with ${players} players. Without that session this run can't pass.`,
  } : {
    intent: "Start a playtest",
    capability: "start/stop play mode",
    suggestedTools: ["get_studio_state", "start_stop_play"],
    observe: "Play state is running and Server/Client datamodels are available",
  });
  push({
    intent: "Check the session and record the starting state",
    capability: "PlayerMind's own Studio connection",
    suggestedTools: ["playermind_studio"],
    observe: `Call playermind_studio with action observe and this run ID. It records the player count, device, screen, currency and Tool counts and checks that Studio runs the analysed code.${players > 1 || device !== "desktop" ? ` This run needs ${[players > 1 ? `${players} players` : "", device !== "desktop" ? `a ${device} client` : ""].filter(Boolean).join(" and ")} in that record.` : ""}`,
  });
  if (index.mechanics.some((m) => m.kind === "currency" || m.kind === "leaderstat")) {
    push({
      intent: "Record starting state",
      capability: "run read-only Luau in the Server datamodel",
      suggestedTools: ["execute_luau"],
      observe: "Starting leaderstat values",
      probe: PROBE_LEADERSTATS,
    });
  }
  const countInventory = (when: string) => {
    if (!["first-upgrade", "shop", "inventory"].includes(journey.scenario)) return;
    push({
      intent: `Count stored and equipped tools ${when}`,
      capability: "run read-only Luau in the Server datamodel",
      suggestedTools: ["execute_luau"],
      observe: "Tool counts in Backpack and Character. Missing containers are unknown. Verify custom inventories through the UI.",
      probe: PROBE_INVENTORY,
    });
  };
  const sense = (when: string) => push({
    intent: "Check what the player can see and hear " + when,
    capability: "game viewport capture and read-only Client Luau, independently if available",
    suggestedTools: ["playermind_senses", "screen_capture", "execute_luau"],
    observe: "Call playermind_senses({look:true}). It takes the screenshot, reads the interface and sound state and names controls that can't be pressed. If it can't reach Studio, use screen_capture and run the code from playermind_senses({probe:true}) on Client, then pass its JSON as snapshot. Inspect screen for the next action and feedback. Record viewport, UI and sound readings separately from inferences. Missing channels stay unknown.",
  });
  countInventory("before the journey");
  sense("before first input");
  for (const s of journey.steps) {
    const movement = /reach|find|open|join|spawn|buy|perform|acquire|equip|die|leave|rejoin/i.test(s.intent);
    push({
      intent: `${s.intent} (as ${profile.name}: ${profile.allowedActions.slice(0, 3).join(", ")})`,
      capability: movement ? "move the character and send player input" : "inspect the running game",
      suggestedTools: movement ? ["character_navigation", "user_keyboard_input", "user_mouse_input", "screen_capture"] : ["screen_capture", "get_console_output", "search_game_tree"],
      observe: s.expect,
    });
    if (journey.scenario === "inventory" || s.n === journey.steps.length) countInventory(`after step ${s.n}`);
  }
  if (device === "phone" || device === "tablet") push({
    intent: "Repeat the main action with touch only",
    capability: "touch input or taps in the simulated viewport",
    suggestedTools: ["user_mouse_input", "screen_capture", "playermind_studio"],
    observe: "The jump button and thumbstick don't cover game controls, targets are at least 44 px, text stays readable and nothing needs a keyboard key.",
  });
  if (players > 1) push({
    intent: "Compare what each player sees",
    capability: "several clients",
    suggestedTools: ["execute_luau", "screen_capture"],
    observe: "Both clients show the same round state, one action rewards one player once, and a player who leaves doesn't block the others. Name the client you looked at. A client you can't reach is not run.",
  });
  push({
    intent: "Measure frame timing while the main action repeats",
    capability: "RoCore, if it is installed",
    suggestedTools: ["rocore_studio"],
    observe: "Call rocore_studio with action measure and side client, then side server. It finds this run by itself and PlayerMind adds the result when the run finishes. Without RoCore record this step as not run.",
  });
  sense("after the last action");
  if (index.mechanics.some((m) => m.kind === "currency" || m.kind === "leaderstat")) {
    push({
      intent: "Record end state",
      capability: "run read-only Luau in the Server datamodel",
      suggestedTools: ["execute_luau"],
      observe: "Leaderstat values after the journey",
      probe: PROBE_LEADERSTATS,
    });
  }
  if (journey.scenario === "adversarial") {
    push({
      intent: "List remotes that accept client input",
      capability: "run read-only Luau",
      suggestedTools: ["execute_luau"],
      observe: "Remote paths present at runtime",
      probe: PROBE_REMOTES,
    });
  }
  push({
    intent: "Collect errors and warnings",
    capability: "read the output log",
    suggestedTools: ["get_console_output"],
    observe: "Errors or warnings raised during the journey",
  });
  push({ intent: "Stop the playtest", capability: "start/stop play mode", suggestedTools: ["start_stop_play"], observe: "Studio back in Edit mode" });
  return {
    journeyId: journey.id,
    profileId: profile.id,
    device,
    players,
    ...(studioId && link ? { studio: { id: studioId, name: link.name, different: link.different.length } } : {}),
    prerequisites: [
      ...(studioId && link ? [`Open place found: ${link.name}. Use studio_id ${studioId}`] : []),
      ...(problem ? [`No open place was selected yet. ${problem}`] : []),
      ...(link?.different.length ? [`Sync first. ${link.different.length} difference(s) between the analysed code and Studio: ${link.different.slice(0, 5).join(", ")}. Until then this run can't pass`] : []),
      "Roblox Studio (Windows or macOS) with the place open and 'Enable Studio as MCP server' turned on",
      "The Roblox Studio MCP server connected to Claude Code (for example through Roblox's official Claude Code plugin)",
      players > 1 ? "A multi-client test session (Test > Clients and Servers) for multiplayer evidence" : "A solo playtest is enough",
    ],
    steps,
    rules: LIVE_RULES,
  };
}
