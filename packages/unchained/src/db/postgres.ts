import { SQL } from "bun";
import { postgresDialect } from "./postgres/dialect.ts";
import { type Query, transaction } from "./postgres/transaction.ts";
import type { Db, Tx } from "./types.ts";

/** Connects to Postgres with Bun's built-in client. */
export function postgres(url: string, options: { max?: number } = {}): Db {
  const sql = new SQL(url, { max: options.max ?? 10 });
  const run = <T>(readOnly: boolean, fn: (tx: Tx) => Promise<T>) =>
    transaction(
      (work: (query: Query) => Promise<T>) =>
        sql.begin((conn) =>
          work(async (text, params) => Array.from(await conn.unsafe(text, params))),
        ) as Promise<T>,
      readOnly,
      fn,
    );
  return {
    dialect: postgresDialect,
    read: (fn) => run(true, fn),
    write: (fn) => run(false, fn),
    close: () => sql.close(),
  };
}
