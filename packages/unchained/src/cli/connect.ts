import { lookup } from "node:dns/promises";
import { readSchema, type TableInfo } from "../db/inspect.ts";
import { postgres } from "../db/postgres.ts";
import { type Rights, readRights } from "../db/rights.ts";
import type { Db } from "../db/types.ts";
import { type Address, redact } from "./address.ts";
import { Problem } from "./terminal.ts";

const WAIT = 10_000;

/** Opens the database and makes sure it answers, or says what is wrong in plain words. */
async function connect(address: Address): Promise<Db> {
  const db = postgres(address.url, { max: 1 });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(), { code: "TIMEOUT" })), WAIT);
  });
  try {
    await Promise.race([db.read((tx) => tx.query("SELECT 1")), late]);
    return db;
  } catch (e) {
    // Closing can wait for a connection that never comes.
    void db.close().catch(() => {});
    throw await explain(e, address);
  } finally {
    clearTimeout(timer);
  }
}

async function explain(e: unknown, address: Address): Promise<Problem> {
  const err = e as { code?: string; errno?: string | number; message?: string };
  const code = String(err.errno ?? err.code ?? "");
  const url = new URL(address.url);
  const host = url.hostname;
  if (code === "28P01" || code === "28000") {
    return new Problem("The database refused this user name or password.", [
      "Check both. Special characters must be written as codes, for example @ as %40.",
    ]);
  }
  if (code === "3D000") return new Problem("There is no database with this name on the server.");
  if (code === "53300")
    return new Problem("The database has no free connections. Try again later.");
  if (code === "42501") return new Problem("This database user isn't allowed to read anything.");
  if (/TLS/.test(String(err.code))) {
    return new Problem("The database couldn't set up an encrypted connection.", [
      "On your own computer, adding ?sslmode=disable to the address may help.",
    ]);
  }
  if (/REFUSED|TIMEOUT|CONNECTION|ENOTFOUND/.test(`${err.code} ${code}`)) {
    const known = await lookup(host.replace(/^\[|\]$/g, "")).then(
      () => true,
      () => false,
    );
    if (!known) return new Problem(`There is no server called ${host}.`, ["Check its spelling."]);
    return new Problem(`Nothing answers at ${host}, port ${url.port || 5432}.`, [
      address.local
        ? "Is the database running?"
        : "Is it running? It may only accept connections from some networks, such as a VPN.",
    ]);
  }
  return new Problem(`The database said: ${redact(err.message ?? "unknown error", address)}`);
}

/** The tables this database user can read, and what else it may do. Closes the connection. */
export async function inspect(
  address: Address,
): Promise<{ tables: TableInfo[]; level: Rights["level"] }> {
  const db = await connect(address);
  try {
    const [tables, rights] = await Promise.all([readSchema(db), readRights(db)]);
    return { tables: tables.filter(rights.canRead), level: rights.level };
  } catch (e) {
    throw await explain(e, address);
  } finally {
    void db.close().catch(() => {});
  }
}
