// An explicit, aggregate-only import. No player identifiers, arbitrary labels,
// file paths or raw CSV rows are accepted in the result.
import { timestampId } from "./util/hash.js";
import { metricReport } from "./report/metrics.js";
import { readFileNoFollow, writeTextAtomic } from "./util/fsSafe.js";
import { IgnoreMatcher } from "./util/ignore.js";
import { SENSITIVE_PATTERNS } from "./util/redact.js";
import { simulateEconomy } from "./economy/simulate.js";
import { loadProfiles } from "./profiles/index.js";
import { Engine } from "./engine.js";
const days = ["d1", "d7", "d30"];
const calibrationColumns = ["buyers", "first_purchase_seconds", "tutorial_completions", "apm_p25", "apm_p50", "apm_p75"];
const columns = new Set([...calibrationColumns, "cohort", "players", "sessions", "session_seconds", ...days]);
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
    if (header.includes("buyers") !== header.includes("first_purchase_seconds"))
        throw new Error("Provide buyers and their total first_purchase_seconds together.");
    const paces = header.filter(k => k.startsWith("apm_"));
    if (paces.length && paces.length !== 3)
        throw new Error("Provide all three cohort pace quartiles.");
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
        if (header.includes("buyers")) {
            const buyers = count("buyers"), seconds = count("first_purchase_seconds");
            if (buyers > players || (!buyers && seconds))
                throw new Error(`Invalid purchase totals in row ${row}.`);
        }
        if (header.includes("tutorial_completions") && count("tutorial_completions") > players)
            throw new Error(`Invalid tutorial completions in row ${row}.`);
        const pace = paces.length ? ["apm_p25", "apm_p50", "apm_p75"].map(count) : undefined;
        if (pace && (pace[0] > pace[1] || pace[1] > pace[2] || pace[2] > 6000))
            throw new Error(`Invalid cohort pace in row ${row}.`);
        return { date, players, retention, meanSessionSeconds, pace };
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
        return { day, eligible, returned, rate: eligible ? returned / eligible : null, interval95: wilson95(returned, eligible) };
    });
    const buyers = totals.get("buyers"), completed = totals.get("tutorial_completions");
    const calibration = header.some(k => calibrationColumns.includes(k)) ? {
        buyers, meanPurchaseSeconds: buyers ? totals.get("first_purchase_seconds") / buyers : null,
        tutorial: completed === undefined ? undefined : { rate: completed / players, interval95: wilson95(completed, players) },
        pace: paces.length ? [0, 1, 2].map(i => cohorts.reduce((sum, c) => sum + c.players * c.pace[i], 0) / players) : undefined,
    } : undefined;
    return { players, cohorts, retention, sessions, calibration, meanSessionSeconds: sessions ? totals.get("session_seconds") / sessions : null, steps };
}
// Wilson score interval for a binomial proportion. Empty cohorts have no interval.
export function wilson95(success, total) {
    if (!total)
        return null;
    const z = 1.959963984540054;
    const p = success / total;
    const center = p + z ** 2 / (2 * total);
    const half = z * Math.sqrt((p * (1 - p) + z ** 2 / (4 * total)) / total);
    const scale = 1 + z ** 2 / total;
    return { low: success ? Math.max(0, (center - half) / scale) : 0, high: success === total ? 1 : Math.min(1, (center + half) / scale) };
}
function delta(a, b, scale = 1) {
    return a == null || b == null ? null : Number(((b - a) * scale).toFixed(6));
}
export function compareMetrics(a, b) {
    const warnings = [];
    const dates = new Set(a.cohorts.map((c) => c.date));
    const overlap = b.cohorts.filter((c) => dates.has(c.date)).length;
    if (overlap)
        warnings.push(`${overlap} cohort date(s) appear in both exports. Check for overlapping players.`);
    const retention = days.flatMap((day) => {
        const before = a.retention.find((d) => d.day === day);
        const after = b.retention.find((d) => d.day === day);
        if (!before && !after)
            return [];
        return [{ day, before: before ?? null, after: after ?? null, deltaPoints: delta(before?.rate, after?.rate, 100) }];
    });
    const comparable = a.steps.length === b.steps.length && a.steps.every((step, i) => step.journey === b.steps[i]?.journey);
    if (!comparable)
        warnings.push("Funnel order or steps differ. Drop-off changes are omitted.");
    const steps = comparable ? a.steps.map((step, i) => ({
        journey: step.journey, before: step.lossRate, after: b.steps[i].lossRate,
        deltaPoints: delta(step.lossRate, b.steps[i].lossRate, 100),
    })) : [];
    return { retention, steps, overlap, warnings, meanSessionDeltaSeconds: delta(a.meanSessionSeconds, b.meanSessionSeconds) };
}
async function readImport(e, file) {
    if (/^(?:con|prn|aux|nul|com\d|lpt\d)\./i.test(file) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}\.csv$/i.test(file) || new IgnoreMatcher().addPatterns(SENSITIVE_PATTERNS).ignores(file.toLowerCase(), false)) {
        throw new Error("Pass a plain aggregate CSV filename from .playermind/imports/.");
    }
    const bytes = await readFileNoFollow(e.ws.p("imports", file), 1_000_000);
    return bytes.toString("utf8");
}
// These are scenarios based on weighted cohort quartiles. They cannot
// reconstruct individual behavior or pooled percentiles from aggregates.
export function calibrate(result, model, base) {
    const c = result.calibration;
    if (!c || !model?.items.length || !base)
        return null;
    const seconds = (p) => simulateEconomy(model, p).discreteSecondsToFirstItem;
    const modeled = seconds(base);
    const observed = c.meanPurchaseSeconds;
    const scenarios = (c.pace ?? [base.params.actionsPerMinute]).map(actionsPerMinute => {
        const params = { ...base.params, actionsPerMinute, sessionMinutes: (result.meanSessionSeconds ?? base.params.sessionMinutes * 60) / 60 };
        const first = seconds({ ...base, params });
        return { actionsPerMinute, seconds: first, withinSession: first === null ? null : first <= params.sessionMinutes * 60 };
    });
    const drift = observed === null || modeled === null ? null : modeled - observed;
    return { profile: base.id, modeled, observed, drift, scenarios };
}
function describe(result, label, preview) {
    const pct = (p) => p === null ? "unknown" : `${(100 * p).toFixed(2)}%`;
    const lines = [
        `# ${label} · ${result.players} players in ${result.cohorts.length} cohorts`,
        `${result.cohorts[0].date} to ${result.cohorts.at(-1).date}. Rates use only cohorts with a reported value for that day.`,
    ];
    for (const row of result.retention) {
        const range = row.interval95;
        lines.push(`- ${row.day.toUpperCase()} · ${pct(row.rate)} (${row.returned} of ${row.eligible} eligible)${range ? ` · Wilson 95% ${pct(range.low)}–${pct(range.high)}` : ""}`);
    }
    if (result.meanSessionSeconds !== null)
        lines.push(`- Mean session · ${result.meanSessionSeconds.toFixed(1)} seconds over ${result.sessions} sessions`);
    const c = result.calibration;
    if (c?.tutorial)
        lines.push(`Tutorial · ${pct(c.tutorial.rate)} completed · Wilson 95% ${pct(c.tutorial.interval95.low)}–${pct(c.tutorial.interval95.high)}`);
    if (c?.buyers !== undefined)
        lines.push(`First purchase · ${c.meanPurchaseSeconds?.toFixed(2) ?? "unknown"} s among ${c.buyers} buyers. Nonbuyers excluded.`);
    if (preview) {
        lines.push(`Model · ${preview.profile} · first affordable item ${preview.modeled ?? "unknown"} s · ${preview.drift == null ? "unknown difference" : preview.drift === 0 ? "same time" : "DIFF " + preview.drift.toFixed(2) + " s vs buyers"}`);
        for (const s of preview.scenarios)
            lines.push(`- ${s.actionsPerMinute.toFixed(2)} actions/min · ${s.seconds ?? "unknown"} s · within session ${s.withinSession ?? "unknown"}`);
        lines.push("Scenarios use player-weighted cohort quartiles when supplied. Affordability can precede a purchase. No live test or retention prediction.");
    }
    if (result.steps.length)
        lines.push("", "## Funnel in CSV column order");
    for (const step of result.steps)
        lines.push(`- ${step.journey} · ${step.reached} reached, ${step.lost} lost (${pct(step.lossRate)} of previous step)${step.available ? "" : " · journey absent from current index"}`);
    return lines;
}
export async function opMetrics(root, file, opts = {}) {
    const e = new Engine(root);
    await e.requireInit();
    if (opts.compare === file)
        throw new Error("Choose two different exports.");
    const a = await readImport(e, file);
    const b = opts.compare === undefined ? undefined : await readImport(e, opts.compare);
    const { journeys, index } = await e.current();
    const available = new Set(journeys.map((j) => j.id));
    const result = aggregateMetrics(a, available);
    const variant = b === undefined ? undefined : aggregateMetrics(b, available);
    const profile = result.calibration || variant?.calibration ? (await loadProfiles(e.ws)).profiles.find(p => p.id === "first-time") : undefined;
    const preview = calibrate(result, index.economy, profile);
    const after = variant ? calibrate(variant, index.economy, profile) : null;
    const lines = describe(result, variant ? "Baseline" : "Imported aggregates", preview);
    const comparison = variant && compareMetrics(result, variant);
    if (variant && comparison) {
        lines.push("", ...describe(variant, "Variant", after), "", "## Change from baseline");
        const fmt = (n, unit) => n === null ? "unknown" : `${n > 0 ? "+" : ""}${n.toFixed(2)} ${unit}`;
        for (const row of comparison.retention)
            lines.push(`- ${row.day.toUpperCase()} · ${fmt(row.deltaPoints, "pp")}`);
        for (const s of comparison.steps)
            lines.push(`- ${s.journey} drop-off · ${fmt(s.deltaPoints, "pp")}`);
        if (comparison.meanSessionDeltaSeconds !== null)
            lines.push(`- Mean session · ${fmt(comparison.meanSessionDeltaSeconds, "seconds")}`);
        lines.push(...comparison.warnings);
    }
    lines.push("The CSV supplies the counts. Wilson intervals assume independent players. Changes are descriptive and cannot establish cause.");
    let report;
    if (opts.report) {
        const name = timestampId("cohorts") + ".html";
        await e.ws.assertSafe();
        await writeTextAtomic(e.ws.p("reports", name), metricReport(result, variant, comparison, preview, after));
        report = ".playermind/reports/" + name;
        lines.push("Report saved to " + report);
    }
    return { text: lines.join("\n"), data: { ...result, variant, comparison, preview, after, report } };
}
