// A small Luau parser with resolved scopes. It exists for checks that need to know which
// variable a name means. It never guesses: code it can't read makes the whole file unread.
import { tokenize, type Token } from "./lexer.js";

export interface Variable {
  name: string;
  line: number;
  /** function that declares it, 0 for the script itself */
  fn: number;
  init?: Expr;
  param?: boolean;
  reads: { line: number; fn: number }[];
  writes: { line: number; fn: number }[];
}
export interface Fn { id: number; line: number; params: Variable[]; body: Stat[] }
export type Expr =
  | { k: "name"; name: string; line: number; ref: Variable | null }
  | { k: "text"; value: string; line: number; mixed: boolean }
  | { k: "value"; value: string; line: number }
  | { k: "index"; of: Expr; key?: string; by?: Expr; line: number }
  | { k: "call"; of: Expr; method?: string; args: Expr[]; line: number }
  | { k: "fn"; fn: Fn; line: number }
  | { k: "two"; op: string; a: Expr; b: Expr; line: number }
  | { k: "one"; op: string; a: Expr; line: number }
  | { k: "table"; items: { key?: string; by?: Expr; value: Expr }[]; line: number }
  | { k: "if"; parts: Expr[]; line: number }
  | { k: "group"; of: Expr; line: number };
export type Stat =
  | { k: "local"; vars: Variable[]; values: Expr[]; line: number }
  | { k: "function"; name: Expr; method?: string; fn: Fn; line: number }
  | { k: "assign"; to: Expr[]; op: string; values: Expr[]; line: number }
  | { k: "call"; call: Expr; line: number }
  | { k: "block"; body: Stat[]; line: number }
  | { k: "loop"; test: Expr[]; body: Stat[]; line: number }
  | { k: "if"; parts: { test?: Expr; body: Stat[] }[]; line: number }
  | { k: "return"; values: Expr[]; line: number };
export interface Script {
  body: Stat[];
  fns: Fn[];
  variables: Variable[];
  /** names that no scope declares */
  globals: { name: string; line: number; fn: number; use: "read" | "write" | "call" | "index" }[];
  /** words inside `{expressions}` of interpolated strings, which are not parsed */
  loose: Set<string>;
}

const POWER: Record<string, [number, number]> = {
  or: [1, 1], and: [2, 2], "<": [3, 3], ">": [3, 3], "<=": [3, 3], ">=": [3, 3], "~=": [3, 3], "==": [3, 3],
  "..": [5, 4], "+": [6, 6], "-": [6, 6], "*": [7, 7], "/": [7, 7], "//": [7, 7], "%": [7, 7], "^": [10, 9],
};
const ENDS = new Set(["end", "else", "elseif", "until"]);
class Unread extends Error {}

export function parseLuau(source: string, tokens: Token[] = tokenize(source)): Script | null {
  if (tokens.length > 400_000) return null;
  try { return new Parser(tokens).script(); } catch (e) {
    if (e instanceof Unread || e instanceof RangeError) return null;
    throw e;
  }
}

class Parser {
  private i = 0;
  private scopes: Map<string, Variable>[] = [new Map()];
  private fn = 0;
  private depth = 0;
  private out: Script = { body: [], fns: [], variables: [], globals: [], loose: new Set() };
  constructor(private t: Token[]) {}

  script(): Script {
    this.out.body = this.block();
    if (this.t[this.i]!.type !== "eof") throw new Unread();
    return this.out;
  }

