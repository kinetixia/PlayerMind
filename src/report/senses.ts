// Static diagrams only. Never embed raw captures, file names or probe text.
import { esc } from "./html.js";
import type { Delta, Measurement } from "../senses/index.js";
import type { Box } from "../senses/client.js";

function rect(b: Box, color: string) {
  return `<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" fill="${color}" fill-opacity=".19" stroke="${color}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`;
}

function diagram(m: Measurement, delta?: Delta) {
  let label: string, marks: string, w: number, h: number;
  if (m.kind === "audio") {
    const { envelope } = m.value;
    w = envelope.length * 8; h = 100;
    label = "Peak window RMS per interval · linear scale";
    marks = envelope.map((n, i) => rect({ x: i * 8 + 1, y: 100 - n * 100, width: 5, height: n * 100 }, "#77eed5")).join("");
  } else {
    w = m.value.width; h = m.value.height;
    if (m.kind === "client") {
      label = "UI positions · teal targets · blue labels · amber cropped · red can't be used";
      marks = m.value.boxes.map(b => rect(b, m.value.findings.some(f => f.priority === 1 && f.detail.startsWith(b.label + " ")) ? "#ff6b6b" : b.visible < 99 ? "#ffb563" : b.target ? "#77eed5" : "#8aaafa")).join("");
    } else {
      const area = delta?.kind === "image" && delta.pixels.comparable && delta.pixels.bounds;
      if (area) {
        label = "Bounds of changed pixels · same scale as capture";
        marks = rect(area, "#ffb563");
      } else {
        const { darkFraction: dark, brightFraction: light } = m.value;
        w = 500; h = 70;
        label = "Pixel share · dark / midtone / bright";
        marks = `<rect width="500" height="70" fill="#62758a"/><rect width="${dark * w}" height="70" fill="#080d16"/><rect x="${w - light * w}" width="${light * w}" height="70" fill="#eff3fc"/>`;
      }
    }
  }
  return `<figure><svg role="img" aria-label="${esc(label)}" viewBox="0 0 ${w} ${h}">${marks}</svg><figcaption>${esc(label)}</figcaption></figure>`;
}

export function sensesReport(items: (Measurement & { lines: string[] })[], delta: Delta | undefined, change: string | undefined, caution: string) {
  const title = ({ client: "Client inspection", audio: "Audio inspection", image: "Frame inspection" })[items[0]!.kind];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>playermind · ${title}</title><style>
*{box-sizing:border-box}body{margin:auto;padding:clamp(16px,5vw,60px);max-width:1180px;background:#0a101d;color:#eef3ff;font:16px/1.55 system-ui,sans-serif}
header{border-top:3px solid #77eed5;padding-top:1.2em}strong,h2{color:#77eed5;letter-spacing:.08em;font-size:.88rem;text-transform:uppercase}
h1{font-size:clamp(28px,5vw,52px);letter-spacing:-.04em;margin:.2em 0}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(355px,100%),1fr));gap:18px}
article,aside{background:#121e32;border:1px solid #293955;border-radius:16px;padding:1.3em}h2,figure{margin:0 0 1em}aside{margin:1em 0;border-left:4px solid #ffb563}
svg{display:block;width:100%;height:220px;background:#080e1a;border-radius:6px}figcaption,footer{font-size:.87rem;color:#bacce3;margin-top:.7em}
p{padding:.75em 0;border-top:1px solid #293955;margin:0;font-variant-numeric:tabular-nums}footer{margin-top:2em}
</style></head><body><header><strong>playermind / Senses</strong><h1>${title}</h1></header>
${change ? `<aside><strong>B − A</strong><br>${esc(change)}</aside>` : ""}
<main>${items.map((m, i) => `<article><h2>${delta ? (i ? "B · Follow-up" : "A · Baseline") : "Measurement"}</h2>${diagram(m, delta)}${m.lines.map(line => `<p>${esc(line)}</p>`).join("")}</article>`).join("")}</main>
<footer>${esc(caution)} Diagrams show measurements only. No raw image or sound is embedded.</footer></body></html>`;
}
