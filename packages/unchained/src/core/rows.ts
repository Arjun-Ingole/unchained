import { ident, type Row, type Tx } from "../db/types.ts";
import { signer } from "../store/crypto.ts";
import type { Access } from "./access.ts";
import { human } from "./access.ts";
import type { Resource } from "./compile.ts";
import type { Actor, Human } from "./define.ts";
import { AppError, notFound } from "./errors.ts";
import type { Column } from "./schema.ts";

export const MASK = "••••••";

export interface RecordView {
  id: string;
  /** Keyed digest of the whole row. Send it back with an action to prove you acted on current data. */
  version: string;
  values: Row;
}

/** Longer keys can't be indexed in the audit log, so records with them can't be opened. */
const MAX_KEY = 500;

/** Checks a record key before it is used or logged. A bad one looks like a missing record. */
export function recordKey(raw: unknown): string {
  if (typeof raw !== "string" || !raw || raw.length > MAX_KEY) throw notFound();
  return raw;
}

/** The form a value takes as a bound parameter. */
const asText = (c: Column, v: unknown): string | null => {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString();
  return c.kind === "json" ? JSON.stringify(v) : String(v);
};

/** Builds and runs the SQL for your tables. Row scopes and masking are applied here. */
export class Rows {
  /** Digest of data the reader may not see in full, such as a row with masked columns. */
  readonly sign: (text: string) => string;

  constructor(
    private access: Access,
    secret: string,
  ) {
    this.sign = signer(secret, "versions");
  }

  /** What every row this person may see has in common. Null when they may see none. */
  scopeValues(h: Human, r: Resource): Row | null {
    return r.scope ? r.scope(h) : {};
  }

  /**
   * True if new values would clearly put a record outside the person's scope. An early answer
   * only: after writing, the record is read back through the scope, which is what counts.
   */
  outside(h: Human, r: Resource, values: Row): boolean {
    const s = this.scopeValues(h, r);
    return !s || Object.entries(s).some(([k, v]) => k in values && String(values[k]) !== String(v));
  }

  /** Turns a resource's row scope into SQL. Returns null when the person may see no rows. */
  scope(actor: Actor, r: Resource, params: unknown[]): string | null {
    const s = this.scopeValues(human(actor), r);
    if (!s) return null;
    return (
      Object.entries(s)
        .map(([col, value]) => this.equals(r, col, value, params))
        .join(" AND ") || "true"
    );
  }

  equals(r: Resource, col: string, value: unknown, params: unknown[]): string {
    const c = r.all.get(col);
    if (!c) throw new Error(`Resource "${r.name}": unknown column "${col}"`);
    params.push(String(value));
    return `b.${ident(col)} = $${params.length}::text::${c.pgType}`;
  }

  private columns(r: Resource): string {
    const cols = r.cols.map((c) => {
      // 64-bit and decimal numbers travel as text: JSON numbers would lose precision.
      const exact = /^(bigint|numeric)/.test(c.pgType) ? "::text" : "";
      return `b.${ident(c.name)}${exact} AS ${ident(c.name)}`;
    });
    const digest = "encode(sha256(convert_to(row_to_json(b)::text, 'UTF8')), 'hex')";
    return `${digest} AS "$version", ${cols.join(", ")}`;
  }

  async select(tx: Tx, r: Resource, tail: string, params: unknown[]): Promise<Row[]> {
    const rows = await tx.query<{ j: string }>(
      `SELECT row_to_json(t)::text AS j FROM
         (SELECT ${this.columns(r)} FROM ${r.tableSql} b WHERE ${tail}) t`,
      params,
    );
    return rows.map((x) => {
      const row = JSON.parse(x.j) as Row;
      // The plain digest must not leave this function: it covers columns the reader can't see.
      return { ...row, $version: this.sign(`${r.name}\n${row.$version}`) };
    });
  }

  view(actor: Actor, r: Resource, row: Row, reveal: boolean): RecordView {
    const values: Row = {};
    for (const c of r.cols) {
      const show = reveal ? this.access.canSee(actor, r, c) : !c.sensitive;
      values[c.name] = show || row[c.name] == null ? row[c.name] : MASK;
    }
    return { id: String(row[r.pk.name]), version: String(row.$version), values };
  }

