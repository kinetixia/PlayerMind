export function coverageLines(contracts, limit) {
    if (!contracts?.coverage)
        return [];
    const { remotes: r, coverage: c } = contracts;
    if (!r.handlers && !c.dependencies && !c.dynamic)
        return [];
    return [
        `Code · handlers ${r.followed}/${r.handlers} followed · ${c.dynamic} dynamic connections · imports ${c.resolved}/${c.dependencies} resolved · ${c.criticalUnknown} critical gaps`,
        ...c.reasons.slice(0, limit).map(s => "UNKNOWN · " + s),
        ...(c.reasons.length ? ["Trace the runtime binding and retest in a private Studio place."] : []),
    ];
}
