import type { CodeContracts } from "../types.js";

export function coverageLines(contracts: CodeContracts | undefined, limit: number) {
  if (!contracts?.coverage) return [];
  const { remotes: r, coverage: c } = contracts;
  if (!r.handlers && !c.dependencies && !c.dynamic) return [];
  return [
    `Code · handlers ${r.followed}/${r.handlers} followed · ${c.dynamic} dynamic connections · imports ${c.resolved}/${c.dependencies} resolved · ${c.criticalUnknown} critical gaps`,
    ...(contracts.unverifiedWrites ? [`NOT_VERIFIED · ${contracts.unverifiedWrites} write(s) need a server decision`] : []),
    ...(contracts.writes ?? []).filter(w=>w.unknown).slice(0,limit).map(w=>
      `${w.file}:${w.line} · ${w.target} · type ${w.typeChecked}, finite ${w.finiteChecked}, bounds ${w.boundsChecked} · verify server authority${w.existsOnly ? ". Checked so far: the entry exists, not whose it is" : ""}${w.customValidator ? " and inspect the validator" : ""}`),
    ...c.reasons.slice(0, limit).map(s => "UNKNOWN · " + s),
    ...(c.reasons.length ? ["Trace the runtime binding and retest in a private Studio place."] : []),
  ];
}
