import { mysql } from "./mysql/connect.ts";
import { postgres } from "./postgres/connect.ts";
import { sqlite } from "./sqlite/connect.ts";
import type { Db } from "./types.ts";

/** Connects to the kind of database an address names, such as postgres://, mysql:// or sqlite:. */
export function database(url: string): Db {
  const scheme = /^([a-z]+):/i.exec(url)?.[1]?.toLowerCase();
  switch (scheme) {
    case "postgres":
    case "postgresql":
      return postgres(url);
    case "mysql":
    case "mariadb":
      return mysql(url);
    case "sqlite":
      return sqlite(url.slice("sqlite:".length).replace(/^\/\//, ""));
    default:
      // The address isn't repeated, because it can hold a password.
      throw new Error(
        "A database address starts with postgres://, mysql://, mariadb:// or sqlite:",
      );
  }
}
