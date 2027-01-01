import { SQL } from "bun";

/**
 * Servers to test on. Each needs the address of one where databases and users may be created.
 * Without it, its tests are skipped.
 */
export const SERVERS = {
  Postgres: process.env.TEST_POSTGRES_URL,
  MySQL: process.env.TEST_MYSQL_URL,
  MariaDB: process.env.TEST_MARIADB_URL,
};
export type Server = keyof typeof SERVERS;

/** Makes an empty database with a name of its own. */
export async function temporaryDatabase(server: Server) {
  const name = `unchained_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
  const url = new URL((SERVERS[server] ?? "").replace(/^mariadb:/, "mysql:"));
  const administer = async (statement: string) => {
    const admin = new SQL(url.href, { max: 1 });
    await admin.unsafe(statement);
    await admin.close();
  };
  await administer(`CREATE DATABASE ${name}`);
  const own = new URL(url);
  own.pathname = `/${name}`;
  const force = server === "Postgres" ? " WITH (FORCE)" : "";
  return { url: own.href, drop: () => administer(`DROP DATABASE ${name}${force}`) };
}
