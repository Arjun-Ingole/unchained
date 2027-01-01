import type { Dialect } from "./dialect.ts";

export type Row = Record<string, unknown>;
export interface Tx {
  readonly dialect: Dialect;
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
}
export interface Db {
  readonly dialect: Dialect;
  /** Runs in a READ ONLY transaction: the database itself rejects any write. */
  read<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  write<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export type Sql = <T = Row>(strings: TemplateStringsArray, ...values: unknown[]) => Promise<T[]>;
/** A tagged template that turns every interpolation into a bound parameter. */
export const sqlTag =
  (tx: Tx): Sql =>
  (strings, ...values) =>
    tx.query(
      strings.reduce((text, part, i) => text + (i ? tx.dialect.placeholder(i) : "") + part, ""),
      values,
    );
