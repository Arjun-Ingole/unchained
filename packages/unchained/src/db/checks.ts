import type { ColumnInfo } from "./inspect.ts";

/*
 * Many schemas have no enum type and write its choices as a check: status IN ('open', 'closed').
 * This recognises the ways databases write that down. Anything else, such as a second condition,
 * is not a plain list of choices, and then the column stays what it is.
 */

interface Token {
  kind: "name" | "string" | "other";
  text: string;
}

const TOKEN =
  /\s+|--[^\n]*|\/\*[\s\S]*?\*\/|(?<string>[Ee]?'(?:[^'\\]|''|\\[\s\S])*')|(?<quoted>"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[A-Za-z_][^\]]*\])|(?<name>[\p{L}_][\p{L}\p{N}_$]*)|(?<other>::|==|[\s\S])/gu;
const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", "0": "\0", Z: "\x1a" };

/** `escapes`: a backslash in text means something, as in MySQL. */
function tokens(sql: string, escapes: boolean): Token[] {
  // Without escapes a backslash is a letter like any other, also right before the last quote.
  const pattern = escapes ? TOKEN : new RegExp(TOKEN.source.replace("[^'\\\\]", "[^']"), "gu");
  return [...sql.matchAll(pattern)].flatMap(({ groups = {} }): Token[] => {
    const { string, quoted, name, other } = groups;
    if (string !== undefined) {
      const inner = string.replace(/^[Ee]?'|'$/g, "").replaceAll("''", "'");
      const text = escapes
        ? inner.replace(/\\([\s\S])/g, (_, c: string) => ESCAPES[c] ?? c)
        : inner;
      return [{ kind: "string", text }];
    }
    if (quoted !== undefined) {
      const inner = quoted.slice(1, -1);
      const q = quoted.charAt(0);
      return [{ kind: "name", text: q === "[" ? inner : inner.replaceAll(q + q, q) }];
    }
    if (name !== undefined) return [{ kind: "name", text: name }];
    return other === undefined ? [] : [{ kind: "other", text: other }];
  });
}

class Mismatch extends Error {}

/** Reads one expression and remembers the column and the choices it allows. */
class Reader {
  column: string | undefined;
  readonly options = new Set<string>();
  private at = 0;
  constructor(private all: Token[]) {}

  private is(text: string): boolean {
    const t = this.all[this.at];
    return !!t && t.kind !== "string" && t.text.toLowerCase() === text;
  }
  private take(text: string): boolean {
    if (!this.is(text)) return false;
    this.at++;
    return true;
  }
  private need(text: string): void {
    if (!this.take(text)) throw new Mismatch();
  }
  /** Skips ::text, ::character varying(20)[] and the like. */
  private casts(): void {
    while (this.take("::")) {
      if (this.all[this.at++]?.kind !== "name") throw new Mismatch();
      this.take("varying");
      if (this.take("(")) {
        this.at++;
        this.need(")");
      }
      while (this.take("[")) this.need("]");
    }
  }
  private text(): void {
    if (this.take("(")) {
      this.text();
      this.need(")");
    } else {
      // MySQL names the character set in front.
      const first = this.all[this.at];
      if (first?.kind === "name" && /^_[a-z]/i.test(first.text)) this.at++;
      const t = this.all[this.at++];
      if (t?.kind !== "string") throw new Mismatch();
      this.options.add(t.text);
    }
    this.casts();
  }
  private list(end: string): void {
    do this.text();
    while (this.take(","));
    this.need(end);
  }
  private array(): void {
    if (this.take("(")) {
      this.array();
      this.need(")");
    } else {
      this.need("array");
      this.need("[");
      this.list("]");
    }
    this.casts();
  }
  private operand(): void {
    if (this.take("(")) {
      this.operand();
      this.need(")");
    } else {
      const t = this.all[this.at++];
      if (t?.kind !== "name" || (this.column ?? t.text) !== t.text) throw new Mismatch();
      this.column = t.text;
    }
    this.casts();
  }
  private comparison(): void {
    this.operand();
    if (this.take("is")) this.need("null");
    else if (this.take("in")) {
      this.need("(");
      this.list(")");
    } else {
      if (!this.take("=")) this.need("==");
      if (this.take("any")) {
        this.need("(");
        this.array();
        this.need(")");
      } else this.text();
    }
  }
  /** Brackets can hold a condition or only a name, so the condition is tried first. */
  private term(): void {
    const start = this.at;
    if (this.take("(")) {
      try {
        this.either();
        this.need(")");
        return;
      } catch (e) {
        if (!(e instanceof Mismatch)) throw e;
        this.at = start;
      }
    }
    this.comparison();
  }
  private either(): void {
    do this.term();
    while (this.take("or"));
  }
  whole(): boolean {
    this.either();
    return this.at === this.all.length && this.options.size > 0;
  }
}

interface Choices {
  column: string;
  options: string[];
}
function read(all: Token[]): Choices[] {
  const reader = new Reader(all);
  try {
    const { options } = reader;
    return reader.whole() ? [{ column: reader.column as string, options: [...options] }] : [];
  } catch (e) {
    if (e instanceof Mismatch) return [];
    throw e;
  }
}

/** The choices that the expression of a check allows, if that is all it says. */
export const choicesIn = (check: string, escapes = false): Choices[] =>
  read(tokens(check, escapes));

/** The same for every check in a CREATE TABLE statement. */
export function choicesInTable(sql: string): Choices[] {
  const all = tokens(sql, false);
  return all.flatMap((t, i) => {
    if (t.kind !== "name" || t.text.toLowerCase() !== "check" || all[i + 1]?.text !== "(")
      return [];
    let depth = 0;
    const end = all.findIndex((x, j) => {
      if (j <= i || x.kind !== "other") return false;
      if (x.text === "(") depth++;
      if (x.text === ")") depth--;
      return depth === 0;
    });
    return end < 0 ? [] : read(all.slice(i + 2, end));
  });
}

/** Turns text columns with a fixed list of choices into ones to choose from. */
export function withChoices(columns: ColumnInfo[], found: Choices[]): ColumnInfo[] {
  return columns.map((c) => {
    const own = found.filter((f) => f.column.toLowerCase() === c.name.toLowerCase());
    // Each check must hold, so with several only what is in all of them is possible.
    const options = own[0]?.options.filter((o) => own.every((f) => f.options.includes(o)));
    return c.kind === "text" && options?.length ? { ...c, kind: "enum", options } : c;
  });
}
