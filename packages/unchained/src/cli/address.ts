import { basename, resolve } from "node:path";
import { sqlitePath } from "../db/database.ts";
import { Problem } from "./terminal.ts";

type Kind = "postgres" | "mysql" | "sqlite";
const KINDS: Record<string, Kind> = {
  ...{ "postgres:": "postgres", "postgresql:": "postgres" },
  ...{ "mysql:": "mysql", "mariadb:": "mysql", "sqlite:": "sqlite" },
};
const LOCAL = /^(localhost|127(\.\d+){3}|\[?::1\]?|0\.0\.0\.0|.*\.local|host\.docker\.internal)$/;
/** Names people give to the database their customers use. */
const LIVE = /(^|[^a-z])(prod|production|live|master|primary|main-db|prd)([^a-z]|$)/i;

export interface Address {
  kind: Kind;
  /** The whole address, with the password. Never print it. */
  url: string;
  /** Safe to print: no user name or password. */
  shown: string;
  password: string;
  local: boolean;
  /** Why this may be the database customers depend on, if it may. */
  live: string | null;
}

/** Reads a database address. Errors never repeat it, because it holds a password. */
export function parseAddress(raw: string): Address {
  const trimmed = raw.trim().replace(/^(["'])(.*)\1$/, "$2");
  if (/^sqlite:./i.test(trimmed)) return fileAddress(trimmed);
  const url = URL.canParse(trimmed) ? new URL(trimmed) : null;
  const kind = KINDS[url?.protocol ?? ""];
  if (!url?.hostname || !kind) {
    throw new Problem("That doesn't look like the address of a database.", [
      "It should look like postgres://user:password@host:5432/database",
      "MySQL and MariaDB start with mysql:// and a SQLite file is sqlite:path/to/file.db",
      "Write special characters in the password as codes, for example @ as %40 and # as %23.",
    ]);
  }
  if (url.hash) {
    throw new Problem("The address has a # in it.", ["Write it as %23."]);
  }
  if (kind === "mysql" && url.pathname.length < 2) {
    throw new Problem("The address doesn't say which database.", [
      "Add its name at the end: mysql://user:password@host:3306/database",
    ]);
  }
  const database = decode(url.pathname.slice(1)) || decode(url.username) || "the default database";
  const local = LOCAL.test(url.hostname);
  return {
    kind,
    url: forEnv(url.href),
    shown: `${database} on ${url.hostname}`,
    password: url.password,
    local,
    live: local ? null : liveReason(url.hostname, database),
  };
}

/** A file, found from where the command runs. The project is in another folder. */
function fileAddress(typed: string): Address {
  const path = resolve(sqlitePath(typed));
  return {
    ...{ kind: "sqlite", url: `sqlite:${forEnv(path.replaceAll("%", "%25"))}` },
    ...{ shown: basename(path), password: "", local: true, live: null },
  };
}

/** A .env file gives these a meaning, so a password or path with one would be read back wrongly. */
const forEnv = (url: string) =>
  url.replace(/[$'"`\\\s#]/g, (c) => (c === "'" ? "%27" : encodeURIComponent(c)));

function liveReason(host: string, database: string): string {
  const named = LIVE.test(host) || LIVE.test(database);
  return named
    ? "By its name, this looks like a production database."
    : "This database isn't on your computer, so others may depend on it.";
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Takes the address and its password out of text that came from somewhere else. */
export function redact(text: string, address: Address | null): string {
  if (!address) return text;
  const secrets = [address.url, address.password, decode(address.password)];
  return secrets.filter(Boolean).reduce((t, s) => t.replaceAll(s, "•••"), text);
}
