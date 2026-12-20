function identity(f) {
    const file = "at" in f ? f.at.replace(/:\d+$/, "") : f.provenance.sources[0]?.file;
    return JSON.stringify([file, f.rule, f.title]);
}
// A line insertion changes a location-based ID. First consume exact matches,
// then pair moved occurrences one to one, even with repeated findings.
export function matchFindings(before, after) {
    const matchedBefore = new Set();
    const matchedAfter = new Set();
    function pair(key) {
        const slots = new Map();
        before.forEach((f, index) => {
            if (matchedBefore.has(index))
                return;
            const k = key(f);
            const positions = slots.get(k) ?? [];
            positions.push(index);
            slots.set(k, positions);
        });
        after.forEach((f, index) => {
            if (matchedAfter.has(index))
                return;
            const found = slots.get(key(f))?.pop();
            if (found === undefined)
                return;
            matchedBefore.add(found);
            matchedAfter.add(index);
        });
    }
    pair((f) => f.id);
    pair(identity);
    return {
        introduced: after.filter((_, i) => !matchedAfter.has(i)),
        persisting: after.filter((_, i) => matchedAfter.has(i)),
        gone: before.filter((_, i) => !matchedBefore.has(i)),
    };
}
