const RULE = {
    "undefined-name": "logic/undefined-name", "lost-assignment": "logic/lost-assignment", "dead-fallback": "logic/dead-fallback", "fixed-comparison": "logic/fixed-comparison",
    "same-check-twice": "logic/same-check-twice", "unknown-class": "logic/unknown-class", "layout-order-ignored": "ui/layout-order-ignored", "stale-character": "logic/stale-character",
    "window-too-big": "ui/window-too-big", "player-table": "logic/player-table-kept", "loaded-not-saved": "data/loaded-not-saved", "save-key-name": "data/save-key-uses-name", "owner-unchecked": "logic/owner-unchecked", "shared-template": "logic/shared-template", "after-destroy": "logic/used-after-destroy", "shared-cooldown": "logic/shared-cooldown",
    "late-join": "logic/players-missed", "memory-cooldown": "data/cooldown-not-saved", "votes-again": "integrity/votes-counted-again", "placed-by-client": "integrity/position-from-client", "saved-as-sent": "integrity/client-table-saved",
    "touch-pays": "logic/touch-pays-again", "granted-anyway": "monetization/granted-without-item", "join-unprotected": "logic/join-can-stop", "trade-unchecked": "integrity/trade-unchecked", "paid-first": "integrity/paid-before-removed",
    "timer-cut-short": "logic/timer-cut-short", "past-the-last": "logic/past-the-last-level", "text-too-early": "ui/text-set-too-early",
    "exact-price": "logic/exact-price-refused", "record-not-kept": "logic/record-not-kept", "gui-vanishes": "ui/gone-after-death", "made-without-limit": "integrity/objects-without-limit", "leavers-stay": "logic/round-waits-for-leavers", "no-character": "logic/loop-needs-character", "field-not-saved": "data/field-not-saved",
    "never-marked": "integrity/code-never-used-up", "same-one-twice": "integrity/same-item-twice", "entry-again": "integrity/equipped-again", "paid-refused": "logic/paid-then-refused", "saved-anyway": "data/failed-save-forgotten", "shared-lists": "data/new-players-share-lists", "stage-goes-back": "logic/checkpoint-goes-back",
    "in-list-twice": "logic/player-in-list-twice", "paid-overwritten": "logic/paid-and-overwritten", "day-too-short": "logic/daily-wait-too-short", "paid-for-asking": "integrity/paid-for-asking", "touch-stacks": "logic/touch-stacks", "notice-stays": "ui/notices-pile-up", "never-cleared": "logic/paid-again-next-round", "relay-without-limit": "integrity/broadcast-without-limit", "place-without-prize": "logic/more-places-than-prizes", "worse-for-more": "economy/worse-for-more",
    "fixed-range": "logic/fixed-condition", "key-case": "logic/key-never-found", "list-hole": "logic/hole-in-list", "sold-at-loss": "economy/one-sells-differently", "loop-ends": "logic/loop-ends-for-all",
};
export const SLIP_LIMITS = {
    "logic/undefined-name": "Reported when a local with this name is declared further down, or when it is the only unknown name in the file and nearly matches a local. Other unknown names stay quiet, because module loaders can inject them.",
    "logic/lost-assignment": "Files that use getfenv, setfenv or loadstring are skipped.",
    "logic/dead-fallback": "Covers text joined with .. and tostring() on the left of or.",
    "logic/fixed-comparison": "Reported only when the right side is text, a number, nil or an Enum item.",
    "logic/same-check-twice": "Compares conditions without function calls.",
    "logic/unknown-class": "Reported only when the name nearly matches a class known to this playermind version. A new Roblox class or a class of your own can look like one.",
    "logic/stale-character": "Looks at variables of client scripts that keep running after a respawn. If players never respawn in this game, nothing goes wrong.",
    "logic/limit-never-set": "Looks for the field name in every script of the project. A name that also appears as text stays quiet, because a data library could set it by path.",
    "logic/refusal-ignored": "Follows calls through require and inside one file. A caller that compares the balance itself stays quiet.",
    "logic/settings-changed": "Follows locals back to a require. Only modules without any function count as settings.",
    "logic/shared-template": "Looks for a table with written-down fields that a function for one player takes without copying it, and then changes or keeps.",
    "logic/used-after-destroy": "Looks at statements of the same block.",
    "logic/shared-cooldown": "Looks at script-level times that are compared and set in a function for one player. A pause for the whole server can be intended.",
    "logic/argument-missing": "Follows calls through require and inside one file, and only calls without any value.",
    "logic/name-sent-wrong": "Reported only when the name nearly matches an entry of a table and appears nowhere else in the project.",
    "logic/flag-never-read": "Looks for the field name in every script of the project. A name that also appears as text stays quiet.",
    "logic/owner-unchecked": "Looks at one file. If players may take from each other in this game, nothing is wrong.",
    "logic/player-table-kept": "Looks at tables of server scripts that are used only with an index in their own file.",
    "data/loaded-not-saved": "Reported only for a file with one GetAsync result and one saved table whose fields can all be read.",
    "data/save-key-uses-name": "Looks at keys written directly in the data store call.",
    "logic/players-missed": "Looks for GetPlayers anywhere in the file, and at waits in the script itself, not in functions it calls. If the map and the wait are short, it happens mostly in Studio and on new servers.",
    "data/cooldown-not-saved": "Looks at pauses of an hour or more that are kept in one table of the script and used nowhere else in it.",
    "integrity/votes-counted-again": "Looks at messages, functions and counters with a name like vote, ballot, poll or like.",
    "integrity/position-from-client": "Looks for a distance check in the same handler. A function that gets the position counts as a check.",
    "integrity/client-table-saved": "Looks at one file and at values that nothing in the handler reads before they are stored.",
    "logic/touch-pays-again": "Any flag, time, removal or call of another function in the handler counts as a pause.",
    "monetization/granted-without-item": "Looks at one variable that is tested once in ProcessReceipt.",
    "logic/join-can-stop": "Looks at calls written directly in the PlayerAdded handler.",
    "integrity/trade-unchecked": "Looks at one function that takes from one entry of a table and gives to another. A check in the function that calls it isn't seen.",
    "integrity/paid-before-removed": "Looks at statements of the same block. A lock that is set before counts as care.",
    "logic/timer-cut-short": "Looks at one function and fixed values. If the action can't be repeated while it runs, ignore this.",
    "logic/past-the-last-level": "Looks at names like level, stage or tier. A check in another function isn't seen.",
    "ui/text-set-too-early": "Looks at statements of the same block, outside loops.",
    "logic/exact-price-refused": "Reported only when the same amount is compared and then taken away.",
    "logic/record-not-kept": "Looks for a name like most, best or closest that starts with a number and is never written again.",
    "ui/gone-after-death": "Looks at scripts that keep running after a respawn, and stays quiet when the file mentions ResetOnSpawn or CharacterAdded. If players never respawn in this game, nothing goes wrong.",
    "integrity/objects-without-limit": "Any count, price, time, table entry or call of a function of the file counts as a limit.",
    "logic/round-waits-for-leavers": "Stays quiet when the file mentions PlayerRemoving or Parent.",
    "logic/loop-needs-character": "Looks at loops of the script itself, and stays quiet when the file checks a Character anywhere.",
    "data/field-not-saved": "Looks at one file with one save that copies the player's data field by field. Values that are meant to last one visit can look the same.",
    "integrity/code-never-used-up": "Looks at one file. A function that gets the code after the check could write it down, so it keeps this quiet.",
    "integrity/same-item-twice": "Looks at two values from the client that pick entries of the same list, one of which is removed.",
    "integrity/equipped-again": "Looks at handlers and lists with a name like equip, active or team.",
    "logic/paid-then-refused": "Looks at one function, and at refusals that compare something with a limit or a count.",
    "data/failed-save-forgotten": "Looks at names like Dirty, Changed or Saved after a pcall of SetAsync or UpdateAsync.",
    "data/new-players-share-lists": "Looks at one file. A list that gets its own copy later, anywhere in the file, keeps this quiet.",
    "logic/checkpoint-goes-back": "Looks at Touched handlers that take the number from the name of the part. In a game where going back is meant to count, nothing is wrong.",
    "logic/player-in-list-twice": "Looks at one handler. A table entry or a function that gets the player counts as a check.",
    "logic/paid-and-overwritten": "Looks at one handler that takes money and then writes an entry it never read. A check in a function that gets the whole table keeps it quiet.",
    "logic/daily-wait-too-short": "Looks at comparisons with os.time() next to a name like daily, with less than an hour written down.",
    "integrity/paid-for-asking": "Looks at one handler. Any question about the player, the time or a distance keeps it quiet, also when it isn't enough.",
    "logic/touch-stacks": "Looks at WalkSpeed, JumpPower, JumpHeight and MaxHealth in Touched handlers.",
    "ui/notices-pile-up": "Looks at labels and frames that an event puts straight into a ScreenGui of the same script.",
    "logic/paid-again-next-round": "Looks at tables of one script that a loop inside another loop pays out.",
    "integrity/broadcast-without-limit": "Any time, table entry, price or function that gets the player counts as a limit.",
    "logic/more-places-than-prizes": "Looks at lists with a name like prizes or rewards that are read with a counter.",
    "economy/worse-for-more": "Compares written-down numbers with names like speed, damage or income, and only for items without other fields. A look or a sound can be the reason to buy it.",
    "economy/odds-not-100": "Looks at tables with a name like odds or chances, when the project rolls a number from 1 to 100. A last entry that catches the rest on purpose isn't seen.",
    "ui/window-too-big": "Reads sizes written in code. A window that another script scales isn't seen, and a window inside a scrolling area can be fine.",
    "ui/layout-order-ignored": "Looks for SortOrder anywhere in the same file. A layout that is sorted by another script isn't seen.",
};
export function slipText(s) {
    const rule = RULE[s.kind], base = { rule, category: "broken-mechanic", ...(s.other ? { also: s.other } : {}) };
    switch (s.kind) {
        case "undefined-name": return { ...base, severity: "high", title: `"${s.name}" doesn't exist where it is used`,
            evidence: s.other ? `Line ${s.line} uses ${s.name}, but the local is declared on line ${s.other}. Luau looks for a global with that name instead, finds nothing, and the script errors when the line runs.` : `Nothing in this file declares ${s.name}. The closest name is ${s.hint}. The script errors when the line runs.`,
            fix: s.other ? `Declare ${s.name} above its first use, or write "local ${s.name}" near the top and assign it later.` : `Use ${s.hint}, if that is what was meant.` };
        case "lost-assignment": return { ...base, severity: "medium", title: `Setting "${s.name}" here changes nothing`,
            evidence: `Line ${s.line} writes a new global ${s.name}. The code that reads ${s.name} uses the local from line ${s.other}, which stays as it was.`,
            fix: `Declare one ${s.name} where both places can reach it.` };
        case "dead-fallback": return { ...base, severity: "low", title: "The value after \"or\" is never used",
            evidence: s.name === ".." ? `On line ${s.line} the text is joined before "or" is checked, and joined text is never nil. If a part is missing, the script errors instead of using the fallback.` : `On line ${s.line} tostring() always returns text, so a missing value becomes "nil" and the fallback is skipped.`,
            fix: s.name === ".." ? "Put the fallback in parentheses: \"text\" .. (value or \"fallback\")." : "Move the fallback inside: tostring(value or \"fallback\")." };
        case "fixed-comparison": return { ...base, severity: "medium", title: `This condition is always ${s.name === "==" ? "false" : "true"}`,
            evidence: `On line ${s.line} "not" is applied first, so true or false is compared with a value of another kind.`,
            fix: s.name === "==" ? "Write a ~= b, or not (a == b)." : "Write a == b, or not (a ~= b)." };
        case "same-check-twice": return { ...base, severity: "medium", title: "The same condition is checked twice",
            evidence: `On line ${s.line} the condition repeats an earlier part of the same expression. One of them probably should check something else.`, fix: "Compare the parts and correct the copied one." };
        case "unknown-class": return { ...base, severity: "medium", title: `Roblox has no class "${s.name}"`,
            evidence: `Line ${s.line} uses "${s.name}". The closest class is ${s.hint}. A check for an unknown class is never true, and creating one errors.`, fix: `Use "${s.hint}", if that is what was meant.` };
        case "layout-order-ignored": return { ...base, category: "undiscoverable-ui", severity: "low", title: "LayoutOrder has no effect here",
            evidence: `Line ${s.line} sets LayoutOrder, but the layout created on line ${s.other} keeps its default order, which is by name. Items appear alphabetically.`, fix: "Set SortOrder = Enum.SortOrder.LayoutOrder on the layout." };
        case "window-too-big": return { ...base, category: "undiscoverable-ui", severity: "medium", title: `A window of ${s.name} pixels doesn't fit on a phone`,
            evidence: `Line ${s.line} gives it a fixed size in pixels, and nothing in this file adapts it to the screen. Phones in landscape show about 667 x 375 to 932 x 430, so part of the window, often the close button, is outside the screen.`,
            fix: "Size it with UDim2.fromScale and add a UISizeConstraint for large screens, or add a UIScale." };
        case "loaded-not-saved": return { ...base, severity: "high", title: `${s.name} is loaded from the save but never saved`,
            evidence: `Line ${s.line} reads ${s.name} from the save. The table that is written back, on line ${s.other}, has no ${s.name}, so it starts over at every visit.`,
            fix: `Add ${s.name} to the saved table. If it's an old field that was replaced, ignore this.` };
        case "save-key-name": return { ...base, severity: "high", title: "The save belongs to a name, and players can change their name",
            evidence: `${s.name} on line ${s.line} uses the player's name as the key. After a name change the player starts from nothing, and whoever takes the old name gets the save.`,
            fix: "Use player.UserId in the key. Copy existing saves over once, when a player with an old one joins." };
        case "shared-template": return { ...base, severity: "high", title: `All players share the one table "${s.name}"`,
            evidence: `Line ${s.line} uses ${s.name} itself for a player, not a copy. What one player earns or loses is written into the same table that every other player gets.`,
            fix: `Make a copy for every player, for example table.clone(${s.name}). Tables inside it need a copy of their own.` };
        case "after-destroy": return { ...base, severity: "medium", title: `${s.name} is destroyed, and then its Parent is used`,
            evidence: `Destroy() on line ${s.other} sets Parent to nil. Line ${s.line} reads ${s.name}.Parent afterwards, so it gets nil, and what is put there never appears.`,
            fix: `Keep ${s.name}.Parent in a local before the Destroy() call.` };
        case "shared-cooldown": return { ...base, severity: "medium", title: `One player's action makes everybody wait ("${s.name}")`,
            evidence: `Line ${s.line} compares ${s.name} with the clock, and there is only one ${s.name} for the whole server. When one player acts, the others are refused in the same moment.`,
            fix: `Keep a time for every player: ${s.name}[player] = os.clock(), and remove it in PlayerRemoving. If the pause is meant for the whole server, ignore this.` };
        case "owner-unchecked": return { ...base, severity: "medium", title: "A player can take what belongs to somebody else",
            evidence: `Entries of "${s.name}" keep their ${s.hint}. The function around line ${s.line} takes an entry out for the player who asks and never compares the ${s.hint} with that player.`,
            fix: `Stop when entry.${s.hint} isn't the player, before anything is removed or paid. If taking from others is part of the game, ignore this.` };
        case "player-table": return { ...base, severity: "low", title: `"${s.name}" isn't cleaned up when a player leaves`,
            evidence: `Line ${s.line} adds an entry for the player, and nothing in this file removes it. The entry and the Player object stay in memory until the server closes.`,
            fix: `Set ${s.name}[player] = nil in Players.PlayerRemoving.` };
        case "exact-price": return { ...base, severity: "medium", title: "Whoever has exactly enough can't buy",
            evidence: `Line ${s.line} asks for more than ${s.name}, and the same amount is then paid. A player with exactly that much is refused.`, fix: "Compare with >= (or leave with <), so that the exact amount is enough." };
        case "record-not-kept": return { ...base, severity: "medium", title: `"${s.name}" never changes, so the last one wins`,
            evidence: `Line ${s.line} compares every entry with ${s.name}, which stays at its start value from line ${s.other}. Every entry beats it, so the last one is picked, not the best.`, fix: `Set ${s.name} to the new value in the same place where the winner is stored.` };
        case "gui-vanishes": return { ...base, category: "undiscoverable-ui", severity: "medium", title: "This interface is gone after the first death",
            evidence: `Line ${s.line} creates a ScreenGui once. ResetOnSpawn is on by default, so Roblox removes it when the player respawns, and this script doesn't run again.`, fix: `Set ${s.name}.ResetOnSpawn = false before giving it its Parent.` };
        case "made-without-limit": return { ...base, category: "integrity", severity: "medium", title: "Every message makes a new object, without a limit",
            evidence: `Line ${s.line} creates an object for each message from the client. Nothing in the handler counts them, costs something or waits. A cheater can send thousands and stop the server.`, fix: "Count the objects per player and stop at a limit, and ignore messages that come too fast." };
        case "leavers-stay": return { ...base, severity: "medium", title: "A player who leaves can keep the round from ending",
            evidence: `Line ${s.line} waits until ${s.name} is short enough. The list was taken from GetPlayers() on line ${s.other}, and nobody is removed from it when they leave the game.`, fix: `Remove players from ${s.name} in Players.PlayerRemoving, or count only those whose Parent is still Players.` };
        case "no-character": return { ...base, severity: "medium", title: "One player without a character stops this loop for good",
            evidence: `Line ${s.line} uses player.Character directly. While a player loads or respawns it is nil, the line errors, and the loop that runs the game never comes back.`, fix: "Skip players without a character: local character = player.Character, then if character then ... end." };
        case "field-not-saved": return { ...base, category: "data-loss-risk", severity: "medium", title: `${s.name} is part of the player's data but not of the save`,
            evidence: `Line ${s.line} gives every player ${s.name}. The table that is saved, on line ${s.other}, copies the other fields and leaves this one out, so it starts over at every visit.`, fix: `Add ${s.name} to the saved table. If it is meant to last one visit only, ignore this.` };
        case "in-list-twice": return { ...base, category: "integrity", severity: "medium", title: `A player can be in ${s.name} several times`,
            evidence: `Line ${s.line} adds the player for every message, without a look at whether the player is in ${s.name} already. Pressing twice counts as two players.`,
            fix: `Stop when table.find(${s.name}, player) finds the player.` };
        case "paid-overwritten": return { ...base, severity: "medium", title: `Paying a second time overwrites the first (${s.name})`,
            evidence: `Line ${s.other} takes the money and line ${s.line} writes the entry in ${s.name}, whether there was one or not. Who presses twice pays twice and has it once, and what the old entry held is gone.`,
            fix: `Stop before taking the money when there is an entry in ${s.name} already.` };
        case "day-too-short": return { ...base, severity: "medium", title: `A daily wait lasts only ${s.name} seconds`,
            evidence: `Line ${s.line} compares os.time() with ${s.name}. os.time() counts seconds, so this is over after ${s.name} seconds.`,
            fix: "A day has 24 * 60 * 60 seconds." };
        case "paid-for-asking": return { ...base, category: "integrity", severity: "high", title: `A message is enough to get ${s.name}`,
            evidence: `Line ${s.line} pays whoever sends the message. The handler never asks where the player is, how long it took or whether the player got it before. A cheater sends the message in a loop.`,
            fix: "Let the server notice itself that it was earned, for example by the player's position, and pay once." };
        case "touch-stacks": return { ...base, severity: "medium", title: `${s.name} grows with every touch`,
            evidence: `Line ${s.line} changes ${s.name} starting from its present value, and nothing in the handler sets a pause. Touched fires many times while somebody walks over the part, so the effect multiplies.`,
            fix: `Set a fixed value, for example humanoid.${s.name} = 32, or stop when the effect is already on.` };
        case "notice-stays": return { ...base, category: "missing-feedback", severity: "low", title: `Every event leaves another ${s.name} on the screen`,
            evidence: `Line ${s.line} makes a new object each time and puts it into the ScreenGui. Nothing in the function removes it, so they pile up on top of each other.`,
            fix: `Remove it after a moment, for example task.delay(3, function() ${s.name}:Destroy() end), or change the text of one that stays.` };
        case "never-cleared": return { ...base, category: "integrity", severity: "high", title: `${s.name} is paid out again in the next round`,
            evidence: `Line ${s.line} goes through ${s.name} and line ${s.other} pays, inside a loop that repeats. Nothing in the file ever takes an entry out of ${s.name}.`,
            fix: `Call table.clear(${s.name}) after paying.` };
        case "relay-without-limit": return { ...base, category: "integrity", severity: "low", title: "One player can flood everybody with messages",
            evidence: `Line ${s.line} sends something to all players for every message that comes in, without a pause. A cheater who sends a thousand messages makes the server send a thousand to each player.`,
            fix: "Keep a time per player and ignore messages that come too soon." };
        case "place-without-prize": return { ...base, severity: "medium", title: `Whoever comes after the last entry of ${s.name} causes an error`,
            evidence: `Line ${s.line} reads ${s.name} with a counter that goes up for everybody. After the last entry it is nil, and the code goes on as if there were an amount.`,
            fix: `Use ${s.name}[place] or 0, or stop when there is no prize.` };
        case "worse-for-more": return { ...base, category: "confusing-economy", severity: "medium", title: `${s.name} costs more than ${s.hint} and is worse`,
            evidence: `On line ${s.line} ${s.name} has a higher price than ${s.hint} on line ${s.other}, and none of its numbers is better. Whoever saves up for it is disappointed.`,
            fix: `Give ${s.name} a better number or a lower price.` };
        case "fixed-range": {
            const never = s.hint.startsWith("and"), parts = s.hint.split(" ");
            return { ...base, severity: "high", title: `This condition is always ${never ? "false" : "true"} (${s.name})`,
                evidence: parts[1] === "~=" ? `Line ${s.line} asks whether ${s.name} is not the one thing or not the other. It can't be both at once, so one of the two is always true.` : `Line ${s.line} asks for ${s.name} ${parts[1]} ${parts[2]} ${parts[0]} ${parts[3]} ${parts[4]}. ${never ? "No number is both" : "Every number is one of the two"}.`,
                fix: never ? "For a range that goes over the end, such as from 18 to 6 o'clock, write \"or\" instead of \"and\"." : "Write \"and\" instead of \"or\"." };
        }
        case "key-case": return { ...base, severity: "high", title: `Nothing is ever found in ${s.name}`,
            evidence: `Line ${s.line} turns the text into ${s.hint === "lower" ? "lower" : "upper"} case first, but every key of ${s.name} on line ${s.other} has ${s.hint === "lower" ? "capital" : "small"} letters. No text can match.`,
            fix: `Use string.${s.hint === "lower" ? "upper" : "lower"}, or write the keys in ${s.hint === "lower" ? "lower" : "upper"} case.` };
        case "list-hole": return { ...base, severity: "medium", title: `Removing an entry leaves a hole in ${s.name}`,
            evidence: `${s.name} is filled with table.insert, and line ${s.line} sets entry ${s.hint} to nil. The entries behind it don't move up, so #${s.name} and loops can stop at the hole.`,
            fix: `Use table.remove(${s.name}, ${s.hint}).` };
        case "sold-at-loss": {
            const [buy, sell] = s.hint.split(" ").map(Number);
            return { ...base, category: "confusing-economy", severity: sell > buy ? "high" : "medium", title: sell > buy ? `${s.name} sells for more than it costs` : `${s.name} sells for less than it costs`,
                evidence: `On line ${s.line} ${s.name} costs ${buy} and sells for ${sell}. For everything else in this list it is the other way round.`,
                fix: sell > buy ? "Lower the selling price, or players buy and sell it over and over." : "Raise the selling price, or nobody has a reason to buy it." };
        }
        case "loop-ends": return { ...base, severity: "high", title: "One player's turn ends this loop for everybody",
            evidence: `Line ${s.line} returns from inside a loop over the players. That ends the endless loop from line ${s.other} too, so nothing in it ever runs again.`,
            fix: "Use break to stop only the inner loop, or continue for the next player." };
        case "never-marked": return { ...base, category: "integrity", severity: "high", title: `The same reward can be taken again and again (${s.name})`,
            evidence: `Line ${s.line} stops when the entry is already in ${s.name}, but nothing in this file ever writes one into it. So the check never says no, and every request pays.`,
            fix: `Write it down before paying: ${s.name}[...] = true. Save ${s.name} with the player's data.` };
        case "same-one-twice": return { ...base, category: "integrity", severity: "high", title: `One item can count as two (${s.name} and ${s.hint})`,
            evidence: `Line ${s.line} compares the two items that the client picked. Nothing stops ${s.name} and ${s.hint} from being the same number, and an item always equals itself.`,
            fix: `Stop when ${s.name} == ${s.hint}, before anything is removed.` };
        case "entry-again": return { ...base, category: "integrity", severity: "medium", title: `The same item can be added to ${s.name} many times`,
            evidence: `Line ${s.line} puts the item into ${s.name} for every message, without a look at whether it is in there or how many there are. If it gives a bonus, a cheater gets the bonus as often as they like.`,
            fix: `Stop when table.find(${s.name}, item) finds it, and when #${s.name} reached the limit.` };
        case "paid-refused": return { ...base, severity: "high", title: `The player pays and is refused afterwards (${s.name})`,
            evidence: `Line ${s.line} takes the money, and only line ${s.other} checks whether there is room. When there isn't, the function ends and nobody gives the money back.`,
            fix: "Do all checks first, then take the money." };
        case "saved-anyway": return { ...base, category: "data-loss-risk", severity: "high", title: `A failed save counts as done (${s.name})`,
            evidence: `Line ${s.other} tries to save inside pcall. Line ${s.line} then notes that there is nothing left to save, also when it failed. The next save is skipped, and what the player did is lost.`,
            fix: `Change ${s.name} only when pcall returned true.` };
        case "shared-lists": return { ...base, category: "data-loss-risk", severity: "high", title: `New players share one list (${s.hint})`,
            evidence: `Line ${s.line} copies ${s.name} with table.clone, which copies the first level only. ${s.hint} inside it stays the same table for every new player on this server, so what one gets, the others have too, and it is saved for all of them.`,
            fix: `Give each player an own one: data.${s.hint} = table.clone(${s.name}.${s.hint}), or copy every level.` };
        case "stage-goes-back": return { ...base, severity: "medium", title: `Walking back lowers ${s.name}`,
            evidence: `Line ${s.line} sets ${s.name} to the number of whatever checkpoint is touched. Touching an earlier one again takes the later ones away.`,
            fix: `Change it only when the new number is higher.` };
        case "late-join": return { ...base, severity: "medium", title: "Players who join while the server starts are skipped",
            evidence: `The script waits on line ${s.other} and connects PlayerAdded only afterwards, on line ${s.line}. Whoever joined in the meantime never gets this setup, and nothing goes through Players:GetPlayers().`,
            fix: "Connect PlayerAdded first, or put the setup into a function and call it for everybody in Players:GetPlayers() as well." };
        case "memory-cooldown": return { ...base, category: "integrity", severity: "medium", title: `A long wait is forgotten when the player rejoins ("${s.name}")`,
            evidence: `Line ${s.line} makes the player wait for an hour or more, and the time is kept only in ${s.name}, in the memory of this server. On another server the table is empty, so the player can do it again right away.`,
            fix: "Save the time with the player's data (os.time(), not os.clock()), and load it when the player joins." };
        case "votes-again": return { ...base, category: "integrity", severity: "medium", title: `One player can vote as often as they like ("${s.name}")`,
            evidence: `Line ${s.line} counts one more for every message, and the handler never uses the player who sent it. Pressing again, or a script that sends the message in a loop, counts every time.`,
            fix: "Keep one choice per player, for example choice[player] = option, and count the choices at the end. Remove it when the player leaves." };
        case "placed-by-client": return { ...base, category: "integrity", severity: "medium", title: `The client decides where this goes ("${s.name}")`,
            evidence: `Line ${s.line} uses the position that the client sent, and the handler never compares it with where the player is. A cheater can send any place in the map.`,
            fix: `Compare it with the character first: (${s.name} - root.Position).Magnitude must be below a limit. For a CFrame use its Position.` };
        case "saved-as-sent": return { ...base, category: "integrity", severity: "low", title: `What the client sends is saved as it comes ("${s.name}")`,
            evidence: `Line ${s.line} stores ${s.name} without looking at it. A cheater can send a huge or unsavable value, and then this player's save can fail.`,
            fix: "Take over only the fields you know, and check the type and size of each one." };
        case "touch-pays": return { ...base, category: "integrity", severity: "medium", title: `Every touch pays again (${s.name})`,
            evidence: `Line ${s.line} adds ${s.name} in Touched, and nothing in the handler sets a pause or removes the part. Touched fires many times while somebody walks over it.`,
            fix: "Keep a time per player and stop when the last touch was too recent, or remove the part before paying." };
        case "granted-anyway": return { ...base, category: "integrity", severity: "high", title: "A purchase is confirmed although nothing was given",
            evidence: `ProcessReceipt gives the item only if ${s.name} is there, on line ${s.other}. When it isn't, line ${s.line} still returns PurchaseGranted, so Roblox keeps the money and never asks again.`,
            fix: `Return Enum.ProductPurchaseDecision.NotProcessedYet when ${s.name} is missing. Roblox then tries again later.` };
        case "join-unprotected": return { ...base, severity: "medium", title: `${s.name} can stop the setup of a new player`,
            evidence: `Line ${s.line} asks Roblox's servers without pcall. When they don't answer, the call errors, and everything after it in the PlayerAdded handler is skipped for this player.`,
            fix: `Wrap it: local ok, result = pcall(function() return ...:${s.name}(...) end), and go on with a safe default when ok is false.` };
        case "trade-unchecked": return { ...base, category: "integrity", severity: "medium", title: "Nobody checks that the giver still has the item",
            evidence: `Line ${s.line} takes it from one player and line ${s.other} gives it to another, without a look at whether the first one has it at that moment. Whoever sells or uses it before the other side accepts gets it doubled.`,
            fix: "Check both sides again right before the swap, and stop when something is missing. If the function that calls this one checks it, ignore this." };
        case "paid-first": return { ...base, category: "integrity", severity: "high", title: "The money comes before the item is gone",
            evidence: `Line ${s.line} pays, then the code waits, and only line ${s.other} takes the item away. A second request during the wait finds it still there and is paid as well.`,
            fix: "Take the item away first, then pay. Do the waiting part last." };
        case "timer-cut-short": return { ...base, severity: "low", title: `A second use is ended by the first timer ("${s.name}")`,
            evidence: `Line ${s.line} switches ${s.name} on, and the timer around line ${s.other} switches it off, whatever happened in between. If the player uses it again shortly before the end, the new one lasts only a moment.`,
            fix: "Keep the end time per player and switch off only when it has passed, or cancel the old timer with task.cancel." };
        case "past-the-last": return { ...base, severity: "medium", title: `Nothing comes after the last entry of ${s.name}`,
            evidence: `Line ${s.line} uses the next entry of ${s.name} without checking that there is one. At the highest level it is nil, and the script errors.`,
            fix: `Stop when the next entry is nil, and show the player that this is the maximum.` };
        case "text-too-early": return { ...base, category: "undiscoverable-ui", severity: "low", title: `The text shows ${s.name} from before the change`,
            evidence: `Line ${s.line} writes ${s.name} into the text, and line ${s.other} changes it afterwards. The player sees the old value until the text is set again.`,
            fix: "Change the value first, then set the text." };
        case "stale-character": return { ...base, severity: "medium", title: "This script keeps using the first character after a respawn",
            evidence: `"${s.name}" is read once on line ${s.line} and used later, for example on line ${s.other}. The script keeps running when the player respawns, but the variable still points to the removed character.`,
            fix: "Set it again in player.CharacterAdded, or read player.Character inside the function that needs it." };
    }
}
export function missingText(m) {
    const base = { category: "broken-mechanic", severity: "high", ...(m.other ? { also: m.other } : {}) };
    if (m.kind === "refusal")
        return { ...base, rule: "logic/refusal-ignored", title: `${m.name}() can refuse, but nobody looks`,
            evidence: `${m.name}() returns false when there isn't enough. Line ${m.line} ignores the answer and carries on, so a player without the money gets the thing anyway.`,
            fix: `Write "if not ${m.name}(...) then return end" before giving anything.` };
    if (m.kind === "odds")
        return { ...base, category: "confusing-economy", severity: "medium", rule: "economy/odds-not-100", title: `The chances in ${m.name} add up to ${m.param}, not 100`,
            evidence: `The game rolls a number from 1 to 100 and goes through the chances one by one. ${Number(m.param) > 100 ? "The entries that come last are rarer than written, or never come at all." : "Sometimes no entry fits, and the player gets nothing."} pairs() has no fixed order, so which one it is can change.`,
            fix: "Make them add up to 100, or roll up to their sum." };
    if (m.kind === "sent")
        return { ...base, severity: "medium", rule: "logic/name-sent-wrong", title: `The server knows no "${m.name}"`,
            evidence: `Line ${m.line} sends "${m.name}". No table and no other script has that name. The closest one is "${m.param}", so the server most likely ignores the message.`,
            fix: `Send "${m.param}", if that is what was meant.` };
    if (m.kind === "argument")
        return { ...base, rule: "logic/argument-missing", title: `${m.name}() is called without its argument ${m.param}`,
            evidence: `Line ${m.line} passes nothing. The function uses ${m.param} right away and never checks whether it is there, so it gets nil and either errors or finds nothing.`,
            fix: `Pass ${m.param}, as the other callers do.` };
    if (m.kind === "done")
        return { ...base, rule: "logic/limit-never-set", title: `"${m.name}" should stop a second time, but it is never set`,
            evidence: `Line ${m.line} stops when ${m.name} is true. It starts as false, and no script ever sets it, so this can be done again and again.`,
            fix: `Set ${m.name} = true when the action succeeds, before giving the reward.` };
    if (m.kind === "settings")
        return { ...base, severity: "medium", rule: "logic/settings-changed", title: `Playing changes the shared settings in ${m.param}`,
            evidence: `Line ${m.line} writes ${m.name ? `${m.name} ` : ""}into a table that belongs to the module ${m.param}. There is only one of it, so the change counts for every player and every object until the server closes.`,
            fix: "Copy the table with table.clone before changing it, or keep the changing value in a table of its own." };
    if (m.kind === "flag")
        return { ...base, severity: "medium", rule: "logic/flag-never-read", title: `"${m.name}" is set, but nothing ever checks it`,
            evidence: `${m.name} starts as false and turns true on line ${m.line}. No script of the project reads it, so whatever should wait for it doesn't.`,
            fix: `Check ${m.name} where the player uses the thing, for example "if not entry.${m.name} then return end". If it isn't needed any more, remove it.` };
    return { ...base, rule: "logic/limit-never-set", title: `The limit "${m.name}" is checked but never set`,
        evidence: m.kind === "time" ? `Line ${m.line} compares ${m.name} with the clock, and no script writes a new time into it. The wait never starts, so the action can be repeated without a pause.` : `Line ${m.line} checks whether ${m.name} already has an entry, and no script adds one. The action can be repeated as often as the player likes.`,
        fix: m.kind === "time" ? `Set ${m.name} to the current time when the action succeeds.` : `Add the entry to ${m.name} when the action succeeds, before giving the reward.` };
}
