import { SQL } from "bun";
import { type Db, prepareTx, type Tx } from "./types.ts";

/** Connects to Postgres with Bun's built-in client. */
export function postgres(url: string, options: { max?: number } = {}): Db {
  const sql = new SQL(url, { max: options.max ?? 10 });
  const run = <T>(readOnly: boolean, fn: (tx: Tx) => Promise<T>) =>
    sql.begin(async (conn) => {
      const tx: Tx = {
        query: async <R>(text: string, params: unknown[] = []) =>
          Array.from(await conn.unsafe(text, params)) as R[],
      };
      await prepareTx(tx, readOnly);
      return fn(tx);
    }) as Promise<T>;
  return {
    read: (fn) => run(true, fn),
    write: (fn) => run(false, fn),
    close: () => sql.close(),
  };
}
