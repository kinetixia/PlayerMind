function check(ok) {
    if (!ok)
        throw new Error("Use a valid PCM WAV, mono/stereo, 8/16/24/32 bit, 8–192 kHz, up to 60 s and 24 MB.");
}
function db(value) {
    return value === 0 ? null : Number((20 * Math.log10(value)).toFixed(2));
}
function header(bytes) {
    const key = (i) => bytes.toString("latin1", i, i + 4);
    check(bytes.length >= 44 && bytes.length <= 24_000_000 && key(0) === "RIFF" && key(8) === "WAVE" && bytes.readUInt32LE(4) === bytes.length - 8);
    let channels = 0, rate = 0, step = 0, start = 0, frames = 0, chunks = 0;
    for (let p = 12; p < bytes.length;) {
        check(++chunks <= 2048 && p + 8 <= bytes.length);
        const size = bytes.readUInt32LE(p + 4), offset = p + 8, end = offset + size;
        check(end <= bytes.length);
        if (key(p) === "fmt ") {
            check(!channels && (size === 16 || (size === 18 && bytes.readUInt16LE(offset + 16) === 0)) && bytes.readUInt16LE(offset) === 1);
            channels = bytes.readUInt16LE(offset + 2);
            rate = bytes.readUInt32LE(offset + 4);
            step = bytes.readUInt16LE(offset + 14) / 8;
            check((channels === 1 || channels === 2) && rate >= 8000 && rate <= 192000 && [1, 2, 3, 4].includes(step));
            check(bytes.readUInt16LE(offset + 12) === channels * step && bytes.readUInt32LE(offset + 8) === channels * step * rate);
        }
        else if (key(p) === "data") {
            check(channels !== 0 && !start && size > 0 && size % (step * channels) === 0);
            start = offset;
            frames = size / (step * channels);
            check(frames <= rate * 60);
        }
        p = end === bytes.length ? end : end + size % 2;
    }
    check(start > 0);
    return { channels, rate, step, start, frames };
}
/** Samples from -1 to 1, one array per channel. */
export function samples(bytes) {
    const { channels, rate, step, start, frames } = header(bytes);
    const scale = 2 ** (step * 8 - 1);
    const out = Array.from({ length: channels }, () => new Float64Array(frames));
    for (let f = 0, pos = start; f < frames; f++)
        for (const c of out) {
            c[f] = (step === 1 ? bytes[pos] - 128 : bytes.readIntLE(pos, step)) / scale;
            pos += step;
        }
    return { rate, channels: out };
}
export function audio(bytes) {
    const { channels, rate, step, start, frames } = header(bytes);
    const scale = 2 ** (step * 8 - 1), window = Math.round(rate / 50);
    let pos = start, peak = 0, fullScale = 0, first = null;
    let quiet = 0, streak = 0, longest = 0, energy = 0, left = 0, right = 0;
    const envelope = Array(Math.min(80, Math.ceil(frames / window))).fill(0);
    for (let f = 0; f < frames; f += window) {
        const count = Math.min(window, frames - f);
        let sum = 0;
        for (let i = 0; i < count; i++) {
            for (let c = 0; c < channels; c++) {
                const sample = step === 1 ? bytes[pos] - 128 : bytes.readIntLE(pos, step);
                pos += step;
                if (sample === -scale || sample === scale - 1)
                    fullScale++;
                const value = sample / scale;
                peak = Math.max(peak, Math.abs(value));
                sum += value * value;
                if (!c)
                    left += value * value;
                else
                    right += value * value;
            }
        }
        energy += sum;
        const rms = Math.sqrt(sum / count / channels);
        const bucket = Math.floor(f / frames * envelope.length);
        envelope[bucket] = Math.max(envelope[bucket], Math.round(rms * 10000) / 10000);
        if (rms < 0.001) {
            quiet += count;
            streak += count;
            longest = Math.max(longest, streak);
        }
        else {
            first ??= f;
            streak = 0;
        }
    }
    const ms = (n) => Math.round(n * 1000 / rate);
    return { channels, rate, bits: step * 8, durationMs: ms(frames), peakDbfs: db(peak), rmsDbfs: db(Math.sqrt(energy / frames / channels)),
        channelDbfs: channels === 2 ? [db(Math.sqrt(left / frames)), db(Math.sqrt(right / frames))] : [db(Math.sqrt(left / frames))],
        fullScale, quietFraction: quiet / frames, longestQuietMs: ms(longest), firstActiveMs: first === null ? null : ms(first), envelope };
}
