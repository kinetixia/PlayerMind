// The wire format uses numeric rows. v2 adds names, press tests, colors and distances.
// Saved v1 files stay readable. The order matches the read-only Client
// probe. Keep raw samples and arbitrary input fields out of reports and history.
import { colorOnly } from "./sight.js";

export interface Finding {
  code: string;
  detail: string;
  priority: 1 | 2 | 3;
  /** Instance name of the control, when the probe sent it. */
  name?: string;
}
export interface Box { x: number; y: number; width: number; height: number }
function check(ok: boolean): asserts ok {
  if (!ok) throw new Error("Invalid client snapshot. Use the complete JSON object from the playermind Senses probe.");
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
const NAME = /^[\w .?()#-]{0,130}$/;
function names(value: unknown, count: number): string[] {
  if (value && typeof value === "object" && !Array.isArray(value) && !Object.keys(value).length) value = [];
  check(Array.isArray(value) && value.length === count && value.every(n => typeof n === "string" && NAME.test(n)));
  return value;
}
function fields(value: unknown, ranges: [number, number][]): number[] | null {
  return value === undefined ? null : rows([value], 1, ranges)[0]!;
}
export interface Control extends Box {
  target: boolean; visible: number; parent: number; label: string; name: string;
  hasText: boolean; font: number; fits: number;
  /** Colors as 0xRRGGBB, null when transparent, layered or unknown. */
  ink: number | null; paper: number | null;
}
const area = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
function overlap(a: Box, b: Box) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h / Math.min(a.width * a.height, b.width * b.height) : 0;
}

export function inspectClient(value: unknown) {
  check(value !== null && typeof value === "object" && !Array.isArray(value));
  const o = value as Record<string, unknown>;
  check(Object.keys(o).every(k => ["v", "width", "height", "partial", "skipped", "ui", "sounds", "samples",
    ...(o.v === 2 ? ["inset", "topbar", "jump", "names", "soundNames", "blockers"] : [])].includes(k)));
  const v2 = o.v === 2;
  const { width, height, skipped, samples, partial } = o;
  check((o.v === 1 || v2) && integer(width, 1, 32768) && integer(height, 1, 32768) && typeof partial === "boolean"
    && integer(skipped, 0, 3200) && (samples === 0 || samples === 5));
  const pos: [number, number] = [-10_000_000, 10_000_000];
  const size: [number, number] = [0, 10_000_000];
  const controls = rows(o.ui, 192, [[0, 2], [1, 3200], pos, pos, size, size, [0, 100], [0, 1], [-1, 1], [0, 10000], [0, 2100],
    ...(v2 ? [[-1, 100], [-1, 0xffffff], [-1, 0xffffff]] as [number, number][] : [])]);
  const sounds = rows(o.sounds, 64, [[0, 1], [0, samples], [0, 1], [0, 1_000_000], [-1, 1_000_000], [0, 1],
    ...(v2 ? [[-1, 1_000_000], [-1, 1_000_000]] as [number, number][] : [])]);
  const uiNames = v2 ? names(o.names, controls.length) : [], soundNames = v2 ? names(o.soundNames, sounds.length) : [];
  const inset = fields(o.inset, [[0, 1000], [0, 1000]]) ?? [0, 0];
  const topbar = fields(o.topbar, [pos, pos, pos]);
  const jumpRow = fields(o.jump, [pos, pos, size, size]);
  const jump: Box | null = jumpRow && { x: jumpRow[0]!, y: jumpRow[1]!, width: jumpRow[2]!, height: jumpRow[3]! };
  const blockers = new Map<number, Box & { name: string; clear: boolean }>();
  if (v2) {
    const list = Array.isArray(o.blockers) ? o.blockers : [];
    check(list.length <= controls.length);
    for (const b of list) {
      check(Array.isArray(b) && b.length === 7 && integer(b[0], 1, controls.length) && typeof b[1] === "string" && NAME.test(b[1]));
      const [x, y, w, h, clear] = rows([b.slice(2)], 1, [pos, pos, size, size, [0, 1]])[0]!;
      blockers.set(b[0] - 1, { name: b[1], x: x!, y: y!, width: w!, height: h!, clear: !!clear });
    }
  }
  check((sounds.length === 0) === (samples === 0));
  const findings: Finding[] = [];
  const counts: Record<string, number> = {};
  const add = (priority: Finding["priority"], code: string, detail: string, name?: string) => {
    counts[code] = (counts[code] ?? 0) + 1;
    if (counts[code] <= 24) findings.push({ code, detail, priority, ...(name ? { name } : {}) });
  };
  // An open window that holds a working control covers the HUD on purpose.
  const usable = controls.filter(r => r[0] && r[11] === 0 && r[6]).map(r => ({ x: r[2]!, y: r[3]!, width: r[4]!, height: r[5]! }));
  const window = (b: Box) => b.width * b.height >= 0.2 * width * height && usable.some(u => area(u, b) >= 0.9 * u.width * u.height);
  const behind = new Map<string, number>();
  const called = (kind: string, i: number, list: string[]) => kind + " #" + (i + 1) + (list[i] ? " " + list[i] : "");
  const boxes = controls.map((r, i): Control => {
    const box = { x: r[2]!, y: r[3]!, width: r[4]!, height: r[5]! };
    const visible = r[6]!, scrolling = r[7]!, fits = r[8]!, font = r[9]!, contrast = r[10]!;
    const label = called(["Label", "Button", "Field"][r[0]!]!, i, uiNames) + " at " + box.x + "," + box.y;
    check((!contrast || contrast >= 100) && (fits !== -1 || (!font && !contrast)));
    if (!box.width || !box.height) add(2, "zero-size", label, uiNames[i]);
    else if (!visible) add(r[0] ? 1 : 2, "outside", label + " outside screen or ancestor clip", uiNames[i]);
    else {
      if (visible < 99 && !scrolling) add(2, "clipped", label + " · " + visible + "% visible", uiNames[i]);
      if (fits === 0) add(1, "overflow", label + " · TextFits=false", uiNames[i]);
      if (font && font < 14) add(3, "small-text", label + " · TextSize " + font, uiNames[i]);
      if (contrast && contrast < (font >= 24 ? 300 : 450)) add(2, "contrast", label + " · " + contrast / 100 + " to 1", uiNames[i]);
      const hit = r[11] ?? -1;
      check(hit === -1 || (!!r[0] && hit % 20 === 0));
      const cover = blockers.get(i);
      const by = cover ? (cover.clear ? "invisible " : "") + (cover.name || "object") : "another object";
      if (hit > 0 && cover && window(cover)) behind.set(cover.name, (behind.get(cover.name) ?? 0) + 1);
      else if (hit >= 60) add(1, "blocked", label + " · presses go to " + by + " (" + hit + "% of test points)", uiNames[i]);
      else if (hit > 0) add(2, "partly-blocked", label + " · " + by + " takes " + hit + "% of test points", uiNames[i]);
      if (r[0] && jump && area(box, jump) >= 0.1 * Math.min(box.width * box.height, jump.width * jump.height)) add(1, "jump-button", label + " overlaps the Roblox jump button", uiNames[i]);
      if (r[0] && topbar && topbar[2]! > 0) {
        // Roblox draws its own buttons outside the free part of the top bar.
        const placed = { ...box, x: box.x + inset[0]!, y: box.y + inset[1]! };
        const covered = area(placed, { x: 0, y: 0, width: topbar[0]!, height: topbar[2]! })
          + area(placed, { x: topbar[1]!, y: 0, width: Math.max(0, width - topbar[1]!), height: topbar[2]! });
        if (covered >= 0.2 * box.width * box.height) add(1, "topbar", label + " · " + Math.round(100 * covered / (box.width * box.height)) + "% under Roblox top bar buttons", uiNames[i]);
      }
      if (r[0] && Math.min(box.width, box.height) < 44) add(3, "small-target", label + " · " + box.width + "×" + box.height, uiNames[i]);
    }
    return { ...box, target: !!r[0], visible, parent: r[1]!, label, name: uiNames[i] ?? "", hasText: fits !== -1, font, fits,
      ink: r[12] === undefined || r[12] < 0 ? null : r[12], paper: r[13] === undefined || r[13] < 0 ? null : r[13] };
  });
  for (const [name, n] of behind) add(3, "behind-window", n + (n === 1 ? " control" : " controls") + " behind " + name + ". Expected while a window is open.");
  // Only fully visible sibling controls. No claims about draw order or hit testing.
  for (const [i, a] of boxes.entries()) {
    if (!a.target || a.visible !== 100) continue;
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j]!;
      if (!b.target || b.parent !== a.parent || b.visible !== 100) continue;
      const ratio = overlap(a, b);
      if (ratio >= 0.2) add(2, "overlap", a.label + " and #" + (j + 1) + " · " + Math.round(100 * ratio) + "% of smaller target", a.name);
    }
  }
  for (const f of colorOnly(boxes)) add(f.priority, f.code, f.detail);
  let playing = 0, loops = 0, unready = 0, reportingSignal = 0, routed = 0;
  let maxLoudness: number | null = null;
  for (const [i, row] of sounds.entries()) {
    const player = row[0]!, active = row[1]!, ready = row[2]!, volume = row[3]!, loudness = row[4]!;
    check((player ? loudness === -1 : loudness >= 0) && (!!active || (!volume && loudness <= 0)));
    if (!ready) unready++;
    if (player) routed++;
    if (!active) continue;
    playing++;
    const label = called(player ? "AudioPlayer" : "Sound", i, soundNames);
    const far = row[6] ?? -1, reach = row[7] ?? -1;
    check((far < 0) === (reach < 0));
    if (row[5]) loops++;
    if (!player) maxLoudness = Math.max(maxLoudness ?? 0, loudness);
    if (loudness > 0) reportingSignal++;
    if (!ready) add(2, "loading", label + " started without becoming ready");
    if (!volume) add(1, "muted", label + " playing at zero volume");
    else if (far > reach) add(2, "out-of-range", label + " · listener " + far + " studs away, silent past " + reach);
    else if (ready && active === samples && loudness === 0) add(3, "zero-reading", label + " · zero PlaybackLoudness throughout probe");
  }
  if (loops >= 4) add(3, "layering", loops + " concurrent loop candidates. Check mix and distance.");
  if (partial || skipped) add(1, "incomplete", "Limited scan or sampling · rotated subtrees skipped " + skipped);
  return { width, height, inset: { x: inset[0]!, y: inset[1]! }, partial: partial || skipped > 0, skipped, samples, controls: controls.length, boxes,
    audio: { sources: sounds.length, routed, playing, loops, unready, reportingSignal, maxLoudness },
    counts, total: Object.values(counts).reduce((a, b) => a + b, 0), findings: findings.sort((a, b) => a.priority - b.priority) };
}
