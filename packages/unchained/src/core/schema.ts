import type { ColumnInfo } from "../db/inspect.ts";
import type { Db, Row } from "../db/types.ts";
import type { ResourceDef } from "./define.ts";
import { describeColumn, type Format } from "./display.ts";
import type { Tone } from "./status.ts";
import { labelsFor } from "./words.ts";

export interface Column extends ColumnInfo {
  label: string;
  help?: string;
  format?: Format;
  /** What to call each of the options, where that differs from the stored value. */
  optionLabels?: Record<string, string>;
  /** For choices that are a status: how good each one is. */
  tones?: Record<string, Tone>;
  /** NOT NULL and nothing in the database fills it in. */
  required: boolean;

  sensitive: boolean;
  /** Makes the value in code. The database doesn't know this column. */
  compute?: (record: Row) => unknown;
}

type Def = Partial<Pick<ResourceDef, "sensitive" | "choices" | "display">>;

export interface Table {
  /** As the database writes them, however the definition named the table. */
  schema: string;
  name: string;
  columns: Map<string, Column>;
  primaryKey: string[];
  isView: boolean;
}

/** Reads a table's columns from the database. Null if the table doesn't exist. */
export async function loadTable(conn: Db, path: string[], def: Def = {}): Promise<Table | null> {
  const [table] = await conn.read((tx) => tx.dialect.tables(tx, path));
  if (!table) return null;
  const labels = labelsFor(table.columns);
  const columns = new Map(
    table.columns.map((c) => {
      const column: Column = {
        ...c,
        label: labels.get(c.name) ?? c.name,
        required: !c.nullable && !c.hasDefault && !c.generated,
        sensitive: Object.hasOwn(def.sensitive ?? {}, c.name),
      };
      return [c.name, describeColumn(column, def)];
    }),
  );
  const { schema, name, primaryKey } = table;
  return { schema, name, columns, primaryKey, isView: !!table.view };
}
