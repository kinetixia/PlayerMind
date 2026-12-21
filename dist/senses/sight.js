const LINEAR = Float64Array.from({ length: 256 }, (_, i) => i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4);
const split = (n) => [n >> 16 & 255, n >> 8 & 255, n & 255];
const light = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const linear = (c) => [LINEAR[c[0]], LINEAR[c[1]], LINEAR[c[2]]];
export const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
// Machado, Oliveira and Fernandes 2009, full severity, applied to linear RGB.
const VISION = {
    protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
    deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
    tritanopia: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
};
export function simulate(c, kind) {
    const m = VISION[kind];
    return [0, 3, 6].map(i => Math.min(1, Math.max(0, m[i] * c[0] + m[i + 1] * c[1] + m[i + 2] * c[2])));
}
function lab([r, g, b]) {
    const f = (t) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
/** Distance between two linear colors in CIELAB. About 2 is just noticeable, 25 is clearly different. */
export function difference(a, b) {
    const x = lab(a), y = lab(b);
    return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}
/** Buttons side by side that some players can't tell apart, with no text to help. */
export function colorOnly(boxes) {
    const out = [];
    const inside = (a, b) => a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.width <= b.x + b.width + 1 && a.y + a.height <= b.y + b.height + 1;
    const plain = boxes.filter(b => b.target && b.visible === 100 && b.paper !== null && !b.hasText && !boxes.some(x => x.hasText && x !== b && inside(x, b)));
    for (const [i, a] of plain.entries())
        for (const b of plain.slice(i + 1)) {
            if (a.parent !== b.parent || Math.abs(a.width - b.width) > 0.25 * a.width || Math.abs(a.height - b.height) > 0.25 * a.height)
                continue;
            const x = linear(split(a.paper)), y = linear(split(b.paper));
            if (difference(x, y) < 25)
                continue;
            const lost = Object.keys(VISION).filter(k => difference(simulate(x, k), simulate(y, k)) < 11);
            if (lost.length && out.length < 12)
                out.push({ code: "color-only", priority: 2, detail: a.label + " and " + b.label + " · only color tells them apart, nearly equal with " + lost.join(", ") });
        }
    return out;
}
/** Contrast between text and the pixels right next to its strokes. Null when no stroke was found. */
export function textContrast(frame, at, ink, lossy = false) {
    const w = at.x1 - at.x0, h = at.y1 - at.y0;
    const [r, g, b] = split(ink);
    // JPEG blurs colors around thin strokes, so accept more shades and also look further out.
    const same = lossy ? 56 : 24, to = lossy ? 5 : 3;
    const near = new Uint8Array(w * h);
    let found = 0;
    for (let y = 0, k = 0; y < h; y++)
        for (let x = 0, i = ((at.y0 + y) * frame.width + at.x0) * 3; x < w; x++, k++, i += 3) {
            if (Math.abs(frame.rgb[i] - r) <= same && Math.abs(frame.rgb[i + 1] - g) <= same && Math.abs(frame.rgb[i + 2] - b) <= same) {
                near[k] = 1;
                found++;
            }
        }
    if (found < 4)
        return null;
    const own = light(linear([r, g, b]));
    // A box that is mostly text color holds text on a background of the same color.
    if (found > 0.6 * w * h)
        return { worst: 1, found };
    const close = [], wide = [];
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            if (near[y * w + x])
                continue;
            // Skip the first pixel, which font smoothing blends. Outlines count as background.
            let distance = 9;
            for (let dy = -to; dy <= to; dy++)
                for (let dx = -to; dx <= to; dx++) {
                    if (y + dy < 0 || y + dy >= h || x + dx < 0 || x + dx >= w || !near[(y + dy) * w + x + dx])
                        continue;
                    distance = Math.min(distance, Math.max(Math.abs(dx), Math.abs(dy)));
                }
            if (distance < 2 || distance > to)
                continue;
            const i = ((at.y0 + y) * frame.width + at.x0 + x) * 3;
            (distance > 3 ? wide : close).push(ratio(own, light(linear([frame.rgb[i], frame.rgb[i + 1], frame.rgb[i + 2]]))));
        }
    const quarter = (v) => v.sort((p, q) => p - q)[Math.floor(v.length / 4)] ?? 1;
    return { worst: Math.max(quarter(close), quarter(wide)), found };
}
/** Center-surround contrast in brightness and two color axes, after Itti, Koch and Niebur 1998. */
export function attention(frame, maxEdge = 200) {
    const scale = Math.min(1, maxEdge / Math.max(frame.width, frame.height));
    const w = Math.max(1, Math.round(frame.width * scale)), h = Math.max(1, Math.round(frame.height * scale));
    const planes = [0, 1, 2].map(() => new Float64Array(w * h));
    for (let y = 0; y < h; y++) {
        const y0 = Math.floor(y * frame.height / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * frame.height / h));
        for (let x = 0; x < w; x++) {
            const x0 = Math.floor(x * frame.width / w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * frame.width / w));
            let r = 0, g = 0, b = 0;
            for (let v = y0; v < y1; v++)
                for (let u = x0, i = (v * frame.width + x0) * 3; u < x1; u++, i += 3) {
                    r += frame.rgb[i];
                    g += frame.rgb[i + 1];
                    b += frame.rgb[i + 2];
                }
            const n = 255 * (x1 - x0) * (y1 - y0), k = y * w + x;
            r /= n;
            g /= n;
            b /= n;
            planes[0][k] = (r + g + b) / 3;
            planes[1][k] = r - g;
            planes[2][k] = b - (r + g) / 2;
        }
    }
    const out = new Float64Array(w * h);
    for (const plane of planes) {
        const sum = new Float64Array((w + 1) * (h + 1));
        for (let y = 0; y < h; y++)
            for (let x = 0, row = 0; x < w; x++) {
                row += plane[y * w + x];
                sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row;
            }
        const mean = (x, y, r) => {
            const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(w, x + r + 1), y1 = Math.min(h, y + r + 1);
            return (sum[y1 * (w + 1) + x1] - sum[y0 * (w + 1) + x1] - sum[y1 * (w + 1) + x0] + sum[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
        };
        for (const [inner, outer] of [[1, 6], [2, 12], [4, 24]]) {
            const map = new Float64Array(w * h);
            let max = 0, total = 0;
            for (let y = 0, k = 0; y < h; y++)
                for (let x = 0; x < w; x++, k++) {
                    const v = Math.abs(mean(x, y, inner) - mean(x, y, outer));
                    map[k] = v;
                    total += v;
                    if (v > max)
                        max = v;
                }
            // A map with one strong spot counts more than a map that is busy everywhere.
            const weight = max < 0.02 ? 0 : (1 - total / (w * h) / max) ** 2;
            for (let k = 0; k < map.length; k++)
                out[k] = out[k] + weight * map[k];
        }
    }
    return { map: out, width: w, height: h };
}
export function look(client, frame, lossy = false) {
    const sx = frame.width / client.width, sy = frame.height / client.height;
    if (Math.abs(sx / sy - 1) > 0.02)
        throw new Error(`The image is ${frame.width}×${frame.height}, the game screen ${client.width}×${client.height}. Capture both from the same window without cropping.`);
    const findings = [];
    const place = (b) => {
        const x0 = Math.max(0, Math.round((b.x + client.inset.x) * sx)), y0 = Math.max(0, Math.round((b.y + client.inset.y) * sy));
        const x1 = Math.min(frame.width, Math.round((b.x + client.inset.x + b.width) * sx)), y1 = Math.min(frame.height, Math.round((b.y + client.inset.y + b.height) * sy));
        return x1 - x0 >= 4 && y1 - y0 >= 4 ? { x0, y0, x1, y1 } : null;
    };
    let measured = 0, unmeasured = 0;
    for (const b of client.boxes) {
        if (!b.hasText || b.visible < 50)
            continue;
        const at = place(b);
        if (b.ink === null || !at) {
            unmeasured++;
            continue;
        }
        const seen = textContrast(frame, at, b.ink, lossy);
        if (!seen) {
            if (b.font * sy >= 14)
                findings.push({ code: "text-hidden", priority: 2, ...(b.name ? { name: b.name } : {}), detail: b.label + " · its text color does not appear in the image. Something may cover it." });
            else
                unmeasured++;
            continue;
        }
        measured++;
        const need = b.font >= 24 ? 3 : 4.5;
        // An opaque background was already checked from its color.
        if (seen.worst < need && b.paper === null)
            findings.push({ code: "pixel-contrast", priority: seen.worst < 2 ? 1 : 2, ...(b.name ? { name: b.name } : {}), detail: b.label + " · " + seen.worst.toFixed(1) + " to 1 against what is behind it, needs " + need });
    }
    const { map, width, height } = attention(frame);
    const order = [];
    for (const b of client.boxes) {
        if (!b.target || b.visible < 50)
            continue;
        const at = place(b);
        if (!at)
            continue;
        const kx = width / frame.width, ky = height / frame.height;
        const values = [];
        for (let y = Math.floor(at.y0 * ky); y < Math.min(height, Math.ceil(at.y1 * ky)); y++)
            for (let x = Math.floor(at.x0 * kx); x < Math.min(width, Math.ceil(at.x1 * kx)); x++)
                values.push(map[y * width + x]);
        values.sort((p, q) => q - p);
        const top = values.slice(0, Math.max(1, Math.ceil(values.length / 5)));
        const color = [0, 0, 0];
        let n = 0;
        for (let y = at.y0; y < at.y1; y += 3)
            for (let x = at.x0; x < at.x1; x += 3, n++)
                for (let c = 0; c < 3; c++)
                    color[c] += LINEAR[frame.rgb[(y * frame.width + x) * 3 + c]];
        order.push({ label: b.label, name: b.name, color: color.map(c => c / n), score: top.reduce((n, v) => n + v, 0) / top.length });
    }
    // A control that looks unlike the others stands out even on a similar background.
    const odd = order.map(a => {
        const d = order.filter(b => b !== a).map(b => difference(a.color, b.color)).sort((p, q) => p - q);
        return d[d.length >> 1] ?? 0;
    });
    const strongest = Math.max(1e-9, ...order.map(s => s.score)), oddest = Math.max(10, ...odd);
    for (const [i, s] of order.entries())
        s.score = s.score / strongest + odd[i] / oddest;
    order.sort((p, q) => q.score - p.score);
    const best = order[0]?.score || 1;
    return { measured, unmeasured, findings: findings.sort((p, q) => p.priority - q.priority), order: order.map((s) => ({ label: s.label, name: s.name, score: Math.round(100 * s.score / best) })) };
}
