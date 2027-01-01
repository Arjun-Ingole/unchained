import { words } from "../lib/format.ts";

type Entries = Record<string, unknown>;
const isObject = (v: unknown): v is Entries =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Beyond this many rows the rest is counted instead of shown. */
const MAX_ROWS = 50;

function Rows({ rows }: { rows: Entries[] }) {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return (
    <div className="max-h-64 overflow-auto rounded-md border border-line">
      <table className="w-full text-left">
        <thead className="sticky top-0 bg-canvas text-small text-ink-3">
          <tr>
            {columns.map((c) => (
              <th key={c} scope="col" className="whitespace-nowrap px-2.5 py-1 font-normal">
                {words(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, MAX_ROWS).map((row, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows of plain data never move
            <tr key={i} className="border-t border-line/60">
              {columns.map((c) => (
                <td key={c} className="break-words px-2.5 py-1 align-top tabular-nums">
                  <Data value={row[c]} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > MAX_ROWS && (
        <p className="border-t border-line/60 px-2.5 py-1 text-ink-3">
          And {rows.length - MAX_ROWS} more
        </p>
      )}
    </div>
  );
}

/**
 * Shows data of any shape, such as what an endpoint was called with: a list of names and values,
 * and a small table for lists of things. For a value from a record, use Value.
 */
export function Data({ value }: { value: unknown }) {
  if (value == null || value === "") return <span className="text-ink-3">–</span>;
  if (typeof value === "boolean") return <>{value ? "Yes" : "No"}</>;
  if (Array.isArray(value)) {
    if (!value.length) return <span className="text-ink-3">None</span>;
    if (value.every(isObject)) return <Rows rows={value} />;
    return <>{value.map((v) => (typeof v === "object" ? JSON.stringify(v) : v)).join(", ")}</>;
  }
  if (!isObject(value)) return <span className="break-words">{String(value)}</span>;
  const entries = Object.entries(value);
  if (!entries.length) return <span className="text-ink-3">–</span>;
  return (
    <dl className="space-y-1.5">
      {entries.map(([name, v]) => {
        const block = Array.isArray(v) && v.some(isObject);
        return (
          <div key={name} className={block ? "space-y-1" : "flex gap-3"}>
            <dt className="w-28 shrink-0 text-ink-3">{words(name)}</dt>
            <dd className="min-w-0 flex-1">
              <Data value={v} />
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