  private at(v: string, n = 0) { const t = this.t[this.i + n]; return !!t && t.type !== "string" && t.value === v; }
  private take(v: string) { if (!this.at(v)) return false; this.i++; return true; }
  private need(v: string) { if (!this.take(v)) throw new Unread(); }
  private get line() { return this.t[this.i]!.line; }
  private word(): string {
    const t = this.t[this.i]!;
    if (t.type !== "name" && !["type", "export", "continue"].includes(t.type === "keyword" ? t.value : "")) throw new Unread();
    this.i++;
    return t.value;
  }
  private declare(name: string, line: number, init?: Expr, param?: boolean): Variable {
    const v: Variable = { name, line, fn: this.fn, reads: [], writes: [], ...(init ? { init } : {}), ...(param ? { param } : {}) };
    this.scopes.at(-1)!.set(name, v);
    this.out.variables.push(v);
    return v;
  }
  private name(name: string, line: number): Expr {
    for (let s = this.scopes.length - 1; s >= 0; s--) {
      const ref = this.scopes[s]!.get(name);
      if (ref) { ref.reads.push({ line, fn: this.fn }); return { k: "name", name, line, ref }; }
    }
    this.out.globals.push({ name, line, fn: this.fn, use: "read" });
    return { k: "name", name, line, ref: null };
  }
  /** The name was read by mistake: it is the target of an assignment. */
  private written(e: Expr) {
    if (e.k !== "name") return;
    if (e.ref) { e.ref.reads.pop(); e.ref.writes.push({ line: e.line, fn: this.fn }); return; }
    const all = this.out.globals;
    let at = all.length - 1;
    while (at >= 0 && !(all[at]!.name === e.name && all[at]!.line === e.line && all[at]!.use === "read")) at--;
    if (at >= 0) all[at]!.use = "write";
  }
  private used(e: Expr, use: "call" | "index") {
    if (e.k !== "name" || e.ref) return;
    const g = this.out.globals.at(-1);
    if (g && g.name === e.name && g.use === "read") g.use = use;
  }
  private scoped<T>(work: () => T): T {
    this.scopes.push(new Map());
    if (++this.depth > 180) throw new Unread();
    try { return work(); } finally { this.scopes.pop(); this.depth--; }
  }

  private block(): Stat[] {
    const out: Stat[] = [];
    while (this.t[this.i]!.type !== "eof" && !(this.t[this.i]!.type === "keyword" && ENDS.has(this.t[this.i]!.value))) {
      if (this.take(";")) continue;
      const s = this.statement();
      if (s) out.push(s);
    }
    return out;
  }
  private body(end = "end"): Stat[] {
    const b = this.scoped(() => this.block());
    this.need(end);
    return b;
  }

  private statement(): Stat | null {
    const line = this.line, t = this.t[this.i]!;
    // @native function f() end · the lexer drops the @
    if (t.type === "name" && ["native", "checked", "deprecated"].includes(t.value) && (this.at("function", 1) || this.at("local", 1))) this.i++;
    if (this.take("local")) {
      if (this.take("function")) {
        const v = this.declare(this.word(), line);
        const fn = this.functionBody(line);
        v.init = { k: "fn", fn, line };
        return { k: "local", vars: [v], values: [v.init], line };
      }
      const names: { name: string; line: number }[] = [];
      do { const at = this.line; names.push({ name: this.word(), line: at }); if (this.take(":")) this.type(); } while (this.take(","));
      const values = this.take("=") ? this.list() : [];
      return { k: "local", vars: names.map((n, i) => this.declare(n.name, n.line, values[i])), values, line };
    }
    if (this.take("function")) {
      let name = this.name(this.word(), line), method: string | undefined;
      const plain = !this.at(".") && !this.at(":");
      if (!plain) this.used(name, "index");
      while (this.take(".")) name = { k: "index", of: name, key: this.word(), line };
      if (this.take(":")) method = this.word();
      if (plain) this.written(name);
      const fn = this.functionBody(line, method !== undefined);
      return { k: "function", name, ...(method ? { method } : {}), fn, line };
    }
    if (this.take("do")) return { k: "block", body: this.body(), line };
    if (this.take("while")) {
      const test = this.expr();
      this.need("do");
      return { k: "loop", test: [test], body: this.body(), line };
    }
    if (this.take("repeat")) return this.scoped((): Stat => {
      const body = this.block();
      this.need("until");
      return { k: "loop", body, test: [this.expr()], line };
    });
    if (this.take("for")) {
      const names: string[] = [];
      do { names.push(this.word()); if (this.take(":")) this.type(); } while (this.take(","));
      if (!this.take("=")) this.need("in");
      const test = this.list();
      this.need("do");
      const body = this.scoped(() => { for (const n of names) this.declare(n, line, undefined, true); return this.block(); });
      this.need("end");
      return { k: "loop", test, body, line };
    }
    if (this.take("if")) {
      const parts: { test?: Expr; body: Stat[] }[] = [];
      do { const test = this.expr(); this.need("then"); parts.push({ test, body: this.scoped(() => this.block()) }); } while (this.take("elseif"));
      if (this.take("else")) parts.push({ body: this.scoped(() => this.block()) });
      this.need("end");
      return { k: "if", parts, line };
    }
    if (this.take("return")) {
      const done = this.t[this.i]!.type === "eof" || this.at(";") || (this.t[this.i]!.type === "keyword" && ENDS.has(this.t[this.i]!.value));
      return { k: "return", values: done ? [] : this.list(), line };
    }
    if (this.take("break")) return null;
    if (t.type === "keyword" && t.value === "continue") { this.i++; return null; }
    if ((t.type === "keyword" && t.value === "export") || (this.at("type") && this.t[this.i + 1]?.type === "name")) {
      if (this.at("export")) this.i++;
      this.need("type");
      if (this.at("function")) throw new Unread();
      this.word();
      if (this.at("<")) this.angle();
      this.need("=");
      this.type();
      return null;
    }
    const first = this.suffixed();
    if (this.at("=") || this.at(",")) {
      const to = [first];
      while (this.take(",")) to.push(this.suffixed());
      this.need("=");
      for (const e of to) this.written(e);
      return { k: "assign", to, op: "=", values: this.list(), line };
    }
    const op = this.t[this.i]!.value;
    if (["+=", "-=", "*=", "/=", "//=", "%=", "^=", "..="].includes(op)) {
      this.i++;
      if (first.k === "name" && first.ref) first.ref.writes.push({ line, fn: this.fn });
      return { k: "assign", to: [first], op, values: [this.expr()], line };
    }
    if (first.k !== "call") throw new Unread();
    return { k: "call", call: first, line };
  }

