import type { Tx } from "../types.ts";
import { postgresDialect } from "./dialect.ts";
import { databaseError } from "./errors.ts";

export type Query = (text: string, params: unknown[]) => Promise<unknown[]>;

/**
 * One statement, because every extra one costs a round trip on every read and write. In UTC,
 * now() also fills a timestamp without a time zone with what we read it as.
 */
const PREPARE = `SELECT set_config('transaction_read_only', $1, true),
  set_config('TimeZone', 'UTC', true),
  set_config('statement_timeout', '10s', true), set_config('lock_timeout', '3s', true)`;

/** Runs `fn` in a transaction that `begin` starts, whichever client that belongs to. */
export async function transaction<T>(
  begin: (work: (query: Query) => Promise<T>) => Promise<T>,
  readOnly: boolean,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  try {
    return await begin(async (query) => {
      const tx: Tx = {
        dialect: postgresDialect,
        query: async <R>(text: string, params: unknown[] = []) => {
          try {
            return (await query(text, params)) as R[];
          } catch (e) {
            throw databaseError(e);
          }
        },
      };
      await tx.query(PREPARE, [readOnly ? "on" : "off"]);
      return fn(tx);
    });
  } catch (e) {
    // Deferred constraints are only checked at the end of the transaction.
    throw databaseError(e);
  }
}
