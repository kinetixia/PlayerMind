// v1 wire format uses numeric rows. The order matches the read-only Client
// probe. Keep raw samples and arbitrary input fields out of reports and history.
export interface Finding {
  code: string;
  detail: string;
  priority: 1 | 2 | 3;
}
export interface Box { x: number; y: number; width: number; height: number }
function check(ok: boolean): asserts ok {
  if (!ok) throw new Error("Invalid client snapshot. Use the complete JSON object from the PlayerMind Senses v1 probe.");
}
function integer(n: unknown, min: number, max: number): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= min && n <= max;
}
function rows(value: unknown, max: number, ranges: [number, number][]): number[][] {
  // HttpService can encode an empty Lua table as {}.
  if (value && typeof value === "object" && !Array.isArray(value) && !Object.keys(value).length) return [];
  check(Array.isArray(value) && value.length <= max);
  for (const row of value) {
    check(Array.isArray(row) && row.length === ranges.length && ranges.every(([lo, hi], i) => integer(row[i], lo, hi)));
  }
  return value;
}
function overlap(a: Box, b: Box) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h / Math.min(a.width * a.height, b.width * b.height) : 0;
}

export function inspectClient(value: unknown) {
  check(value !== null && typeof value === "object" && !Array.isArray(value));
  const o = value as Record<string, unknown>;
  check(Object.keys(o).every(k => ["v", "width", "height", "partial", "skipped", "ui", "sounds", "samples"].includes(k)));
  const { width, height, skipped, samples, partial } = o;
  check(o.v === 1 && integer(width, 1, 32768) && integer(height, 1, 32768) && typeof partial === "boolean"
    && integer(skipped, 0, 3200) && (samples === 0 || samples === 5));
  const pos: [number, number] = [-10_000_000, 10_000_000];
  const size: [number, number] = [0, 10_000_000];
  const controls = rows(o.ui, 192, [[0, 2], [1, 3200], pos, pos, size, size, [0, 100], [0, 1], [-1, 1], [0, 10000], [0, 2100]]);
  const sounds = rows(o.sounds, 64, [[0, 1], [0, samples], [0, 1], [0, 1_000_000], [-1, 1_000_000], [0, 1]]);
  check((sounds.length === 0) === (samples === 0));
  const findings: Finding[] = [];
  const counts: Record<string, number> = {};
  const add = (priority: Finding["priority"], code: string, detail: string) => {
    counts[code] = (counts[code] ?? 0) + 1;
    if (counts[code] <= 24) findings.push({ code, detail, priority });
  };
  const boxes = controls.map((r, i) => {
    const box = { x: r[2]!, y: r[3]!, width: r[4]!, height: r[5]! };
    const visible = r[6]!, scrolling = r[7]!, fits = r[8]!, font = r[9]!, contrast = r[10]!;
    const label = ["Label", "Button", "Field"][r[0]!] + " #" + (i + 1) + " at " + box.x + "," + box.y;
    check((!contrast || contrast >= 100) && (fits !== -1 || (!font && !contrast)));
    if (!box.width || !box.height) add(2, "zero-size", label);
    else if (!visible) add(r[0] ? 1 : 2, "outside", label + " outside screen or ancestor clip");
    else {
      if (visible < 99 && !scrolling) add(2, "clipped", label + " · " + visible + "% visible");
      if (fits === 0) add(1, "overflow", label + " · TextFits=false");
      if (font && font < 14) add(3, "small-text", label + " · TextSize " + font);
      if (contrast && contrast < (font >= 24 ? 300 : 450)) add(2, "contrast", label + " · " + contrast / 100 + " to 1");
      if (r[0] && Math.min(box.width, box.height) < 44) add(3, "small-target", label + " · " + box.width + "×" + box.height);
    }
    return { ...box, target: !!r[0], visible, parent: r[1]!, label };
  });
  // Only fully visible sibling controls. No claims about draw order or hit testing.
  for (const [i, a] of boxes.entries()) {
    if (!a.target || a.visible !== 100) continue;
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j]!;
      if (!b.target || b.parent !== a.parent || b.visible !== 100) continue;
      const ratio = overlap(a, b);
      if (ratio >= 0.2) add(2, "overlap", a.label + " and #" + (j + 1) + " · " + Math.round(100 * ratio) + "% of smaller target");
    }
  }
  let playing = 0, loops = 0, unready = 0, reportingSignal = 0, routed = 0;
  let maxLoudness: number | null = null;
  for (const [i, row] of sounds.entries()) {
    const player = row[0]!, active = row[1]!, ready = row[2]!, volume = row[3]!, loudness = row[4]!;
    check((player ? loudness === -1 : loudness >= 0) && (!!active || (!volume && loudness <= 0)));
    if (!ready) unready++;
    if (player) routed++;
    if (!active) continue;
    playing++;
    const label = (player ? "AudioPlayer" : "Sound") + " #" + (i + 1);
    if (row[5]) loops++;
    if (!player) maxLoudness = Math.max(maxLoudness ?? 0, loudness);
    if (loudness > 0) reportingSignal++;
    if (!ready) add(2, "loading", label + " started without becoming ready");
    if (!volume) add(1, "muted", label + " playing at zero volume");
    else if (ready && active === samples && loudness === 0) add(3, "zero-reading", label + " · zero PlaybackLoudness throughout probe");
  }
  if (loops >= 4) add(3, "layering", loops + " concurrent loop candidates. Check mix and distance.");
  if (partial || skipped) add(1, "incomplete", "Limited scan or sampling · rotated subtrees skipped " + skipped);
  return { width, height, partial: partial || skipped > 0, skipped, samples, controls: controls.length, boxes,
    audio: { sources: sounds.length, routed, playing, loops, unready, reportingSignal, maxLoudness },
    counts, total: Object.values(counts).reduce((a, b) => a + b, 0), findings: findings.sort((a, b) => a.priority - b.priority) };
}
