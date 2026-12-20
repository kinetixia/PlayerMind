// Deliberately small PNG subset for Studio screenshots. No native codecs, EXIF,
// palette lookup, interlacing or animation. All previews are freshly encoded.
import { deflateSync, inflateSync } from "node:zlib";
const magic = Buffer.from("89504e470d0a1a0a", "hex");
// zlib.crc32 is unavailable on Node 20.
const table = Uint32Array.from({ length: 256 }, (_, i) => {
    for (let j = 0; j < 8; j++)
        i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0);
    return i;
});
function crc(b) {
    let n = 0xffffffff;
    for (let i = 0; i < b.length; i++)
        n = table[(n ^ b[i]) & 255] ^ (n >>> 8);
    return (n ^ 0xffffffff) >>> 0;
}
function paeth(a, b, c) {
    const x = Math.abs(b - c), y = Math.abs(a - c), z = Math.abs(a + b - 2 * c);
    return x <= y && x <= z ? a : y <= z ? b : c;
}
function check(valid) {
    if (!valid)
        throw new Error("Invalid PNG. Use a static 8-bit RGB/RGBA or grayscale PNG, up to 9 MP.");
}
export function decodePng(bytes) {
    check(bytes.length <= 24_000_000 && bytes.subarray(0, 8).equals(magic));
    let width = 0, height = 0, channels = 0, end = false, chunks = 0, closed = false;
    const parts = [];
    for (let p = 8; p < bytes.length;) {
        check(++chunks <= 8192 && p + 12 <= bytes.length);
        const n = bytes.readUInt32BE(p), next = p + n + 12;
        check(next <= bytes.length && crc(bytes.subarray(p + 4, next - 4)) === bytes.readUInt32BE(next - 4));
        const key = bytes.toString("latin1", p + 4, p + 8);
        const data = bytes.subarray(p + 8, next - 4);
        check(/^[A-Za-z]{4}$/.test(key) && (p > 8 || key === "IHDR"));
        if (key === "IHDR") {
            check(p === 8 && n === 13);
            width = data.readUInt32BE(0);
            height = data.readUInt32BE(4);
            channels = [1, 0, 3, 0, 2, 0, 4][data[9]] ?? 0;
            check(width > 0 && height > 0 && Math.max(width, height) <= 8192 && width * height <= 9_000_000);
            check(channels > 0 && data[8] === 8 && data[10] === 0 && data[11] === 0 && data[12] === 0);
        }
        else if (key === "IDAT") {
            check(!closed);
            parts.push(data);
        }
        else if (key === "IEND") {
            check(n === 0 && next === bytes.length && parts.length > 0);
            end = true;
        }
        else {
            if (parts.length)
                closed = true;
            check((key === "PLTE" && !closed && channels >= 3 && n > 0 && n <= 768 && n % 3 === 0)
                || (/^[a-z]/.test(key) && !["acTL", "fcTL", "fdAT", "tRNS"].includes(key)));
        }
        p = next;
    }
    check(end);
    const stride = 1 + width * channels, size = height * stride;
    let scan;
    try {
        scan = inflateSync(Buffer.concat(parts), { maxOutputLength: size });
    }
    catch {
        throw new Error("Invalid or oversized PNG pixel stream.");
    }
    check(scan.length === size);
    const rgb = Buffer.alloc(width * height * 3);
    let dest = 0;
    for (let y = 0; y < height; y++) {
        const row = y * stride, filter = scan[row];
        check(filter <= 4);
        for (let i = row + 1; i < row + stride; i++) {
            const left = i - row > channels ? scan[i - channels] : 0;
            const up = y ? scan[i - stride] : 0;
            const corner = y && i - row > channels ? scan[i - stride - channels] : 0;
            scan[i] = scan[i] + (filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up
                : filter === 3 ? (left + up) >>> 1 : paeth(left, up, corner));
        }
        for (let i = row + 1; i < row + stride; i += channels) {
            // Composite over black so hidden RGB can never be recovered from previews.
            const a = channels % 2 === 0 ? scan[i + channels - 1] / 255 : 1;
            for (let k = 0; k < 3; k++)
                rgb[dest++] = Math.round(scan[i + (channels >= 3 ? k : 0)] * a);
        }
    }
    return { width, height, rgb };
}
// Integer device pixels. Cropping precedes measurements and preview encoding.
export function crop(frame, region) {
    const match = /^(\d{1,4}),(\d{1,4}),(\d{1,4}),(\d{1,4})$/.exec(region);
    if (!match)
        throw new Error("Use region x,y,width,height in PNG pixels.");
    const x = Number(match[1]), y = Number(match[2]), width = Number(match[3]), height = Number(match[4]);
    if (!width || !height || x + width > frame.width || y + height > frame.height) {
        throw new Error("Region must fit inside each PNG.");
    }
    const rgb = Buffer.alloc(width * height * 3);
    for (let row = 0; row < height; row++) {
        const start = ((y + row) * frame.width + x) * 3;
        frame.rgb.copy(rgb, row * width * 3, start, start + width * 3);
    }
    return { width, height, rgb };
}
function chunk(key, payload) {
    const b = Buffer.alloc(12 + payload.length);
    b.writeUInt32BE(payload.length);
    b.write(key, 4, "ascii");
    payload.copy(b, 8);
    b.writeUInt32BE(crc(b.subarray(4, -4)), b.length - 4);
    return b;
}
export function preview(frame, maxEdge) {
    const { width, height, rgb } = frame;
    const scale = Math.min(1, maxEdge / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    const header = Buffer.alloc(13);
    header.writeUInt32BE(w);
    header.writeUInt32BE(h, 4);
    header[8] = 8;
    header[9] = 2;
    const rows = Buffer.alloc(h * (w * 3 + 1));
    // Box sampling preserves fine strokes when shrinking UI.
    for (let y = 0; y < h; y++) {
        const bottom = Math.floor((y + 1) * height / h);
        let at = y * (w * 3 + 1) + 1;
        for (let x = 0; x < w; x++) {
            const right = Math.floor((x + 1) * width / w);
            let r = 0, g = 0, b = 0, count = 0;
            for (let dy = Math.floor(y * height / h); dy < bottom; dy++) {
                for (let dx = Math.floor(x * width / w); dx < right; dx++) {
                    const i = (dy * width + dx) * 3;
                    r += rgb[i];
                    g += rgb[i + 1];
                    b += rgb[i + 2];
                    count++;
                }
            }
            rows[at++] = Math.round(r / count);
            rows[at++] = Math.round(g / count);
            rows[at++] = Math.round(b / count);
        }
    }
    const bytes = Buffer.concat([magic, chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 3 })), chunk("IEND", Buffer.alloc(0))]);
    return bytes.length > 1_000_000 ? preview(frame, Math.floor(maxEdge * 0.65)) : bytes;
}
export function pixels({ width, height, rgb }) {
    let dark = 0, bright = 0, min = 255, max = 0;
    for (let i = 0; i < rgb.length; i += 3) {
        const level = Math.round(rgb[i] * 0.2126 + rgb[i + 1] * 0.7152 + rgb[i + 2] * 0.0722);
        if (level <= 12)
            dark++;
        if (level >= 243)
            bright++;
        min = Math.min(min, level);
        max = Math.max(max, level);
    }
    return { width, height, darkFraction: dark / (width * height), brightFraction: bright / (width * height), lumaRange: max - min };
}
export function changes(a, b) {
    if (a.width !== b.width || a.height !== b.height)
        return { comparable: false };
    let x0 = a.width, x1 = -1, y0 = a.height, y1 = -1, changed = 0;
    for (let i = 0; i < a.rgb.length; i += 3) {
        if (Math.abs(a.rgb[i] - b.rgb[i]) < 16 && Math.abs(a.rgb[i + 1] - b.rgb[i + 1]) < 16 && Math.abs(a.rgb[i + 2] - b.rgb[i + 2]) < 16)
            continue;
        const x = (i / 3) % a.width, y = Math.floor(i / 3 / a.width);
        changed++;
        x0 = Math.min(x, x0);
        x1 = Math.max(x, x1);
        y0 = Math.min(y, y0);
        y1 = Math.max(y, y1);
    }
    return { comparable: true, changed, fraction: changed / (a.width * a.height),
        bounds: changed ? { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } : null };
}
