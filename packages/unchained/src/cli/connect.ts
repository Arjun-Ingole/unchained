import { lookup } from "node:dns/promises";
import { statSync } from "node:fs";
import { database, sqlitePath } from "../db/database.ts";
import type { Dialect } from "../db/dialect.ts";
import { readSchema, type TableInfo } from "../db/inspect.ts";
import { type Rights, readRights } from "../db/rights.ts";
import type { Db } from "../db/types.ts";
import { type Address, redact } from "./address.ts";
import { Problem } from "./terminal.ts";

const WAIT = 10_000;

/** A database as the command found it. */
export interface Source {
  tables: TableInfo[];
  /** What its user may do. */
  level: Rights["level"];
  keyType: Dialect["keyType"];
  /** Why records can't be changed, or can't be added, in the tables where that is so. */
  limits: Map<TableInfo, Limits>;
}
export interface Limits {
  change: string | null;
  create: string;
}

/** Opens the database and makes sure it answers, or says what is wrong in plain words. */
async function connect(address: Address): Promise<Db> {
  if (address.kind === "sqlite") checkFile(sqlitePath(address.url));
  let db: Db | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(), { code: "TIMEOUT" })), WAIT);
  });
  try {
    db = database(address.url, { max: 1 });
    await Promise.race([db.read((tx) => tx.query("SELECT 1")), late]);
    return db;
  } catch (e) {
    // Closing can wait for a connection that never comes.
    void db?.close().catch(() => {});
    throw await explain(e, address);
  } finally {
    clearTimeout(timer);
  }
}

function checkFile(path: string): void {
  const file = statSync(path, { throwIfNoEntry: false });
  if (!file?.isFile()) throw new Problem(`There is no file at ${path}.`, ["Check its spelling."]);
}

async function explain(e: unknown, address: Address): Promise<Problem> {
  const err = e as { code?: string; errno?: string | number; message?: string };
  // Our own errors have the server's code first, as in "1045 (28000)".
  const code = String(err.errno || err.code || "").split(" ")[0] as string;
  const is = (...codes: string[]) => codes.includes(code);
  if (is("SQLITE_NOTADB")) return new Problem("This file isn't a SQLite database.");
  if (is("28P01", "28000", "1045")) {
    return new Problem("The database refused this user name or password.", [
      "Check both. Special characters must be written as codes, for example @ as %40.",
    ]);
  }
  if (is("3D000", "1049")) {
    return new Problem("There is no database with this name on the server.");
  }
  if (is("1044")) return new Problem("This database user isn't allowed to open this database.");
  if (is("53300", "1040", "1203", "1226")) {
    return new Problem("The database has no free connections. Try again later.");
  }
  if (is("42501")) return new Problem("This database user isn't allowed to read anything.");
  if (/PUBLIC_KEY/.test(String(err.code))) {
    return new Problem("The database only takes this password over an encrypted connection.", [
      "Add ?sslmode=verify-full to the address, or ?sslmode=require if its certificate is its own.",
    ]);
  }
  if (/CERT/.test(String(err.code))) {
    return new Problem("The database's certificate isn't one this computer trusts.", [
      "On a network you trust, ?sslmode=require encrypts without checking it.",
    ]);
  }
  if (/TLS/.test(String(err.code))) {
    return new Problem("The database couldn't set up an encrypted connection.", [
      "On your own computer, adding ?sslmode=disable to the address may help.",
    ]);
  }
  if (/REFUSED|TIMEOUT|CONNECTION|ENOTFOUND/.test(`${err.code} ${code}`)) {
    return unreachable(address);
  }
  return new Problem(`The database said: ${redact(err.message ?? "unknown error", address)}`);
}

async function unreachable(address: Address): Promise<Problem> {
  const { hostname, port } = new URL(address.url);
  const known = await lookup(hostname.replace(/^\[|\]$/g, "")).then(
    () => true,
    () => false,
  );
  if (!known) return new Problem(`There is no server called ${hostname}.`, ["Check its spelling."]);
  const usual = address.kind === "mysql" ? 3306 : 5432;
  return new Problem(`Nothing answers at ${hostname}, port ${port || usual}.`, [
    address.local
      ? "Is the database running?"
      : "Is it running? It may only accept connections from some networks, such as a VPN.",
  ]);
}

/** Reads what the command needs to know about a database. */
export async function readSource(db: Db): Promise<Source> {
  const [all, rights] = await Promise.all([readSchema(db), readRights(db)]);
  const { name, keyType } = db.dialect;
  // Elsewhere a schema is the database itself, or always the same word.
  const tables = all
    .filter(rights.canRead)
    .map((t) => (name === "postgres" ? t : { ...t, schema: "" }));
  return { tables, level: rights.level, keyType, limits: await readLimits(db, tables) };
}

const readLimits = (db: Db, tables: TableInfo[]): Promise<Source["limits"]> =>
  db.read(async (tx) => {
    const limits: Source["limits"] = new Map();
    for (const t of tables) {
      const [key, ...more] = t.primaryKey;
      if (!key || more.length) continue;
      const path = t.schema ? [t.schema, t.name] : [t.name];
      const create = await tx.dialect.refuses(tx, path, key, false);
      if (!create) continue;
      limits.set(t, { create, change: await tx.dialect.refuses(tx, path, key, true) });
    }
    return limits;
  });

const NOTHING: Record<Address["kind"], [string, string]> = {
  postgres: [
    "There are no tables here that this database user can read.",
    "Is it the right database? If it is, the user may need: GRANT SELECT ON ALL TABLES IN SCHEMA …",
  ],
  mysql: [
    "There are no tables here that this database user can read.",
    "Is it the right database? If it is, the user may need: GRANT SELECT ON the_database.* TO …",
  ],
  sqlite: ["There are no tables in this file.", "Is it the right one?"],
};

/** The tables this database user can read, and what else it may do. Closes the connection. */
export async function inspect(address: Address): Promise<Source> {
  const db = await connect(address);
  try {
    const source = await readSource(db);
    const [nothing, help] = NOTHING[address.kind];
    if (!source.tables.length) throw new Problem(nothing, [help]);
    return source;
  } catch (e) {
    throw e instanceof Problem ? e : await explain(e, address);
  } finally {
    void db.close().catch(() => {});
  }
}
