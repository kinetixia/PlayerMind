// Evidence-grounded journeys. A journey is proposed only when the project
// contains the mechanics it needs, and every step points at that evidence.
const ids = (ms) => ms.map((m) => m.id);
export function proposeJourneys(index, config) {
    const by = (k) => index.mechanics.filter((m) => m.kind === k);
    const economy = index.economy;
    const testsCover = (s) => config.tests.some((t) => t.covers?.includes(s));
    const journeys = [];
    const levelsFor = (s, computable) => {
        const lv = ["A-static"];
        if (computable || testsCover(s))
            lv.push("B-deterministic");
        lv.push("C-live");
        return lv;
    };
    const step = (n, intent, expect, evidence = []) => ({ n, intent, expect, evidence });
    const currency = by("currency");
    const rewardSources = [...by("reward"), ...by("tycoon-dropper"), ...by("remote").filter((m) => /collect|click|reward|claim|coin/i.test(m.name))];
    const shops = [...by("shop"), ...by("upgrade"), ...by("tycoon-button")];
    const guidance = [...by("tutorial"), ...by("quest")];
    const uiEntries = by("ui-entry");
    const lifecycle = by("lifecycle");
    if (index.stats.luauFiles > 0 || index.xml?.some((x) => x.instances)) {
        const unknowns = [];
        if (guidance.length === 0)
            unknowns.push("No tutorial/quest code found; whether players get guidance (e.g. from place-file UI) is unknown offline.");
        if (uiEntries.length === 0)
            unknowns.push("No UI entry points found in the scanned sources.");
        journeys.push({
            id: "J-onboarding",
            scenario: "onboarding",
            title: "Can a new player work out what to do?",
            profiles: ["first-time", "casual", "accessibility"],
            rationale: "Every game has a first minute. This journey checks for guidance, a reachable first objective and feedback.",
            steps: [
                step(1, "Join and spawn", "Character spawns, starting state is set up", ids(lifecycle)),
                step(2, "Look for the first objective", "A hint, quest, arrow or obvious interactable exists", ids(guidance)),
                step(3, "Reach the first reward source", "Player can reach and use it without outside help", ids(rewardSources)),
            ],
            evidence: ids([...lifecycle, ...guidance, ...rewardSources, ...uiEntries]),
            levels: levelsFor("onboarding", !!(economy?.rewardPerAction || economy?.passiveIncomePerSecond)),
            unknowns,
        });
    }
    if (currency.length > 0 || economy?.rewardPerAction || economy?.passiveIncomePerSecond) {
        journeys.push({
            id: "J-first-reward",
            scenario: "first-reward",
            title: "Can a player earn and notice their first reward?",
            profiles: ["first-time", "casual"],
            rationale: `The project has ${currency.length ? `a currency (${currency.map((c) => c.name).join(", ")})` : "a reward value"}; the first reward is the first moment of progress.`,
            steps: [
                step(1, "Perform the main earning action", `Currency increases by ${economy?.rewardPerAction ?? "an amount set in code"}`, ids(rewardSources)),
                step(2, "Notice the change", "Visible feedback beyond a leaderboard number (sound, popup, tween)", []),
            ],
            evidence: ids([...currency, ...rewardSources]),
            levels: levelsFor("first-reward", !!(economy?.rewardPerAction || economy?.passiveIncomePerSecond)),
            unknowns: economy?.rewardPerAction || economy?.passiveIncomePerSecond ? [] : ["Reward amount not found as a constant; only live testing can measure it."],
        });
    }
    if (economy && economy.items.length > 0) {
        const first = economy.items[0];
        journeys.push({
            id: "J-first-upgrade",
            scenario: "first-upgrade",
            title: "Can a player find, afford and understand the first upgrade?",
            profiles: ["first-time", "casual", "progression"],
            rationale: `Cheapest purchasable is "${first.name}" at ${first.cost}${economy.currency ? ` ${economy.currency}` : ""} (${first.source.file}:${first.source.lineStart}).`,
            steps: [
                step(1, "Earn currency with the main action", `Reach ${first.cost} from a start of ${economy.startingAmount}`, ids(rewardSources)),
                step(2, "Find where to buy", "A shop entry point is visible", ids([...shops, ...uiEntries])),
                step(3, `Buy ${first.name}`, "Purchase succeeds and the effect is visible", ids(shops)),
            ],
            evidence: ids([...shops, ...currency, ...uiEntries]),
            levels: levelsFor("first-upgrade", !!(economy.rewardPerAction || economy.passiveIncomePerSecond || economy.startingAmount >= economy.items[0].cost)),
            unknowns: shops.length ? [] : ["Purchase logic was not located; costs come from a data module only."],
        });
    }
    if (economy && economy.items.length >= 3) {
        journeys.push({
            id: "J-progression",
            scenario: "progression",
            title: "Is the next goal always reachable in reasonable time?",
            profiles: ["progression", "casual"],
            rationale: `${economy.items.length} priced items form a progression curve that can be checked for walls.`,
            steps: [
                step(1, "Buy items in price order", "Each next item takes a similar or gently increasing amount of time", ids([...shops, ...by("config")])),
                step(2, "Check for sudden walls", "No cost jump far larger than the reward growth", ids(by("config"))),
            ],
            evidence: ids(shops),
            levels: levelsFor("progression", !!(economy.rewardPerAction || economy.passiveIncomePerSecond || economy.startingAmount >= economy.items[0].cost)),
            unknowns: ["Income changes at purchase only for identified item effects. Check the multiplier rule and any scripted rewards."],
        });
    }
    const inv = [...by("inventory"), ...by("pet"), ...by("egg")];
    if (inv.length > 0) {
        journeys.push({
            id: "J-inventory",
            scenario: "inventory",
            title: "Can a player get, equip and keep an item?",
            profiles: ["collector", "first-time"],
            rationale: `Inventory-like systems detected: ${inv.map((m) => m.name).join(", ")}.`,
            steps: [
                step(1, "Acquire an item", "Item appears in inventory", ids(inv)),
                step(2, "Equip and unequip", "State changes are visible and reversible", ids(inv)),
                step(3, "Leave and rejoin", "Item is still owned", ids(by("persistence"))),
            ],
            evidence: ids([...inv, ...by("persistence")]),
            levels: levelsFor("inventory", false),
            unknowns: by("persistence").length ? [] : ["No persistence found; items may not survive rejoining."],
        });
    }
    if (shops.length > 0) {
        journeys.push({
            id: "J-shop",
            scenario: "shop",
            title: "Does the shop explain costs and outcomes?",
            profiles: ["first-time", "casual", "accessibility"],
            rationale: `Shop/upgrade systems detected: ${shops.map((m) => m.name).join(", ")}.`,
            steps: [
                step(1, "Open the shop", "Entry point is discoverable", ids(uiEntries)),
                step(2, "Try to buy without enough currency", "Clear 'not enough' feedback, no silent failure", ids(shops)),
                step(3, "Buy with enough currency", "Currency decreases by the listed price; item effect applies", ids(shops)),
            ],
            evidence: ids([...shops, ...uiEntries]),
            levels: levelsFor("shop", false),
            unknowns: [],
        });
    }
    const persistence = by("persistence");
    if (persistence.length > 0 || lifecycle.length > 0) {
        journeys.push({
            id: "J-session-flow",
            scenario: "session-flow",
            title: "Can a player recover from dying, leaving and rejoining?",
            profiles: ["progression", "collector", "casual"],
            rationale: "Lifecycle and persistence code exists; losing progress is one of the most damaging failures.",
            steps: [
                step(1, "Die or reset", "Respawn at a sensible place with progress intact", ids(lifecycle.filter((m) => /dies|spawn/i.test(m.name)))),
                step(2, "Leave the game", "Data is saved", ids(persistence)),
                step(3, "Rejoin", "Data is loaded and matches", ids(persistence)),
            ],
            evidence: ids([...persistence, ...lifecycle]),
            levels: levelsFor("session-flow", false),
            unknowns: persistence.length ? [] : ["No persistence code found."],
        });
    }
    const multi = [...by("round"), ...by("team")];
    if (multi.length > 0) {
        journeys.push({
            id: "J-multiplayer",
            scenario: "multiplayer",
            title: "Can several players complete a round together?",
            profiles: ["social", "competitive"],
            rationale: `Multiplayer systems detected: ${multi.map((m) => m.name).join(", ")}.`,
            steps: [
                step(1, "Two or more clients join", "Both see the same round state", ids(multi)),
                step(2, "A round starts and ends", "Winners/rewards are applied once per player", ids(multi)),
                step(3, "A player joins mid-round", "Late joiner gets a clear state, not a broken one", ids(lifecycle)),
            ],
            evidence: ids(multi),
            levels: levelsFor("multiplayer", false),
            unknowns: ["Needs a multi-client Studio test (Test > Clients and Servers) for live evidence."],
        });
    }
    const remotes = by("remote");
    if (remotes.length > 0) {
        journeys.push({
            id: "J-adversarial",
            scenario: "adversarial",
            title: "Can a client change server-authoritative state?",
            profiles: ["adversarial"],
            rationale: `${remotes.length} remote(s) accept client input.`,
            steps: [
                step(1, "Fire each remote with forged arguments", "Server rejects invalid types and ranges", ids(remotes)),
                step(2, "Spam reward remotes", "Rate limits prevent farming", ids(remotes)),
            ],
            evidence: ids(remotes),
            levels: levelsFor("adversarial", false),
            unknowns: [],
        });
    }
    return journeys;
}
