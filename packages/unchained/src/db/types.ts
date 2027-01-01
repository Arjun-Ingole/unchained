export type Row = Record<string, unknown>;
export interface Tx {
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
}
export interface Db {
  /** Runs in a READ ONLY transaction: Postgres itself rejects any write. */
  read<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  write<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** One statement, because every extra one costs a round trip on every read and write. */
const PREPARE = `SELECT set_config('transaction_read_only', $1, true),
  set_config('statement_timeout', '10s', true), set_config('lock_timeout', '3s', true)`;

export async function prepareTx(tx: Tx, readOnly: boolean): Promise<void> {
  await tx.query(PREPARE, [readOnly ? "on" : "off"]);
}

/** Quotes an identifier. Values never go through here; they are always bound parameters. */
export const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;

export type Sql = <T = Row>(strings: TemplateStringsArray, ...values: unknown[]) => Promise<T[]>;
/** A tagged template that turns every interpolation into a bound parameter. */
export const sqlTag =
  (tx: Tx): Sql =>
  (strings, ...values) =>
    tx.query(
      strings.reduce((text, part, i) => text + (i ? `$${i}` : "") + part, ""),
      values,
    );
