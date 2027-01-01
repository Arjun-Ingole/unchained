import { createHash } from "node:crypto";
import { Params } from "../db/dialect.ts";
import type { Store } from "../store/index.ts";
import type { App, Resource } from "./compile.ts";
import type { AppDef } from "./define.ts";
import { AppError, notFound } from "./errors.ts";
import { hasKey, splitKey } from "./keys.ts";
import type { Rows } from "./rows.ts";
import type { Column, Table } from "./schema.ts";

/*
 * Two resources can show the same table, under other names and with other keys. What a call holds
 * on to is therefore the row itself: its database, its table and the table's own key.
 */

/** What tells the rows of a resource's table apart, whichever resource shows them. */
export interface Identity {
  table: string;
  keys: Column[];
}

export function identityOf(def: AppDef, conn: Resource["conn"], t: Table, keys: Column[]) {
  // One connection can be listed under several names. The first one stands for all of them.
  const database = Object.entries(def.databases).find(
    ([, db]) => ("primary" in db ? db.primary : db) === conn,
  );
  const own = t.primaryKey.flatMap((name) => t.columns.get(name) ?? []);
  return {
    table: JSON.stringify([database?.[0], t.schema, t.name]),
    keys: own.length ? own : keys.toSorted((a, b) => (a.name < b.name ? -1 : 1)),
  };
}

/** Without a key of its own, nothing says that two ways to name a row mean the same one. */
export function checkTargets(resources: Resource[]): void {
  const calling = resources.filter((r) => Object.values(r.allActions).some((a) => a.call));
  const names = (r: Resource) => JSON.stringify(r.identity.keys.map((k) => k.name));
  for (const r of calling) {
    const other = calling.find((x) => x.identity.table === r.identity.table);
    if (other && names(other) !== names(r)) {
      throw new Error(
        `Resource "${r.name}": its table has no primary key, and "${other.name}" names the same rows by other columns. Both call other services, so give them the same primaryKey`,
      );
    }
  }
}

/** Names the row behind a record. Two calls about the same row can't be open at once. */
export async function targetOf(rows: Rows, r: Resource, record: string): Promise<string> {
  const { table, keys } = r.identity;
  const at = (name: string) => r.keys.findIndex((k) => k.name === name);
  let values: string[];
  if (keys.length === r.keys.length && keys.every((k) => at(k.name) >= 0)) {
    const parts = splitKey(r, record);
    values = keys.map((k) => parts[at(k.name)] as string);
  } else {
    const row = await rows.guard(() =>
      r.conn.read(async (tx) => {
        const params = new Params(r.dialect);
        const where = hasKey(r, record, params);
        return (await rows.select(tx, { ...r, cols: keys }, where, params))[0];
      }),
    );
    if (!row) throw notFound();
    values = keys.map((k) => String(row[k.name]));
  }
  // A digest, because a long key doesn't fit in an index.
  return createHash("sha256")
    .update(JSON.stringify([table, ...values]))
    .digest("hex");
}

/**
 * Names the rows of calls that were left open before calls had one, or that a server which isn't
 * updated yet has started. Without that, they would only be in the way of their own resource.
 */
export async function nameOldCalls(app: App, rows: Rows, store: Store): Promise<void> {
  for (const c of await store.calls.unnamed()) {
    const r = app.resources.get(c.resource);
    if (!r) continue;
    try {
      await store.calls.name(c.id, await targetOf(rows, r, c.record));
    } catch (e) {
      // The record is gone or its key no longer fits, so nobody can start another call for it.
      if (e instanceof AppError && e.code !== "unavailable") continue;
      throw e;
    }
  }
}