  /** Database errors caused by malformed values become a normal "invalid" answer. */
  async guard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      const err = e as Error & { code?: string; errno?: string };
      const code = String(err.errno ?? err.code ?? "");
      if (/^22/.test(code))
        throw new AppError("invalid", "One of the values has the wrong format.");
      if (code === "55P03" || code === "57014") {
        throw new AppError("unavailable", "The database took too long. Try again.");
      }
      if (/^23/.test(code)) {
        throw new AppError(
          "conflict",
          "The database rejected this change because of a constraint.",
        );
      }
      if (/^[0-9A-Z]{5}$/.test(code)) {
        // The driver's error holds every parameter, and this one ends up in the server's log.
        const safe = new Error(`Database error ${code}: ${err.message}`);
        if (err.stack) safe.stack = err.stack;
        throw safe;
      }
      throw e;
    }
  }

  async find(tx: Tx, actor: Actor, r: Resource, id: string, lock = false): Promise<Row> {
    const params: unknown[] = [];
    const scope = this.scope(actor, r, params);
    if (scope === null) throw notFound();
    const where = `${scope} AND ${this.equals(r, r.pk.name, recordKey(id), params)}`;
    if (lock) {
      await tx.query(`SELECT 1 FROM ${r.tableSql} b WHERE ${where} FOR UPDATE`, params);
    }
    const [row] = await this.select(tx, r, where, params);
    if (!row) throw notFound();
    return row;
  }

  /** The records with these keys that the actor may see, in one query. */
  async findMany(tx: Tx, actor: Actor, r: Resource, ids: string[]): Promise<Row[]> {
    const params: unknown[] = [];
    const scope = this.scope(actor, r, params);
    if (scope === null || !ids.length) return [];
    return this.select(tx, r, `${scope} AND ${this.among(r, ids, params)}`, params);
  }

  /** Matches any of these keys, sent as one parameter however many there are. */
  among(r: Resource, ids: string[], params: unknown[]): string {
    params.push(JSON.stringify(ids));
    return `b.${ident(r.pk.name)} = ANY(ARRAY(SELECT
      jsonb_array_elements_text($${params.length}::text::jsonb)::${r.pk.pgType}))`;
  }

  /** Adds a record and returns its key. */
  async insert(tx: Tx, r: Resource, values: Row): Promise<string> {
    const params: unknown[] = [];
    const cols = Object.entries(values).map(([col, v]) => {
      const c = r.all.get(col);
      if (!c || c.generated) throw new Error(`Can't set column "${col}"`);
      params.push(asText(c, v));
      return { name: ident(col), value: `$${params.length}::text::${c.pgType}` };
    });
    const row = cols.length
      ? `(${cols.map((c) => c.name).join(", ")}) VALUES (${cols.map((c) => c.value).join(", ")})`
      : "DEFAULT VALUES";
    const [added] = await tx.query<{ id: string }>(
      `INSERT INTO ${r.tableSql} AS b ${row} RETURNING b.${ident(r.pk.name)}::text AS id`,
      params,
    );
    if (!added) throw new AppError("conflict", "The database didn't add this record.");
    if (added.id.length > MAX_KEY) throw new AppError("invalid", "The record's key is too long.");
    return added.id;
  }

  async update(tx: Tx, r: Resource, id: string, values: Row): Promise<void> {
    const params: unknown[] = [];
    const sets = Object.entries(values).map(([col, v]) => {
      const c = r.all.get(col);
      if (!c || col === r.pk.name) throw new Error(`Can't update column "${col}"`);
      params.push(asText(c, v));
      return `${ident(col)} = $${params.length}::text::${c.pgType}`;
    });
    if (!sets.length) return;
    await tx.query(
      `UPDATE ${r.tableSql} b SET ${sets.join(", ")} WHERE ${this.equals(r, r.pk.name, id, params)}`,
      params,
    );
  }

  /** What changed. Pass an empty `before` for a new record. */
  diff(r: Resource, before: Row, after: Row) {
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const c of r.cols) {
      const from = before[c.name] ?? null;
      const to = after[c.name] ?? null;
      if (JSON.stringify(from) === JSON.stringify(to)) continue;
      changes[c.name] = c.sensitive ? { from: MASK, to: `${MASK} (changed)` } : { from, to };
    }
    return changes;
  }
}
