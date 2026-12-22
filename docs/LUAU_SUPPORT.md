# What PlayerMind reads in Luau

The findings on this page come from reading Luau, not from running it. Only the [rehearsal](../USAGE.md#22-rehearsal-without-studio) runs code, in a sandbox. PlayerMind has two readers, both written for this project:

- a **tokenizer** (`src/luau/lexer.ts`) that turns source into names, keywords, numbers, strings and operators with line numbers, so comments and strings never leak into pattern matching;
- a **constant reader** (`src/luau/table.ts`) that evaluates literal tables and simple arithmetic in config modules (prices, rewards, drop weights) without executing anything.

Everything else (remote handlers, DataStore calls, function summaries, call chains) is pattern matching on tokens in `src/analyze/fileAnalysis.ts`. It is not a full parser, and it doesn't build a syntax tree.

## Callback resolution

The server analysis supports initialized typed locals with qualified types, nested tables, type packs, function types, unions, intersections and `typeof` expressions. The bounded reader tracks nested delimiters. It follows up to eight links among stable local aliases and recognizes literal tables containing local function references. It also follows direct table fields, separate function assignments, simple aliases and local string keys. It discards uncertain bindings after a write, escape or shadow. An unresolved indexed connection is recorded as dynamic. Indirect factories, arbitrary table mutation, nested modules and generated keys can require manual inspection. This is a conservative token analysis with no game execution. See [coverage and limitations](EVIDENCE.md).

## Supported

| Syntax | Tokenizer | Notes |
|---|---|---|
| Comments `--`, `--[[ ]]`, `--[==[ ]==]` | yes | skipped, line numbers kept |
| Strings `"..."`, `'...'`, escapes (`\n`, `\x41`, `\u{1F600}`, `\65`, `\z`) | yes | unterminated strings stop at the end of the line |
| Long strings `[[...]]`, `[==[...]==]` | yes | |
| Interpolated strings `` `a {b} c` `` | yes | read as one string; nested strings and braces inside `{}` are handled (32 levels) |
| Numbers: `0x1F`, `0b1010`, `1_000_000`, `1e6`, `.5` | yes | |
| Compound assignment `+= -= *= /= //= %= ^= ..=` | yes | `+=` on a currency counts as a write |
| Floor division `//`, type cast `::`, `->`, `?`, `|`, `&` | yes | |
| `type`, `export`, `continue` as names (`type(x)`, `t.type`, `continue = 1`) | yes | contextual keywords, since 0.5.0 |
| Type annotations, generics, `export type`, `typeof` | yes | read as tokens; types are not checked |
| `if a then b else c` expressions | yes | tokens only |
| Attributes `@native`, `@checked` | yes | `@` is skipped |
| `--!strict`, `--!native` | yes | comments |

The constant reader understands: table constructors (array, `key =` and `[key] =` entries), numbers, strings, booleans, `nil`, unary minus, `+ - * / // % ^`, parentheses, references to earlier module-level constants (`local BASE = 10; Price = BASE * 3`), and later field assignments (`Config.Shop.Price = 50`). Anything else becomes an opaque expression and is never guessed.

## Shared request handlers

Since 0.21.0 the security audit follows client requests through a function or table that many of them share:

| Shape | Followed |
|---|---|
| `listen("Buy", function(player, id) ... end)`, where `listen` connects the function, also through `pcall` or `task.spawn` | yes, in the same file or a required module |
| `Net.on("Buy", handler)` that stores the handler in a table, and one remote that looks it up | yes |
| `local h = if Handlers[name] then Handlers[name] else nil`, and an entry that keeps its function in a field, such as `h.run(player, ...)` | yes, since 0.22.0 |
| `Actions[action](player, ...)` with the actions in a table, here or in a required module | yes |
| `for name, fn in Handlers do Remotes[name].OnServerEvent:Connect(fn) end` | yes |
| `Connect(guarded(function(player, id) ... end))` | the handler is read, but nothing is claimed about unchecked values, because `guarded` may check them |
| Handlers loaded by name at run time, or a shared function behind another shared function | no, listed as not followed |

The handler has to get the player first. A check of the values inside the shared function counts for all requests, but how good it is isn't judged.

## Not supported, and what happens

| Case | Effect |
|---|---|
| Values computed by function calls (`math.floor(x * 1.5)`, `getPrice(i)`) or loops | the value stays unknown; economy models skip it |
| Expressions inside interpolated strings | not analysed (`` `{DataStore:GetAsync(k)}` `` isn't seen as a DataStore call) |
| Code built at run time (`loadstring`, `require` of a computed path) | `require` is marked `dynamic` and reported as unresolved |
| Metatables and `__index` inheritance | a method found only through a metatable isn't resolved; a call chain through it stops (and says so) |
| Real type checking | types are ignored; `x: number` doesn't count as a check that `x` is a number (at run time it isn't one) |
| Explicit reward multiplier updates | Recognises forms such as `clickMultiplier *= item.Multiplier`, `clickMultiplier = clickMultiplier * item.Multiplier` and `coinMultiplier = math.max(coinMultiplier, item.Multiplier)`. Client and library code are excluded from this decision. Unclear or conflicting evidence falls back to the highest multiplier |
| XML exports | With `readXml` enabled, selected saved instances inform the index. Script bodies in exports remain opaque |
| Scripts that exist only in Studio | read from the open place with `/playermind:start studio` |
| Binary files (`.rbxl`, `.rbxm`) | read by the rehearsal, not by the code checks, which list them as excluded |

## When it can't read something

- A file the analyser can't handle (or that disappears between the scan and its analysis) is skipped, and the analysis says `Partial analysis: N script(s) could not be analysed` with the file names. The rest of the project is still analysed.
- A call chain that stops at the depth limit (6 calls, `maxCallDepth` in config) or the work budget is reported as partial, not as safe.
- Every finding carries `limits` when the rule knows where it stops looking.

## Robustness

Fuzzed for 0.6.0 with 20,000 nested tables, parentheses and `if` blocks, 5,000 nested functions, 5,000 nested interpolated strings, a 200,000-term expression and random symbol soup: no crash, each under 0.2 s. The tokenizer always moves forward, so it terminates on any input.

## Compatibility tests

`test/luau.test.ts` and `test/audit-060.test.ts` ("modern Luau syntax is read without losing the finding around it") cover the constructs above on real-shaped code: a typed remote handler with `--!strict`, `export type` with generics, interpolation with nested backticks, long strings, `@native`, `::` casts and `//`.