  private functionBody(line: number, self = false): Fn {
    const outer = this.fn, id = this.out.fns.length + 1;
    const fn: Fn = { id, line, params: [], body: [] };
    this.out.fns.push(fn);
    this.fn = id;
    this.scoped(() => {
      if (this.at("<")) this.angle();
      this.need("(");
      if (self) fn.params.push(this.declare("self", line, undefined, true));
      while (!this.at(")")) {
        if (this.take("...")) { if (this.take(":")) this.type(); break; }
        const at = this.line;
        fn.params.push(this.declare(this.word(), at, undefined, true));
        if (this.take(":")) this.type();
        if (!this.take(",")) break;
      }
      this.need(")");
      if (this.take(":")) this.type();
      fn.body = this.block();
    });
    this.need("end");
    this.fn = outer;
    return fn;
  }

  private list(): Expr[] { const out = [this.expr()]; while (this.take(",")) out.push(this.expr()); return out; }
  private expr(limit = 0): Expr {
    if (++this.depth > 180) throw new Unread();
    const line = this.line;
    let a: Expr;
    const unary = ["not", "-", "#"].find((o) => this.at(o));
    if (unary) { this.i++; a = { k: "one", op: unary, a: this.expr(8), line }; }
    else a = this.simple();
    for (;;) {
      if (this.take("::")) { this.type(); continue; }
      const t = this.t[this.i]!, power = t.type === "op" || t.type === "keyword" ? POWER[t.value] : undefined;
      if (!power || power[0] <= limit) break;
      this.i++;
      a = { k: "two", op: t.value, a, b: this.expr(power[1]), line: t.line };
    }
    this.depth--;
    return a;
  }
  private simple(): Expr {
    const t = this.t[this.i]!, line = t.line;
    if (t.type === "number" || (t.type === "keyword" && ["nil", "true", "false"].includes(t.value)) || this.at("...")) { this.i++; return { k: "value", value: t.value, line }; }
    if (t.type === "string") return this.suffixes(this.text());
    if (this.take("function")) return { k: "fn", fn: this.functionBody(line), line };
    if (this.at("{")) return this.table();
    if (this.take("if")) {
      const parts = [this.expr()];
      this.need("then");
      parts.push(this.expr());
      while (this.take("elseif")) { parts.push(this.expr()); this.need("then"); parts.push(this.expr()); }
      this.need("else");
      parts.push(this.expr());
      return { k: "if", parts, line };
    }
    return this.suffixed();
  }
  private text(): Expr {
    const t = this.t[this.i++]!;
    if (t.interpolated) for (const m of t.value.matchAll(/[A-Za-z_]\w*/g)) this.out.loose.add(m[0]);
    return { k: "text", value: t.value, line: t.line, mixed: !!t.interpolated };
  }
  private table(): Expr {
    const line = this.line, items: { key?: string; by?: Expr; value: Expr }[] = [];
    this.need("{");
    while (!this.at("}")) {
      if (this.take("[")) { const by = this.expr(); this.need("]"); this.need("="); items.push({ by, value: this.expr() }); }
      else if (this.t[this.i]!.type !== "string" && this.at("=", 1)) { const key = this.word(); this.i++; items.push({ key, value: this.expr() }); }
      else items.push({ value: this.expr() });
      if (!this.take(",") && !this.take(";")) break;
    }
    this.need("}");
    return { k: "table", items, line };
  }
  private suffixed(): Expr {
    const line = this.line;
    if (this.take("(")) { const of = this.expr(); this.need(")"); return this.suffixes({ k: "group", of, line }); }
    return this.suffixes(this.name(this.word(), line));
  }
  private suffixes(e: Expr): Expr {
    for (;;) {
      const line = this.line, t = this.t[this.i]!;
      if (this.at(".")) { this.used(e, "index"); this.i++; e = { k: "index", of: e, key: this.word(), line }; }
      else if (this.at("[")) { this.used(e, "index"); this.i++; const by = this.expr(); this.need("]"); e = { k: "index", of: e, by, ...(by.k === "text" && !by.mixed ? { key: by.value } : {}), line }; }
      else if (this.at(":") && this.t[this.i + 1]?.type !== "string") {
        this.used(e, "index");
        this.i++;
        const method = this.word();
        e = { k: "call", of: e, method, args: this.args(), line };
      } else if (this.at("(") || this.at("{") || t.type === "string") { this.used(e, "call"); e = { k: "call", of: e, args: this.args(), line }; }
      else return e;
    }
  }
  private args(): Expr[] {
    if (this.t[this.i]!.type === "string") return [this.text()];
    if (this.at("{")) return [this.table()];
    this.need("(");
    const out = this.at(")") ? [] : this.list();
    this.need(")");
    return out;
  }

