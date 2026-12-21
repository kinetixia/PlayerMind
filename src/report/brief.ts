import { coverageLines } from "./coverage.js";
// Compact MCP views. Keep the provenance and the source of each claim.
// CLI users can request the same views with --brief.
import type { AnalyzeResult } from "../engine.js";
import type { Journey, Mechanic, SourceRef } from "../types.js";
import { byImpact } from "./verdict.js";

const clip = (s: string, n: number) => s.length <= n ? s : s.slice(0, n - 1) + "…";
const ref = (s?: SourceRef) => s ? `${clip(s.file, 180)}:${s.lineStart}` : "no source";

export function shortMechanic(m: Mechanic) {
  const p = m.provenance;
  return `${clip(m.name, 90)} [${p.status}/${p.confidence}] ${ref(p.sources[0])}${p.sources.length > 1 ? " +" + (p.sources.length - 1) : ""}`;
}

export function overview({ index, findings, journeys }: AnalyzeResult): string {
  const g = index.gameType;
  const lines = [
    `Game type: ${g.type} (${g.confidence}) · ${index.stats.luauFiles} Luau · ${index.mechanics.length} mechanics · ${findings.length} findings`,
  ];
  const partial = index.unknowns.filter((s) => s.startsWith("Partial analysis:"));
  if (partial.length) lines.push(`INCOMPLETE (${partial.length}) ${clip(partial[0]!, 220)}`);
  if (index.xml?.length) lines.push(`${index.xml.length} XML exports. Saved state only.`);
  lines.push(...coverageLines(index.contracts, 1));
  const p = index.contracts?.persistence;
  if (p?.dataStores || p?.sessionLibrary) lines.push(`Shutdown · ${p.shutdown ?? "unknown"} · completion NOT_VERIFIED`);
  const receipts = index.contracts?.receipts?.filter(r => r.durability === "NOT_VERIFIED") ?? [];
  if (receipts.length) lines.push(`${receipts.length} receipt handler(s) · durable grants NOT_VERIFIED · see security`);
  const groups = new Map<string, Mechanic[]>();
  for (const m of index.mechanics) {
    const group = groups.get(m.kind) ?? [];
    group.push(m);
    groups.set(m.kind, group);
  }
  let omitted = 0, used = 0;
  for (const [kind, items] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const names: string[] = [];
    for (const m of items.slice(0, 5)) {
      const row = shortMechanic(m);
      if (used + row.length > 3600) break;
      names.push(row);
      used += row.length;
    }
    omitted += items.length - names.length;
    if (names.length) lines.push(`- ${kind}: ${names.join("; ")}`);
  }
  if (omitted) lines.push(`${omitted} more mechanics. Use query to filter or page.`);
  const e = index.economy;
  if (e) lines.push(`Model (${e.confidence}) ${clip(e.currency ?? "?", 50)} · start ${e.startingAmount} · reward/action ${e.rewardPerAction ?? "?"} · passive/s ${e.passiveIncomePerSecond ?? "?"} · ${e.items.length} prices${e.items.length ? " from " + e.items[0]!.cost : ""}`);
  const unresolved = index.requires.filter((r) => r.status === "unresolved").length;
  if (unresolved) lines.push(`${unresolved} unresolved requires`);
  for (const f of [...findings].sort(byImpact).slice(0, 4)) {
    lines.push(`${f.severity.toUpperCase()} [${f.provenance.status}/${f.provenance.confidence}] ${clip(f.title, 130)} · ${ref(f.provenance.sources[0])}`);
  }
  if (findings.length > 4) lines.push(`${findings.length - 4} more findings. See friction.`);
  if (journeys.length) lines.push("Journeys " + journeys.map((j) => j.id).join(", "));
  const unknowns = index.unknowns.filter((s) => !s.startsWith("Partial analysis:"));
  for (const u of unknowns.slice(0, 3)) lines.push("Unknown · " + clip(u, 170));
  if (unknowns.length > 3 || partial.length > 1) lines.push("More scan limitations. Request full=true.");
  return lines.join("\n");
}

export function shortJourneys(journeys: Journey[]) {
  return ["A code · B model or tests · C Studio. Available levels only.",
    ...journeys.map((j) => {
      const gaps = j.steps.filter((s) => !s.evidence.length).map((s) => s.n);
      return `${j.id} ${j.title} [${j.levels.map((l) => l[0]).join("/")}] ${j.profiles.join(", ")}${gaps.length ? " · no evidence at step " + gaps.join(", ") : ""}`;
    })].join("\n");
}
