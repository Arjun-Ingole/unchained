import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { failOnce } from "./once.ts";
import { sqliteDialect } from "./sqlite/dialect.ts";
import { databaseError, isBusy } from "./sqlite/errors.ts";
import { Turns } from "./sqlite/turns.ts";
import type { Db, Tx } from "./types.ts";

const READERS = 4;
/** How long to wait for another program that is using the file. */
const PATIENCE = 5_000;

/**
 * Opens a SQLite file, or a new database in memory for ":memory:". Reading uses connections that
 * can't write at all. Changes happen one at a time, which is how SQLite works.
 */
export function sqlite(path: string, options: { create?: boolean } = {}): Db {
  const inMemory = path === ":memory:";
  if (!inMemory && !options.create && !existsSync(path)) {
    throw new Error(`There is no database at ${path}. Pass { create: true } to start a new one.`);
  }
  const open = (access: { readonly: true } | { readwrite: true; create: true }) => {
    const conn = new Database(path, { safeIntegers: true, strict: true, ...access });
    // SQLite would wait for a lock by stopping the whole process. See patiently().
    conn.run("PRAGMA busy_timeout = 0");
    conn.run("PRAGMA foreign_keys = ON");
    return conn;
  };
  const main = open({ readwrite: true, create: true });
  const writer = new Turns([main]);
  const readers = inMemory
    ? writer
    : new Turns(Array.from({ length: READERS }, () => open({ readonly: true })));
  return {
    dialect: sqliteDialect,
    read: (fn) => readers.use((conn) => transaction(conn, true, fn)),
    write: (fn) => writer.use((conn) => transaction(conn, false, fn)),
    async close() {
      if (!inMemory) await readers.end((conn) => conn.close());
      await writer.end((conn) => conn.close());
    },
  };
}

async function transaction<T>(
  conn: Database,
  readOnly: boolean,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  const query = async <R>(text: string, params: unknown[] = []) => {
    // Every time: a database in memory has one connection, so the statement before this one could
    // have lifted it. One statement can't do both that and write.
    if (readOnly) conn.run("PRAGMA query_only = ON");
    const rows = await patiently(() => execute(conn, text, params), text);
    // A statement such as COMMIT, or a trigger, would make what follows permanent at once.
    if (!conn.inTransaction) throw new Error("This statement ended the transaction.");
    return rows as R[];
  };
  const own = { dialect: sqliteDialect, query };
  // Reading leaves nothing half done, so a statement that failed doesn't spoil the rest.
  const { tx, check } = readOnly ? { tx: own, check: () => {} } : failOnce(own);
  if (!readOnly) conn.run("PRAGMA query_only = OFF");
  try {
    // Taking the write lock at the start means nothing read here can change before it is used.
    await patiently(() => conn.run(readOnly ? "BEGIN" : "BEGIN IMMEDIATE"));
    const result = await fn(tx);
    check();
    await patiently(() => conn.run("COMMIT"));
    return result;
  } finally {
    if (conn.inTransaction) conn.run("ROLLBACK");
  }
}

/** Waits without blocking everything else. SQLite's own way of waiting would. */
async function patiently<T>(work: () => T, statement?: string): Promise<T> {
  const until = performance.now() + PATIENCE;
  for (let pause = 1; ; pause = Math.min(50, pause * 2)) {
    try {
      return work();
    } catch (e) {
      if (!isBusy(e) || performance.now() > until) throw databaseError(e, statement);
      await Bun.sleep(pause);
    }
  }
}

function execute(conn: Database, text: string, params: unknown[]): unknown[] {
  const statement = conn.prepare(text.trim().replace(/;$/, ""));
  try {
    // SQLite runs the first statement and ignores the rest. This text only has the first.
    if (statement.toString().trimEnd().endsWith(";")) {
      throw new Error("SQLite runs one statement at a time.");
    }
    if (statement.paramsCount !== params.length) {
      throw new Error(`The statement takes ${statement.paramsCount} values, not ${params.length}.`);
    }
    const rows = statement.all(...(params.map(bound) as string[])) as Record<string, unknown>[];
    for (const row of rows) {
      for (const key in row) row[key] = plain(row[key]);
    }
    return rows;
  } finally {
    statement.finalize();
  }
}

/** Whole numbers stay exact by being sent as such, and dates are written as SQLite does. */
function bound(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (value === null || typeof value !== "object" || value instanceof Uint8Array) return value;
  if (value instanceof Date) return value.toISOString().replace("T", " ").replace("Z", "");
  throw new TypeError("Lists and objects can't be bound to SQLite. Use JSON.stringify().");
}

/** Whole numbers as the other databases give them: a number, or text if it would lose digits. */
const plain = (value: unknown) =>
  typeof value === "bigint"
    ? Number.isSafeInteger(Number(value))
      ? Number(value)
      : String(value)
    : value;
