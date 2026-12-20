import type { Finding } from "../types.js";

type Entry = Pick<Finding, "id" | "rule" | "title"> & ({ at: string } | Pick<Finding, "provenance">);

function identity(f: Entry) {
  const file = "at" in f ? f.at.replace(/:\d+$/, "") : f.provenance.sources[0]?.file;
  return JSON.stringify([file, f.rule, f.title]);
}

// A line insertion changes a location-based ID. First consume exact matches,
// then pair moved occurrences one to one, even with repeated findings.
export function matchFindings<T extends Entry>(before: T[], after: T[]) {
  const matchedBefore = new Set<number>();
  const matchedAfter = new Set<number>();
  function pair(key: (f: T) => string) {
    const slots = new Map<string, number[]>();
    before.forEach((f, index) => {
      if (matchedBefore.has(index)) return;
      const k = key(f);
      const positions = slots.get(k) ?? [];
      positions.push(index);
      slots.set(k, positions);
    });
    after.forEach((f, index) => {
      if (matchedAfter.has(index)) return;
      const found = slots.get(key(f))?.pop();
      if (found === undefined) return;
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
