function check(ok) {
    if (!ok)
        throw new Error("Invalid JPEG. Use a baseline 8-bit color or grayscale JPEG up to 9 MP, or save the image as PNG.");
}
const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36,
    29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const COS = Float64Array.from({ length: 64 }, (_, i) => (i >> 3 ? 1 : Math.SQRT1_2) / 2 * Math.cos((2 * (i & 7) + 1) * (i >> 3) * Math.PI / 16));
/** Code length and value for every 16-bit prefix. */
function huffman(counts, values) {
    const size = new Uint8Array(65536), value = new Uint8Array(65536);
    let code = 0, k = 0;
    for (let length = 1; length <= 16; length++) {
        for (let i = 0; i < counts[length - 1]; i++, k++, code++) {
            const from = code << (16 - length), to = from + (1 << (16 - length));
            check(to <= 65536);
            size.fill(length, from, to);
            value.fill(values[k], from, to);
        }
        code <<= 1;
    }
    return { size, value };
}
export function decodeJpeg(bytes) {
    check(bytes.length >= 4 && bytes.length <= 24_000_000 && bytes.readUInt16BE(0) === 0xffd8);
    const quant = [], tables = {};
    let width = 0, height = 0, restart = 0, adobe = -1, parts = [], h = 1, v = 1, drawn = false;
    for (let p = 2; !drawn;) {
        check(p + 4 <= bytes.length && bytes[p] === 0xff);
        const mark = bytes[p + 1];
        if (mark === 0xff) {
            p++;
            continue;
        }
        const size = bytes.readUInt16BE(p + 2), end = p + 2 + size;
        check(size >= 2 && end <= bytes.length);
        const d = bytes.subarray(p + 4, end);
        if (mark === 0xdb) {
            for (let i = 0; i < d.length;) {
                const wide = d[i] >> 4, id = d[i] & 15;
                check(wide <= 1 && id < 4 && i + 1 + 64 * (wide + 1) <= d.length);
                quant[id] = Float64Array.from({ length: 64 }, (_, k) => wide ? d.readUInt16BE(i + 1 + 2 * k) : d[i + 1 + k]);
                i += 1 + 64 * (wide + 1);
            }
        }
        else if (mark === 0xc4) {
            for (let i = 0; i < d.length;) {
                const id = d[i], counts = d.subarray(i + 1, i + 17), total = counts.reduce((a, b) => a + b, 0);
                check((id & 0xee) === 0 && counts.length === 16 && total <= 256 && i + 17 + total <= d.length);
                tables[id] = huffman(counts, d.subarray(i + 17, i + 17 + total));
                i += 17 + total;
            }
        }
        else if (mark === 0xc0 || mark === 0xc1) {
            check(!parts.length && d.length >= 6 && d[0] === 8);
            height = d.readUInt16BE(1);
            width = d.readUInt16BE(3);
            check(width > 0 && height > 0 && Math.max(width, height) <= 8192 && width * height <= 9_000_000 && (d[5] === 1 || d[5] === 3) && d.length === 6 + 3 * d[5]);
            const shapes = Array.from({ length: d[5] }, (_, i) => ({ id: d[6 + 3 * i], h: d[7 + 3 * i] >> 4, v: d[7 + 3 * i] & 15, table: d[8 + 3 * i] }));
            check(shapes.every(s => [1, 2, 4].includes(s.h) && [1, 2, 4].includes(s.v) && s.table < 4));
            // One component is stored block by block, whatever its sampling says.
            if (shapes.length === 1)
                shapes[0].h = shapes[0].v = 1;
            h = Math.max(...shapes.map(s => s.h));
            v = Math.max(...shapes.map(s => s.v));
            parts = shapes.map(s => {
                const stride = Math.ceil(width / (8 * h)) * s.h * 8;
                return { ...s, stride, data: new Uint8ClampedArray(stride * Math.ceil(height / (8 * v)) * s.v * 8), dc: 0, codes: [0, 0] };
            });
        }
        else if (mark === 0xdd) {
            check(d.length === 2);
            restart = d.readUInt16BE(0);
        }
        else if (mark === 0xee && d.length >= 12 && d.toString("latin1", 0, 5) === "Adobe")
            adobe = d[11];
        else if (mark === 0xda) {
            check(parts.length > 0 && d[0] === parts.length && d.length === 4 + 2 * parts.length && d[1 + 2 * parts.length] === 0 && d[2 + 2 * parts.length] === 63);
            for (const [i, part] of parts.entries()) {
                check(d[1 + 2 * i] === part.id);
                part.codes = [d[2 + 2 * i] >> 4, 16 + (d[2 + 2 * i] & 15)];
                check(!!quant[part.table] && part.codes.every(c => !!tables[c]));
            }
            scan(end);
            drawn = true;
        }
        else
            check((mark >= 0xe0 && mark <= 0xef) || mark === 0xfe);
        p = end;
    }
    function scan(at) {
        let hold = 0, bits = 0, over = 0;
        const fill = () => {
            while (bits <= 16) {
                let b = 0;
                if (at < bytes.length && !(bytes[at] === 0xff && bytes[at + 1] !== 0)) {
                    b = bytes[at];
                    at += b === 0xff ? 2 : 1;
                }
                // Past the data the stream reads as zero for the last codes only.
                else
                    check(++over <= 4);
                hold = (hold << 8 | b) & 0xffffff;
                bits += 8;
            }
        };
        const take = (n) => { if (!n)
            return 0; fill(); bits -= n; return hold >>> bits & (1 << n) - 1; };
        const signed = (n) => { const x = take(n); return n && x < 1 << (n - 1) ? x - (1 << n) + 1 : x; };
        const symbol = (t) => {
            fill();
            const next = hold >>> (bits - 16) & 0xffff, size = t.size[next];
            check(size > 0);
            bits -= size;
            return t.value[next];
        };
        const block = new Float64Array(64), half = new Float64Array(64);
        const mcus = Math.ceil(width / (8 * h)) * Math.ceil(height / (8 * v)), across = Math.ceil(width / (8 * h));
        for (let n = 0; n < mcus; n++) {
            if (restart && n && n % restart === 0) {
                check(bytes[at] === 0xff && (bytes[at + 1] & 0xf8) === 0xd0);
                at += 2;
                hold = bits = over = 0;
                for (const part of parts)
                    part.dc = 0;
            }
            for (const part of parts)
                for (let by = 0; by < part.v; by++)
                    for (let bx = 0; bx < part.h; bx++) {
                        const q = quant[part.table], dc = tables[part.codes[0]], ac = tables[part.codes[1]];
                        block.fill(0);
                        const length = symbol(dc);
                        check(length <= 11);
                        part.dc += signed(length);
                        block[0] = part.dc * q[0];
                        for (let k = 1; k < 64; k++) {
                            const s = symbol(ac), size = s & 15;
                            if (!size) {
                                if (s !== 0xf0)
                                    break;
                                k += 15;
                                continue;
                            }
                            k += s >> 4;
                            check(k < 64 && size <= 10);
                            block[ZIGZAG[k]] = signed(size) * q[k];
                        }
                        for (let row = 0; row < 8; row++)
                            for (let x = 0; x < 8; x++) {
                                let sum = 0;
                                for (let u = 0; u < 8; u++)
                                    sum += block[row * 8 + u] * COS[u * 8 + x];
                                half[row * 8 + x] = sum;
                            }
                        const left = (n % across * part.h + bx) * 8, topRow = (Math.floor(n / across) * part.v + by) * 8;
                        for (let x = 0; x < 8; x++)
                            for (let y = 0; y < 8; y++) {
                                let sum = 128;
                                for (let u = 0; u < 8; u++)
                                    sum += half[u * 8 + x] * COS[u * 8 + y];
                                part.data[(topRow + y) * part.stride + left + x] = sum;
                            }
                    }
        }
    }
    const rgb = Buffer.alloc(width * height * 3);
    const [a, b, c] = parts;
    const clamp = (n) => n < 0 ? 0 : n > 255 ? 255 : Math.round(n);
    for (let y = 0, i = 0; y < height; y++)
        for (let x = 0; x < width; x++, i += 3) {
            const pick = (part) => {
                if (part.h === h && part.v === v)
                    return part.data[y * part.stride + x];
                // Blend halved color planes so that edges don't shift by a pixel.
                const u = Math.max(0, (x + 0.5) * part.h / h - 0.5), w = Math.max(0, (y + 0.5) * part.v / v - 0.5);
                const x0 = Math.floor(u), y0 = Math.floor(w), fx = u - x0, fy = w - y0;
                const x1 = Math.min(x0 + 1, Math.ceil(width * part.h / h) - 1), y1 = Math.min(y0 + 1, Math.ceil(height * part.v / v) - 1);
                const row = (r) => part.data[r * part.stride + x0] * (1 - fx) + part.data[r * part.stride + x1] * fx;
                return row(y0) * (1 - fy) + row(y1) * fy;
            };
            const l = pick(a);
            if (!b || !c) {
                rgb[i] = rgb[i + 1] = rgb[i + 2] = l;
                continue;
            }
            const cb = pick(b), cr = pick(c);
            if (adobe === 0) {
                rgb[i] = l;
                rgb[i + 1] = cb;
                rgb[i + 2] = cr;
                continue;
            }
            rgb[i] = clamp(l + 1.402 * (cr - 128));
            rgb[i + 1] = clamp(l - 0.344136 * (cb - 128) - 0.714136 * (cr - 128));
            rgb[i + 2] = clamp(l + 1.772 * (cb - 128));
        }
    return { width, height, rgb };
}
