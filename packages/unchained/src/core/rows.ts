import { columnSql, Params } from "../db/dialect.ts";
import { DatabaseError } from "../db/errors.ts";
import type { Row, Tx } from "../db/types.ts";
import { signer } from "../store/crypto.ts";
import type { Access } from "./access.ts";
import { human } from "./access.ts";
import type { Resource } from "./compile.ts";
import { compute } from "./computed.ts";
import type { Actor, Human } from "./define.ts";
import { AppError, notFound } from "./errors.ts";
import { filled } from "./fill.ts";
import { hasAnyKey, hasKey, joinKey, keyOf } from "./keys.ts";
import type { Column } from "./schema.ts";

export const MASK = "••••••";

export interface RecordView {
  id: string;
  /** Keyed digest of the whole row. Send it back with an action to prove you acted on current data. */
  version: string;
  values: Row;
  /** What to call it. The key if there is nothing better. */
  title: string;
}

/** Longer keys can't be indexed in the audit log, so records with them can't be opened. */
const MAX_KEY = 500;

/** Each key of several columns is a condition of its own, and SQLite only takes 1000 of those. */
const MAX_TOGETHER = 500;

/** Checks a record key before it is used or logged. A bad one looks like a missing record. */
export function recordKey(raw: unknown): string {
  if (typeof raw !== "string" || !raw || raw.length > MAX_KEY) throw notFound();
  return raw;
}

/** The form a value takes as a bound parameter. */
const asText = (c: Column, v: unknown): string | null => {
  if (v == null) return null;
  if (v instanceof Date) return c.kind === "date" ? v.toISOString().slice(0, 10) : v.toISOString();
  return c.kind === "json" || c.kind === "list" ? JSON.stringify(v) : String(v);
};

/** Database errors caused by malformed values become a normal "invalid" answer. */
function explained(e: unknown): unknown {
  if (!(e instanceof DatabaseError)) return e;
  switch (e.problem) {
    case "format":
      return new AppError("invalid", "One of the values has the wrong format.");
    case "timeout":
      return new AppError("unavailable", "The database took too long. Try again.");
    case "constraint":
      return new AppError("conflict", "The database rejected this change because of a constraint.");
    default:
      e.message = `Database error ${e.code}: ${e.message}`;
      return e;
  }
}

/** Builds a part of a statement. Some databases refuse a malformed value before it is sent. */
export function building<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    throw explained(e);
  }
}

/** A column of the resource's table, which every query calls `b`, or what it is computed from. */
export const at = (r: Resource, col: string) =>
  columnSql(r.dialect, r.cols.find((c) => c.name === col) ?? (r.all.get(col) as Column));

