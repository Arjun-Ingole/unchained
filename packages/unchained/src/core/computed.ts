import type { Db, Row } from "../db/types.ts";
import type { ResourceDef } from "./define.ts";
import type { Column } from "./schema.ts";
import { labelFor } from "./words.ts";

/** A column that isn't in the table. It can only be read. */
export type Computed = { type?: "text" | "number" | "boolean" | "date" | "datetime" } & (
  | {
      /**
       * Makes the value from a record. It gets the columns this resource lists, without the
       * sensitive ones, and can't be sorted, searched or filtered by.
       */
      value: (record: Row) => unknown;
    }
  | {
      /**
       * An SQL expression over the table's own columns, which works like any other column. What it
       * says is seen by everyone who sees the list, whatever columns it uses.
       */
      sql: string;
    }
);

/** Turns the definition of computed columns into columns, and tries their SQL. */
export async function computedColumns(
  r: ResourceDef,
  conn: Db,
  tableSql: string,
  real: Map<string, Column>,
  fail: (message: string) => never,
): Promise<Map<string, Column>> {
  const found = new Map<string, Column>();
  for (const [name, def] of Object.entries(r.computed ?? {})) {
    if (real.has(name)) fail(`computed "${name}" has the name of a column in the table`);
    if (!r.columns.includes(name)) fail(`computed "${name}" isn't in columns`);
    const kind = def.type ?? "text";
    const base = {
      ...{
        name,
        kind,
        label: labelFor(name, kind),
        nullable: true,
        hasDefault: false,
        generated: true,
      },
      ...{ required: false, sensitive: Object.hasOwn(r.sensitive ?? {}, name) },
    };
    if ("value" in def) {
      found.set(name, { ...base, type: kind, compute: def.value });
      continue;
    }
    const { type, expression } = conn.dialect.computed(def.sql, kind);
    found.set(name, { ...base, type, expression });
    try {
      await conn.read((tx) => tx.query(`SELECT ${expression} AS x FROM ${tableSql} b WHERE 1 = 0`));
    } catch (e) {
      fail(`the SQL of computed "${name}" doesn't work: ${(e as Error).message}`);
    }
  }
  return found;
}

/** Said once for each column, not for every record in every list. */
const failed = new WeakSet<Column>();

/** What the `value` function makes of a record. `visible` holds what everyone may see of it. */
export function compute(c: Column, visible: Row): unknown {
  try {
    const value = c.compute?.(visible) ?? null;
    if (!(value instanceof Date)) return value;
    return c.kind === "date" ? value.toISOString().slice(0, 10) : value.toISOString();
  } catch (e) {
    // One record it can't handle must not take the whole list away.
    if (!failed.has(c)) console.error(`[unchained] computed "${c.name}" failed on a record:`, e);
    failed.add(c);
    return null;
  }
}
