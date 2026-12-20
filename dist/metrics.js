// An explicit, aggregate-only import. No player identifiers, arbitrary labels,
// file paths or raw CSV rows are accepted in the result.
import { readFileNoFollow } from "./util/fsSafe.js";
import { IgnoreMatcher } from "./util/ignore.js";
import { SENSITIVE_PATTERNS } from "./util/redact.js";
import { Engine } from "./engine.js";
const days = ["d1", "d7", "d30"];
const columns = new Set(["cohort", "players", "sessions", "session_seconds", ...days]);
const milestone = /^J-(?:onboarding|first-reward|first-upgrade|progression|shop|inventory|session-flow|multiplayer|adversarial)$/;
// All allowed cells are single numeric values, ISO dates or fixed headers.
// Support quoted scalar exports, including empty cells, and UTF-8 BOM.
function fields(line, row) {
    return line.split(",").map((cell) => {
        const value = cell.trim();
        if (!value.includes('"'))
            return value;
        if (!/^"[^"]*"$/.test(value))
            throw new Error(`Invalid CSV quoting in row ${row}.`);
        return value.slice(1, -1).trim();
    });
}
export function aggregateMetrics(csv, available) {
    const lines = csv.trim().split(/\r\n?|\n/);
    if (lines.length < 2 || lines.length > 5001)
        throw new Error("Provide a header and 1 to 5,000 daily cohorts.");
    const header = fields(lines[0], 1);
    if (!header.includes("cohort") || !header.includes("players") || new Set(header).size !== header.length) {
        throw new Error("Use unique column names including cohort and players.");
    }
    if (header.some((k) => !columns.has(k) && !milestone.test(k)))
        throw new Error("Only aggregate retention, session and journey columns are accepted.");
    if (header.includes("sessions") !== header.includes("session_seconds"))
        throw new Error("Provide sessions together with session_seconds.");
    if (header.length === 2)
        throw new Error("Include at least one retention, session or journey metric.");
    const funnel = header.filter((k) => milestone.test(k));
    const seen = new Set();
    const totals = new Map(header.map((k) => [k, 0]));
    const denominators = new Map();
    const cohorts = lines.slice(1).map((line, i) => {
        const row = i + 2;
        const values = fields(line, row);
        if (values.length !== header.length)
            throw new Error(`Wrong column count in row ${row}.`);
        const date = values[header.indexOf("cohort")];
        if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date || seen.has(date)) {
            throw new Error(`Expected a unique YYYY-MM-DD cohort in row ${row}.`);
        }
        seen.add(date);
        function count(key) {
            const raw = values[header.indexOf(key)];
            const value = Number(raw);
            const total = totals.get(key) + value;
            if (!/^\d+$/.test(raw) || !Number.isSafeInteger(total))
                throw new Error(`Invalid aggregate count for ${key} in row ${row}.`);
            totals.set(key, total);
            return value;
        }
        const players = count("players");
        if (players === 0)
            throw new Error(`Empty cohort in row ${row}.`);
        const retention = {};
        for (const day of days) {
            if (!values[header.indexOf(day)])
                continue;
            const returned = count(day);
            if (returned > players)
                throw new Error(`${day} exceeds players in row ${row}.`);
            retention[day] = returned / players;
            denominators.set(day, (denominators.get(day) ?? 0) + players);
        }
        let previous = players;
        for (const step of funnel) {
            const reached = count(step);
            if (reached > previous)
                throw new Error(`Funnel counts must decrease or stay equal in row ${row}.`);
            previous = reached;
        }
        let meanSessionSeconds = null;
        if (header.includes("sessions")) {
            const sessions = count("sessions");
            const seconds = count("session_seconds");
            if (!sessions && seconds)
                throw new Error(`Session time without sessions in row ${row}.`);
            if (sessions)
                meanSessionSeconds = seconds / sessions;
        }
        return { date, players, retention, meanSessionSeconds };
    }).sort((a, b) => a.date.localeCompare(b.date));
    const players = totals.get("players");
    const sessions = totals.get("sessions") ?? 0;
    let previous = players;
    const steps = funnel.map((journey) => {
        const reached = totals.get(journey);
        const lost = previous - reached;
        const lossRate = previous ? lost / previous : null;
        previous = reached;
        return { journey, available: available.has(journey), reached, lost, lossRate };
    });
    const retention = days.filter((d) => header.includes(d)).map((day) => {
        const eligible = denominators.get(day) ?? 0;
        const returned = totals.get(day);
        return { day, eligible, returned, rate: eligible ? returned / eligible : null };
    });
    return { players, cohorts, retention, meanSessionSeconds: sessions ? totals.get("session_seconds") / sessions : null, steps };
}
export async function opMetrics(root, file) {
    const e = new Engine(root);
    await e.requireInit();
    if (/^(?:con|prn|aux|nul|com\d|lpt\d)\./i.test(file) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}\.csv$/i.test(file) || new IgnoreMatcher().addPatterns(SENSITIVE_PATTERNS).ignores(file.toLowerCase(), false)) {
        throw new Error("Pass a plain aggregate CSV filename from .playermind/imports/.");
    }
    const bytes = await readFileNoFollow(e.ws.p("imports", file), 1_000_000);
    const { journeys } = await e.current();
    const result = aggregateMetrics(bytes.toString("utf8"), new Set(journeys.map((j) => j.id)));
    const pct = (p) => p === null ? "unknown" : `${(100 * p).toFixed(2)}%`;
    const lines = [
        `# Imported aggregates · ${result.players} players in ${result.cohorts.length} cohorts`,
        `${result.cohorts[0].date} to ${result.cohorts.at(-1).date}. Rates use only cohorts with a reported value for that day.`,
    ];
    for (const row of result.retention)
        lines.push(`- ${row.day.toUpperCase()} · ${pct(row.rate)} (${row.returned} of ${row.eligible} eligible)`);
    if (result.meanSessionSeconds !== null)
        lines.push(`- Mean session · ${result.meanSessionSeconds.toFixed(1)} seconds`);
    if (result.steps.length)
        lines.push("", "## Funnel in CSV column order");
    for (const step of result.steps)
        lines.push(`- ${step.journey} · ${step.reached} reached, ${step.lost} lost (${pct(step.lossRate)} of previous step)${step.available ? "" : " · journey absent from current index"}`);
    lines.push("The CSV supplies the counts. Journey names link them to the current project. Drop-off alone cannot establish cause.");
    return { text: lines.join("\n"), data: result };
}
