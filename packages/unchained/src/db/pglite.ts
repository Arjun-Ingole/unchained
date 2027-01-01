import { PGlite } from "@electric-sql/pglite";
import { type Db, prepareTx, type Tx } from "./types.ts";

/** Embedded Postgres for development and tests. Pass a directory to persist data. */
export function pglite(source?: string | PGlite): Db {
  const pg = source instanceof PGlite ? source : new PGlite(source);
  const run = <T>(readOnly: boolean, fn: (tx: Tx) => Promise<T>) =>
    pg.transaction(async (conn) => {
      const tx: Tx = {
        query: async <R>(text: string, params: unknown[] = []) =>
          (await conn.query<R>(text, params)).rows,
      };
      await prepareTx(tx, readOnly);
      return fn(tx);
    }) as Promise<T>;
  return { read: (fn) => run(true, fn), write: (fn) => run(false, fn), close: () => pg.close() };
}
