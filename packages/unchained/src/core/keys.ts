import type { Params } from "../db/dialect.ts";
import type { Row } from "../db/types.ts";
import type { Resource } from "./compile.ts";
import { notFound } from "./errors.ts";
import { at, building } from "./rows.ts";

/*
 * A record's key is one text wherever it is used: in addresses, requests and the audit log. With a
 * key of several columns, each part is encoded as in an address and a comma goes between them, so
 * "5" and "a,b" make "5,a%2Cb". Two different keys never give the same text.
 */

export function keyOf(r: Resource, row: Row): string {
  const parts = r.keys.map((k) => String(row[k.name]));
  return parts.length === 1 ? (parts[0] as string) : joinKey(parts);
}
export const joinKey = (parts: string[]): string =>
  parts.length === 1 ? (parts[0] as string) : parts.map(encodeURIComponent).join(",");

/** The value of each key column. What can't be a key looks like a record that doesn't exist. */
export function splitKey(r: Resource, id: string): string[] {
  if (r.keys.length === 1) return [id];
  const parts = id.split(",");
  if (parts.length !== r.keys.length) throw notFound();
  try {
    return parts.map(decodeURIComponent);
  } catch {
    throw notFound();
  }
}

/** The condition that finds one record. */
export const hasKey = (r: Resource, id: string, params: Params): string => {
  const parts = splitKey(r, id);
  const each = r.keys.map((k, i) =>
    building(() => r.dialect.equals(at(r, k.name), k, parts[i] as string, params)),
  );
  return each.join(" AND ");
};

/** The condition that finds any of these records. */
export function hasAnyKey(r: Resource, ids: string[], params: Params): string {
  const [key, ...more] = r.keys;
  if (key && !more.length) {
    return building(() => r.dialect.among(at(r, key.name), key, ids, params));
  }
  return `(${ids.map((id) => `(${hasKey(r, id, params)})`).join(" OR ")})`;
}
