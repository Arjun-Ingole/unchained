import type { Rights } from "../rights.ts";
import type { Tx } from "../types.ts";

const NAMES = /`(?:[^`]|``)*`/g;
const CHANGES = /\b(ALL PRIVILEGES|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|TRIGGER|FILE)\b/;
/** Whoever may add users can give itself the rest. */
const EVERYTHING = /\b(ALL PRIVILEGES|SUPER|CREATE USER)\b/;

/** See Dialect.rights. */
export async function mysqlRights(tx: Tx): Promise<Rights> {
  const columns = await tx.query<{ name: string; rights: string }>(
    `SELECT TABLE_NAME AS name, PRIVILEGES AS rights FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()`,
  );
  const [here] = await tx.query<{ name: string }>("SELECT DATABASE() AS name");
  // Unlike the tables in information_schema, this includes what comes from a role.
  const grants = (await tx.query("SHOW GRANTS")).flatMap((row) => {
    const grant = String(Object.values(row)[0]);
    // Names can hold anything, also words that look like rights.
    const names = [...grant.matchAll(NAMES)].map(([n]) => n.slice(1, -1).replaceAll("``", "`"));
    const [, rights = "", on = ""] =
      /^GRANT (.+?) ON (?:TABLE )?(\S+) TO /.exec(grant.replace(NAMES, "`")) ?? [];
    // In a grant on a whole database, _ and % are written as \_ and \%.
    const database = names[rights.split("`").length - 1]?.replace(/\\([_%])/g, "$1");
    return on === "*.*" || (on.startsWith("`") && database === here?.name)
      ? [{ rights, global: on === "*.*" }]
      : [];
  });
  const unreadable = new Set(
    columns.filter((c) => !/\bselect\b/.test(c.rights)).map((c) => c.name),
  );
  return {
    level: grants.some((g) => g.global && EVERYTHING.test(g.rights))
      ? "everything"
      : grants.some((g) => CHANGES.test(g.rights))
        ? "write"
        : "read",
    canRead: (t) => !unreadable.has(t.name),
  };
}
