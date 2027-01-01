import { Problem } from "./terminal.ts";

const EXAMPLE = "postgres://user:password@host:5432/database";
const LOCAL = /^(localhost|127(\.\d+){3}|\[?::1\]?|0\.0\.0\.0|.*\.local|host\.docker\.internal)$/;
/** Names people give to the database their customers use. */
const LIVE = /(^|[^a-z])(prod|production|live|master|primary|main-db|prd)([^a-z]|$)/i;

export interface Address {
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
  const url = URL.canParse(trimmed) ? new URL(trimmed) : null;
  if (!url?.hostname || !/^postgres(ql)?:$/.test(url.protocol)) {
    throw new Problem("That doesn't look like the address of a Postgres database.", [
      `It should look like ${EXAMPLE}`,
      "Write special characters in the password as codes, for example @ as %40 and # as %23.",
    ]);
  }
  if (url.hash) {
    throw new Problem("The address has a # in it.", ["Write it as %23."]);
  }
  // A .env file gives these a meaning, so a password with one would be read back wrongly.
  const safe = url.href.replace(
    /[$'"`\\\s]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  );
  const database = decode(url.pathname.slice(1)) || decode(url.username) || "the default database";
  const local = LOCAL.test(url.hostname);
  return {
    url: safe,
    shown: `${database} on ${url.hostname}`,
    password: url.password,
    local,
    live: local ? null : liveReason(url.hostname, database),
  };
}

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
