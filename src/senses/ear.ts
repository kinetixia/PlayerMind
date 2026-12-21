// What a listener would notice in a recording: loudness on the ITU-R BS.1770 scale, the
// share that survives a phone speaker, a cue under music and the seam of a loop.
import { fft } from "./fft.js";

export interface Sound { rate: number; channels: Float64Array[] }
type Biquad = [b0: number, b1: number, b2: number, a1: number, a2: number];

function run(x: Float64Array, [b0, b1, b2, a1, a2]: Biquad) {
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!, out = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = out;
    y[i] = out;
  }
  return y;
}
function highPass(rate: number, f: number, q: number): Biquad {
  const w = 2 * Math.PI * f / rate, a = Math.sin(w) / (2 * q), c = Math.cos(w), n = 1 + a;
  return [(1 + c) / 2 / n, -(1 + c) / n, (1 + c) / 2 / n, -2 * c / n, (1 - a) / n];
}
/** The two BS.1770 filters, derived for any sample rate. */
export function weighted(x: Float64Array, rate: number) {
  const k = Math.tan(Math.PI * 1681.974450955533 / rate), q = 0.7071752369554196;
  const vh = 10 ** (3.999843853973347 / 20), vb = vh ** 0.4996667741545416, n = 1 + k / q + k * k;
  const shelf: Biquad = [(vh + vb * k / q + k * k) / n, 2 * (k * k - vh) / n, (vh - vb * k / q + k * k) / n, 2 * (k * k - 1) / n, (1 - k / q + k * k) / n];
  const k2 = Math.tan(Math.PI * 38.13547087602444 / rate), q2 = 0.5003270373238773, n2 = 1 + k2 / q2 + k2 * k2;
  return run(run(x, shelf), [1, -2, 1, 2 * (k2 * k2 - 1) / n2, (1 - k2 / q2 + k2 * k2) / n2]);
}

const lufs = (power: number) => power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity;
const round = (n: number) => Number.isFinite(n) ? Number(n.toFixed(1)) : null;
/** Mean power per 400 ms block with 75% overlap. A shorter sound is one block. */
function blocks({ rate, channels }: Sound) {
  const filtered = channels.map(c => weighted(c, rate));
  const length = filtered[0]!.length, size = Math.min(length, Math.round(0.4 * rate)), step = Math.max(1, Math.round(0.1 * rate));
  const out: number[] = [];
  for (let at = 0; at + size <= length; at += step) {
    let sum = 0;
    for (const c of filtered) for (let i = at; i < at + size; i++) sum += c[i]! ** 2;
    out.push(sum / size);
  }
  return out;
}
/** Integrated loudness in LUFS with both gates, and the loudest 400 ms. */
export function loudness(s: Sound): { integrated: number | null; loudest: number | null } {
  const all = blocks(s), mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
  const loud = all.filter(p => lufs(p) > -70);
  if (!loud.length) return { integrated: null, loudest: null };
  const gate = lufs(mean(loud)) - 10;
  return { integrated: round(lufs(mean(loud.filter(p => lufs(p) > gate)))), loudest: round(lufs(Math.max(...loud))) };
}

/** Loudness that a small phone speaker loses. It plays little below about 400 Hz. */
export function phoneLoss(s: Sound): number | null {
  // Two sections make a fourth-order Butterworth high-pass.
  const small = { rate: s.rate, channels: s.channels.map(c => run(run(c, highPass(s.rate, 400, 0.5412)), highPass(s.rate, 400, 1.3066))) };
  const full = loudness(s).loudest, left = loudness(small).loudest;
  return full === null ? null : round(left === null ? 60 : Math.min(60, full - left));
}

const CENTERS = [125, 250, 500, 1000, 2000, 4000, 8000];
/** Level per octave band in dB for windows of 2048 samples, both channels together. */
function octaves({ rate, channels }: Sound, gain: number) {
  const size = 2048, rows: number[][] = [];
  const window = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size));
  const length = channels[0]!.length;
  for (let at = 0; at < length; at += size) {
    const bands = CENTERS.map(() => 0);
    for (const c of channels) {
      const re = new Float64Array(size), im = new Float64Array(size);
      for (let i = 0; i < size && at + i < length; i++) re[i] = c[at + i]! * window[i]! * gain;
      fft(re, im);
      for (let k = 1; k < size / 2; k++) {
        const f = k * rate / size, b = CENTERS.findIndex(m => f >= m / Math.SQRT2 && f < m * Math.SQRT2);
        if (b >= 0) bands[b] = bands[b]! + re[k]! ** 2 + im[k]! ** 2;
      }
    }
    rows.push(bands);
  }
  return rows;
}
const db = (p: number) => 10 * Math.log10(p + 1e-9);

/** Does a short cue stand out over a bed such as music? The 10 dB per octave band and the
 * 7.5 dB spread to the next band follow the ISO 7731 method for signals in noise. */
export function maskedBy(cue: Sound, bed: Sound, cueVolume = 1, bedVolume = 1) {
  const quantile = (rows: number[][], band: number, q: number) => {
    const v = rows.map(r => r[band]!).sort((a, b) => a - b);
    return v[Math.min(v.length - 1, Math.floor(v.length * q))]!;
  };
  const a = octaves(cue, cueVolume), b = octaves(bed, bedVolume);
  // Bands above half the lower sample rate hold no signal in one of the files.
  const top = Math.min(cue.rate, bed.rate) / 2;
  const levels = CENTERS.map((_, i) => db(Math.max(...a.map(r => r[i]!))));
  // Only bands that carry the cue count. A click at its cut end fills the others a little.
  const loudest = Math.max(...levels);
  let mask = -Infinity, best = { hz: 0, over: -Infinity };
  for (const [i, hz] of CENTERS.entries()) {
    mask = Math.max(db(quantile(b, i, 0.75)), mask - 7.5);
    if (hz * Math.SQRT2 > top) break;
    const level = levels[i]!;
    if (level - mask > best.over && level > -40 && level > loudest - 20) best = { hz, over: level - mask };
  }
  const over = Number.isFinite(best.over) ? Math.round(best.over) : null;
  return { band: over === null ? null : best.hz, overDb: over, verdict: over === null || over < 0 ? "buried" as const : over < 10 ? "competes" as const : "stands out" as const };
}

/** The jump from the last sample to the first, compared with the steps inside the sound. */
export function seam({ rate, channels }: Sound) {
  const n = channels[0]!.length, edge = Math.min(n >> 2, Math.round(rate * 0.05));
  let jump = 0, usual = 0, start = 0, finish = 0;
  for (const c of channels) {
    const steps = new Float64Array(Math.min(n - 1, 200_000)), stride = Math.max(1, Math.floor((n - 1) / steps.length));
    for (let i = 0; i < steps.length; i++) steps[i] = Math.abs(c[i * stride + 1]! - c[i * stride]!);
    steps.sort();
    usual = Math.max(usual, steps[Math.floor(steps.length * 0.999)]!);
    jump = Math.max(jump, Math.abs(c[0]! - c[n - 1]!));
    for (let i = 0; i < edge; i++) { start += c[i]! ** 2; finish += c[n - 1 - i]! ** 2; }
  }
  const quiet = (p: number) => 10 * Math.log10(p / edge / channels.length + 1e-9);
  return { jump: Number(jump.toFixed(4)), usual: Number(usual.toFixed(4)), click: jump > 0.02 && jump > 2 * usual,
    levelStepDb: Math.round(quiet(start) - quiet(finish)) };
}
