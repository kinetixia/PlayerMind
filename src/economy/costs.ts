import type { EconomyCandidate, FileAnalysis } from "../analyze/fileAnalysis.js";
import type { RequireEdge, SourceRef } from "../types.js";

export const kinds = ["shop","craft","rebirth","energy","gamepass","product","paid","unknown"] as const;
export type CostKind = typeof kinds[number];
export type Review = {
  currency?: string;
  costs?: {file:string; path:string; kind: CostKind; currency?:string; expectedAmount?:number}[];
};
export type Classified = {
  path:string; kind:CostKind; currency?:string; amount:number; unlock?:string;
  source:SourceRef; use?:SourceRef; effect?:EconomyCandidate["effect"];
  issue?: "stale override" | "conflicting override" | "conflicting units";
  basis:"creator"|"debit"|"config"|"ambiguous"; timed:boolean;
};
type Candidate = EconomyCandidate & {file:string};
const paid = (k:CostKind) => k==="gamepass" || k==="product" || k==="paid";
const id = (file:string,path:string) => JSON.stringify([file,path]);
export function classifyCosts(all: Candidate[], scripts: FileAnalysis[], edges: RequireEdge[], review: Review | undefined, defaultCurrency?:string, multiple=false) {
  const aliases = new Map<string,string|null>();
  for (const edge of edges) if (edge.alias) {
    const name = id(edge.from,edge.alias);
    aliases.set(name,aliases.has(name) || edge.status !== "resolved" ? null : edge.resolvedTo ?? null);
  }
  const uses = new Map<string,{currency:string;source:SourceRef}|null>();
  for (const a of scripts) for (const debit of a.debits ?? []) {
    const target = aliases.get(id(a.path,debit.alias));
    if (!target) continue;
    const k = id(target,debit.path);
    const prev = uses.get(k);
    uses.set(k,prev === null || (prev && prev.currency !== debit.currency) ? null :
      {currency:debit.currency,source:{file:a.path,lineStart:debit.line,lineEnd:debit.line}});
  }
  const overrides = new Map(review?.costs?.map(c=>[id(c.file,c.path),c]));
  const rows = new Map<Candidate,Classified>();
  const units = new Set<string>();
  for (const c of all) {
    if (c.role!=="cost" && c.role!=="paid") continue;
    const k=id(c.file,c.path), debit=uses.get(k), override=overrides.get(k);
    const conflict = debit===null || (debit && c.unit && c.unit!==debit.currency);
    const stale = override?.expectedAmount!==undefined && override.expectedAmount!==c.value;
    const contradicts = override && (
      (paid(override.kind) && override.currency!==undefined && override.currency!=="Robux") ||
      (override.kind==="shop" && override.currency==="Robux") ||
      (debit && (paid(override.kind) || (override.currency && override.currency!==debit.currency))) ||
      (c.costKind && c.costKind!==override.kind && override.kind!=="paid"));
    const issue = stale ? "stale override" : contradicts ? "conflicting override" : conflict ? "conflicting units" : undefined;
    const basis = issue ? "ambiguous" : override ? "creator" : debit ? "debit" : "config";
    const hint = c.path + " " + c.file.split("/").at(-1);
    const unit = override?.currency ?? debit?.currency ?? c.unit;
    const kind:CostKind = issue ? "unknown" : override?.kind ?? (
      c.role==="paid" ? (c.costKind ?? (/gamepass|passes/i.test(hint) ? "gamepass" : /product/i.test(hint) ? "product" : "paid")) :
      /^(energy|stamina|mana)$/i.test(unit ?? "") || /energy|stamina|manaCost/i.test(hint) ? "energy" :
      /craft|recipe|ingredients/i.test(hint) ? "craft" :
      /rebirth|prestige/i.test(hint) ? "rebirth" : "shop");
    const currency = paid(kind) ? "Robux" : issue ? undefined : unit ?? (kind==="energy" ? "Energy" : undefined);
    if (currency && kind==="shop") units.add(currency);
    rows.set(c,{path:c.path,kind,currency,issue,amount:c.value,basis,timed:false,unlock:c.unlock,effect:c.effect,
      source:{file:c.file,lineStart:c.line,lineEnd:c.line},use:debit?.source});
    overrides.delete(k);
  }
  const currency = review?.currency ?? defaultCurrency ?? (!multiple && units.size===1 ? [...units][0] : undefined);
  const costs: Candidate[]=[], purchases: Candidate[]=[];
  for (const [c,row] of rows) {
    if (paid(row.kind)) {
      if (c.value>0) purchases.push(c);
    } else if (row.kind==="shop" && !row.unlock && (row.currency ? row.currency===currency : !multiple && units.size<=1 && (!units.size || !currency || units.has(currency))) &&
        (c.value>=1 || (c.value===0 && c.effect))) {
      row.timed = true;
      row.currency ??= currency;
      costs.push(c);
    }
  }
  return {currency, costs, purchases, rows:[...rows.values()], unmatched:overrides.size};
}
