import { mysql } from "./mysql.ts";
import { postgres } from "./postgres.ts";
import { sqlite } from "./sqlite.ts";
import type { Db } from "./types.ts";

/**
 * Connects to the kind of database an address names, such as postgres://, mysql:// or sqlite:.
 * `max` is the number of connections to a server. A file has its own.
 */
export function database(url: string, options: { max?: number } = {}): Db {
  const scheme = /^([a-z]+):/i.exec(url)?.[1]?.toLowerCase();
  switch (scheme) {
    case "postgres":
    case "postgresql":
      return postgres(url, options);
    case "mysql":
    case "mariadb":
      return mysql(url, options);
    case "sqlite":
      return sqlite(sqlitePath(url));
    default:
      // The address isn't repeated, because it can hold a password.
      throw new Error(
        "A database address starts with postgres://, mysql://, mariadb:// or sqlite:",
      );
  }
}

/** The file in a sqlite: address. As in any address, special characters can be codes. */
export function sqlitePath(url: string): string {
  const path = url.replace(/^sqlite:(\/\/)?/i, "");
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