/** What everyone who may see this record sees of it. */
export function openValues(r: Resource, row: Row): Row {
  const open = r.cols.filter((c) => !c.sensitive && !c.compute);
  return Object.fromEntries(open.map((c) => [c.name, row[c.name]]));
}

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
  scope(actor: Actor, r: Resource, params: Params): string | null {
    const s = this.scopeValues(human(actor), r);
    if (!s) return null;
    return (
      Object.entries(s)
        .map(([col, value]) => this.equals(r, col, value, params))
        .join(" AND ") || "true"
    );
  }

  equals(r: Resource, col: string, value: unknown, params: Params): string {
    const c = r.all.get(col);
    if (!c) throw new Error(`Resource "${r.name}": unknown column "${col}"`);
    return building(() => r.dialect.equals(at(r, col), c, String(value), params));
  }

  async select(tx: Tx, r: Resource, tail: string, params: Params): Promise<Row[]> {
    const columns = r.cols.filter((c) => !c.compute);
    const q = { table: r.tableSql, columns, all: [...r.all.values()], tail, params };
    const rows = await r.dialect.select(tx, q);
    // The plain digest must not leave this function: it covers columns the reader can't see.
    return rows.map((row) => ({ ...row, $version: this.sign(`${r.name}\n${row.$version}`) }));
  }

  /** Counts what matches. With a limit, it stops there. */
  async count(tx: Tx, r: Resource, where: string, params: Params, limit?: number) {
    const some = limit ? ` LIMIT ${limit}` : "";
    const [found] = await tx.query<{ n: number | string }>(
      `SELECT count(*) AS n FROM (SELECT 1 FROM ${r.tableSql} b WHERE ${where}${some}) t`,
      params.values,
    );
    return Number(found?.n ?? 0);
  }

  view(actor: Actor, r: Resource, row: Row, reveal: boolean): Omit<RecordView, "title"> {
    const values: Row = {};
    const visible = openValues(r, row);
    for (const c of r.cols) {
      if (c.compute) row = { ...row, [c.name]: compute(c, visible) };
      const show = reveal ? this.access.canSee(actor, r, c) : !c.sensitive;
      values[c.name] = show || row[c.name] == null ? row[c.name] : MASK;
    }
    return { id: keyOf(r, row), version: String(row.$version), values };
  }

  /** Runs something that uses a database. Errors caused by what was sent become normal answers. */
  async guard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      throw explained(e);
    }
  }

  async find(tx: Tx, actor: Actor, r: Resource, id: string, lock = false): Promise<Row> {
    const params = new Params(r.dialect);
    const scope = this.scope(actor, r, params);
    if (scope === null) throw notFound();
    const where = `${scope} AND ${hasKey(r, recordKey(id), params)}`;
    if (lock) await r.dialect.lock(tx, r.tableSql, where, params);
    const [row] = await this.select(tx, r, where, params);
    if (!row) throw notFound();
    return row;
  }

  /** The records with these keys that the actor may see. */
  async findMany(tx: Tx, actor: Actor, r: Resource, ids: string[]): Promise<Row[]> {
    if (r.keys.length > 1 && ids.length > MAX_TOGETHER) {
      const first = await this.findMany(tx, actor, r, ids.slice(0, MAX_TOGETHER));
      return [...first, ...(await this.findMany(tx, actor, r, ids.slice(MAX_TOGETHER)))];
    }
    const params = new Params(r.dialect);
    const scope = this.scope(actor, r, params);
    if (scope === null || !ids.length) return [];
    return this.select(tx, r, `${scope} AND ${hasAnyKey(r, ids, params)}`, params);
  }

  /** Adds a record and returns its key. */
  async insert(tx: Tx, r: Resource, values: Row): Promise<string> {
    const given = Object.entries(values).map(([col, v]) => {
      const c = r.all.get(col);
      if (!c || c.generated) throw new Error(`Can't set column "${col}"`);
      return { column: c, text: asText(c, v) };
    });
    const path = r.table.split(".");
    const key = await r.dialect.insert(tx, {
      ...{ path, table: r.tableSql, keys: r.keys, values: given },
    });
    if (!key) throw new AppError("conflict", "The database didn't add this record.");
    const id = joinKey(key);
    if (id.length > MAX_KEY) throw new AppError("invalid", "The record's key is too long.");
    return id;
  }

  /** Changes a record, along with what the definition sets on every change. */
  async update(tx: Tx, r: Resource, id: string, values: Row): Promise<void> {
    if (!Object.keys(values).length) return;
    await this.write(tx, r, id, { ...filled(r.touch, new Date()), ...values });
  }

  /** Only sets what the definition sets on every change. */
  touch = (tx: Tx, r: Resource, id: string) => this.write(tx, r, id, filled(r.touch, new Date()));

  private async write(tx: Tx, r: Resource, id: string, values: Row): Promise<void> {
    const params = new Params(r.dialect);
    const sets = Object.entries(values).map(([col, v]) => {
      const c = r.all.get(col);
      if (!c || r.keys.includes(c)) throw new Error(`Can't update column "${col}"`);
      return `${r.dialect.ident(col)} = ${r.dialect.value(c, asText(c, v), params)}`;
    });
    const key = hasKey(r, id, params);
    await tx.query(`UPDATE ${r.tableSql} AS b SET ${sets.join(", ")} WHERE ${key}`, params.values);
  }

  /** What changed. Pass an empty `before` for a new record. */
  diff(r: Resource, before: Row, after: Row) {
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const c of r.cols) {
      // What is computed changes along with what it is made from.
      if (!r.all.has(c.name)) continue;
      const from = before[c.name] ?? null;
      const to = after[c.name] ?? null;
      if (JSON.stringify(from) === JSON.stringify(to)) continue;
      changes[c.name] = c.sensitive ? { from: MASK, to: `${MASK} (changed)` } : { from, to };
    }
    return changes;
  }
}
