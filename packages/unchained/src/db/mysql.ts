import { SQL } from "bun";
import { mysqlDialect } from "./mysql/dialect.ts";
import { databaseError } from "./mysql/errors.ts";
import { limited } from "./mysql/limit.ts";
import { failOnce } from "./once.ts";
import type { Db, Tx } from "./types.ts";

/**
 * Set for every transaction, because the server's own settings could weaken what we rely on:
 * - Strict mode refuses values that don't fit. Without it MySQL cuts them off.
 * - A row lock must be followed by what was last saved, not by an older snapshot.
 * - Read only applies to the whole session, so ending the transaction early doesn't lift it.
 *
 * ROLLBACK comes first: if an earlier one didn't arrive, starting a transaction would save
 * what that one left behind.
 */
const begin = (readOnly: boolean) => `ROLLBACK;
  SET SESSION time_zone = '+00:00', innodb_lock_wait_timeout = 3, lock_wait_timeout = 3,
    sql_mode = 'STRICT_ALL_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION,ONLY_FULL_GROUP_BY'
    /*!80000 , max_execution_time = 10000 *//*M! , max_statement_time = 10 */;
  SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED, READ ${readOnly ? "ONLY" : "WRITE"};
  START TRANSACTION;
  SELECT CAST(CONNECTION_ID() AS CHAR) AS id`;

/** Connects to MySQL 8 or MariaDB with Bun's built-in client. */
export function mysql(url: string, options: { max?: number } = {}): Db {
  const address = new URL(url);
  if (address.pathname.length < 2) throw new Error("Add the name of a database to the address.");
  // Bun reads the same address differently when it starts with mariadb:
  const target = url.replace(/^mariadb:/i, "mysql:");
  const sql = new SQL(target, { max: options.max ?? 10 });

  const run = async <T>(readOnly: boolean, fn: (tx: Tx) => Promise<T>): Promise<T> => {
    try {
      const conn = await sql.reserve();
      try {
        const started: { id: string }[][] = await conn.unsafe(begin(readOnly));
        const id = started.at(-1)?.[0]?.id ?? "";
        const query = async <R>(text: string, params: unknown[] = []) => {
          try {
            const statement = async () => conn.unsafe(text, params.map(bound));
            return Array.from(
              await (readOnly ? statement() : limited(target, id, statement)),
            ) as R[];
          } catch (e) {
            throw databaseError(e, text);
          }
        };
        const { tx, check } = failOnce({ dialect: mysqlDialect, query });
        const result = await fn(tx);
        check();
        await conn.unsafe("COMMIT");
        return result;
      } catch (e) {
        await conn.unsafe("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        conn.release();
      }
    } catch (e) {
      throw databaseError(e);
    }
  };
  return {
    dialect: mysqlDialect,
    read: (fn) => run(true, fn),
    write: (fn) => run(false, fn),
    close: () => sql.close(),
  };
}

/** Large whole numbers would otherwise be sent as floating point, which loses digits. */
function bound(value: unknown): unknown {
  if (typeof value === "number" && Number.isInteger(value) && Math.abs(value) >= 2 ** 31) {
    return BigInt(value);
  }
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date || value instanceof Uint8Array) return value;
  throw new TypeError("Lists and objects can't be bound to MySQL. Use JSON.stringify().");
}
