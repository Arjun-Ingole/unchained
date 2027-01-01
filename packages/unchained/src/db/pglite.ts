import { PGlite, types } from "@electric-sql/pglite";
import { postgresDialect } from "./postgres/dialect.ts";
import { type Query, transaction } from "./postgres/transaction.ts";
import type { Db, Tx } from "./types.ts";

/** Without a time zone a timestamp counts as UTC. PGlite would take it for local time. */
const parsers = { [types.TIMESTAMP]: (v: string) => new Date(`${v.replace(" ", "T")}Z`) };

/** Embedded Postgres for development and tests. Pass a directory to persist data. */
export function pglite(source?: string | PGlite): Db {
  const pg = source instanceof PGlite ? source : new PGlite(source);
  const run = <T>(readOnly: boolean, fn: (tx: Tx) => Promise<T>) =>
    transaction(
      (work: (query: Query) => Promise<T>) =>
        pg.transaction((conn) =>
          work(async (text, params) => (await conn.query(text, params, { parsers })).rows),
        ) as Promise<T>,
      readOnly,
      fn,
    );
  return {
    dialect: postgresDialect,
    read: (fn) => run(true, fn),
    write: (fn) => run(false, fn),
    close: () => pg.close(),
  };
}