  // Types are read only to find their end.
  private type(): void {
    if (++this.depth > 180) throw new Unread();
    if (!this.take("|")) this.take("&");
    do { this.plainType(); while (this.take("?")); } while (this.take("|") || this.take("&"));
    this.depth--;
  }
  private plainType(): void {
    const t = this.t[this.i]!;
    if (t.type === "string" || ["nil", "true", "false"].includes(t.value)) { this.i++; return; }
    if (this.take("...")) return this.type();
    if (this.at("<")) this.angle();
    if (this.at("(")) { this.balanced("(", ")"); if (this.take("->")) this.type(); return; }
    if (this.at("{")) return this.balanced("{", "}");
    const name = this.word();
    if (name === "typeof" && this.at("(")) return this.balanced("(", ")");
    while (this.take(".")) this.word();
    if (this.at("<")) this.angle();
    this.take("...");
  }
  private angle(): void {
    this.need("<");
    while (!this.at(">")) { this.type(); if (this.take("=")) this.type(); if (!this.take(",")) break; }
    this.need(">");
  }
  private balanced(open: string, close: string): void {
    this.need(open);
    for (let n = 1; n;) {
      const t = this.t[this.i]!;
      if (t.type === "eof") throw new Unread();
      if (this.at(open)) n++;
      if (this.at(close)) n--;
      this.i++;
    }
  }
}

/** Every expression and statement below a node, functions included. */
/** `expr` can return false to leave out what is inside. */
export function visit(body: Stat[], on: { expr?: (e: Expr) => void | false; stat?: (s: Stat) => void }): void {
  const expr = (e: Expr): void => {
    if (on.expr?.(e) === false) return;
    switch (e.k) {
      case "index": expr(e.of); if (e.by) expr(e.by); break;
      case "call": expr(e.of); e.args.forEach(expr); break;
      case "fn": stats(e.fn.body); break;
      case "two": expr(e.a); expr(e.b); break;
      case "one": expr(e.a); break;
      case "table": for (const i of e.items) { if (i.by) expr(i.by); expr(i.value); } break;
      case "if": e.parts.forEach(expr); break;
      case "group": expr(e.of);
    }
  };
  const stats = (list: Stat[]): void => {
    for (const s of list) {
      on.stat?.(s);
      switch (s.k) {
        case "local": case "return": s.values.forEach(expr); break;
        case "function": expr(s.name); stats(s.fn.body); break;
        case "assign": s.to.forEach(expr); s.values.forEach(expr); break;
        case "call": expr(s.call); break;
        case "block": stats(s.body); break;
        case "loop": s.test.forEach(expr); stats(s.body); break;
        case "if": for (const p of s.parts) { if (p.test) expr(p.test); stats(p.body); }
      }
    }
  };
  stats(body);
}
