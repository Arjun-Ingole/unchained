import type { ColumnInfo, Kind, TableInfo } from "./inspect.ts";
import type { Rights } from "./rights.ts";
import type { Row, Tx } from "./types.ts";

export type Interval = "day" | "week" | "month";
export type Operator = "<" | "<=" | ">" | ">=";
export type Direction = "ASC" | "DESC";
export type Measure = "sum" | "avg" | "min" | "max";

/** A read of whole rows. The table is always called `b`. */
export interface Selecting {
  table: string;
  /** The columns to return. */
  columns: ColumnInfo[];
  /** Every column of the table, for the version. */
  all: ColumnInfo[];
  /** What follows WHERE, with its values already in `params`. */
  tail: string;
  params: Params;
}
/** A column of the table that is called `b`, or the expression that stands for it. */
export const columnSql = (d: Pick<Dialect, "ident">, c: ColumnInfo) =>
  c.expression ?? `b.${d.ident(c.name)}`;

export interface Inserting {
  path: string[];
  table: string;
  keys: ColumnInfo[];
  values: { column: ColumnInfo; text: string | null }[];
}

/**
 * Everything that differs between databases. Code outside this folder builds its SQL from these
 * parts and never writes syntax that only one database has.
 *
 * Three promises hold for every implementation, because permissions depend on them:
 * - A value is only ever a bound parameter.
 * - Two values are equal only if people would see the same text. Letter case, accents, trailing
 *   spaces and "1abc" never match something else, whatever the column's collation.
 * - A value that doesn't fit its column's type is an error, never cut, rounded to the nearest
 *   possible value or read as zero.
 *
 * `col` is an SQL expression for a column and `c` describes that column.
 */
export interface Dialect {
  name: "postgres" | "mysql" | "sqlite";
  /** Quotes an identifier. Values never go through here. */
  ident(name: string): string;
  /** Where the nth bound value goes, counting from 1. */
  placeholder(n: number): string;

  /** Describes the tables and views in this database, or only the one at this path. */
  tables(tx: Tx, only?: string[]): Promise<TableInfo[]>;
  /**
   * Why changes to this table can't be made safely, or null if they can. Checked when the app
   * starts. `unnamed` are the key columns that new records don't get a value for from us.
   */
  refuses(tx: Tx, path: string[], unnamed: string[]): Promise<string | null>;
  /** What the connection's user may do in this database. */
  rights(tx: Tx): Promise<Rights>;
  /** What two columns must have in common to hold the same key, also across databases. */
  keyType(c: ColumnInfo): string;

  /** What makes an SQL expression work like a column that holds this kind of value. */
  computed(sql: string, kind: Kind): { type: string; expression: string };
  /** Binds a value given as text, or a list given as JSON, and turns it into the column's type. */
  value(c: ColumnInfo, text: string | null, params: Params): string;
  equals(col: string, c: ColumnInfo, text: string, params: Params): string;
  /** Equal to any of these. */
  among(col: string, c: ColumnInfo, texts: string[], params: Params): string;
  compare(col: string, c: ColumnInfo, operator: Operator, text: string, params: Params): string;
  /** Contains this text, in any letter case. For a list: has an item that is exactly this. */
  contains(col: string, c: ColumnInfo, term: string, params: Params): string;
  isEmpty(col: string, c: ColumnInfo): string;
  /** The value as the text people see and links use. */
  text(col: string, c: ColumnInfo): string;
  /** A term for ORDER BY that puts missing values last, whether or not an index can help. */
  order(expression: string, direction: Direction): string;
  /** Whether plain ORDER BY puts missing values last in this direction. That can use an index. */
  nullsLast(direction: Direction): boolean;

  /** The first day of the period a date is in, in UTC, as YYYY-MM-DD. Weeks start on Monday. */
  bucket(col: string, c: ColumnInfo, interval: Interval): string;
  /** Averages have six decimals. */
  measure(measure: Measure, col: string, c: ColumnInfo): string;
  /** What `measure` gave, as people write numbers. */
  number(c: ColumnInfo, text: string): string;
  /** Any other expression as text. */
  cast(expression: string): string;

  /** Reads rows, each with a digest of the whole row as `$version`. */
  select(tx: Tx, q: Selecting): Promise<Row[]>;
  /** Keeps others from changing these rows until the transaction ends. */
  lock(tx: Tx, table: string, where: string, params: Params): Promise<void>;
  /** Adds a row and returns its key columns as text, or null if nothing was added. */
  insert(tx: Tx, row: Inserting): Promise<string[] | null>;
}

/** Collects bound values while a statement is put together, in the order they appear in it. */
export class Params {
  readonly values: unknown[] = [];
  constructor(private dialect: Pick<Dialect, "placeholder">) {}
  /** Adds a value and returns what stands for it in the SQL. */
  add(value: unknown): string {
    return this.dialect.placeholder(this.values.push(value));
  }
}

/** A condition that always holds. The word true would be a column of that name to SQLite. */
export const ALWAYS = "1 = 1";

/** Stands for any text in front of and behind a search term. Use with ESCAPE '!'. */
export const likePattern = (term: string) => `%${term.replace(/[!%_]/g, "!$&")}%`;
