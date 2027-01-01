import { randomUUID } from "node:crypto";
import type { Db } from "../db/types.ts";

export const viewsSchema = [
  `CREATE TABLE IF NOT EXISTS unchained.views (
     id text PRIMARY KEY, made bigint GENERATED ALWAYS AS IDENTITY, resource text NOT NULL,
     owner_id text NOT NULL REFERENCES unchained.users(id),
     name text NOT NULL, shared boolean NOT NULL, query text NOT NULL, columns text,
     created_at timestamptz NOT NULL DEFAULT now())`,
  "CREATE INDEX IF NOT EXISTS views_owner ON unchained.views (owner_id)",
  // How one person likes their views: in which order, and which one a list opens with.
  `CREATE TABLE IF NOT EXISTS unchained.view_choices (
     user_id text NOT NULL REFERENCES unchained.users(id), resource text NOT NULL,
     arrangement text NOT NULL DEFAULT '[]', first text, PRIMARY KEY (user_id, resource))`,
];

/** What a list shows, under a name. It holds no records, only how to ask for them. */
export interface ViewContent {
  name: string;
  /** Visible to everyone who can read the resource. */
  shared: boolean;
  /** Search, filters and sorting, as they look in an address. */
  query: string;
  /** Null for the usual columns. */
  columns: string[] | null;
}
export interface StoredView extends ViewContent {
  id: string;
  resource: string;
  owner: { id: string; name: string };
}
export interface ViewChoice {
  order: string[];
  first: string | null;
}

interface StoredRow {
  id: string;
  resource: string;
  name: string;
  shared: boolean;
  query: string;
  columns: string | null;
  owner_id: string;
  owner_name: string;
}

/** Named lists, each person's own and those they share. */
export class Views {
  constructor(private db: Db) {}

  private async where(clause: string, value: string): Promise<StoredView[]> {
    const rows = await this.db.read((tx) =>
      tx.query<StoredRow>(
        `SELECT v.id, v.resource, v.name, v.shared, v.query, v.columns, v.owner_id,
           u.name AS owner_name
         FROM unchained.views v JOIN unchained.users u ON u.id = v.owner_id
         WHERE ${clause} ORDER BY v.made`,
        [value],
      ),
    );
    return rows.map(({ owner_id, owner_name, columns, ...v }) => ({
      ...v,
      columns: columns === null ? null : (JSON.parse(columns) as string[]),
      owner: { id: owner_id, name: owner_name },
    }));
  }

  /** Someone's own views and everything that is shared. Check what they may read before showing. */
  visible = (userId: string) => this.where("v.owner_id = $1 OR v.shared", userId);

  async find(id: string): Promise<StoredView | null> {
    return (await this.where("v.id = $1", id))[0] ?? null;
  }

  async create(resource: string, ownerId: string, v: ViewContent): Promise<string> {
    const id = randomUUID();
    await this.db.write((tx) =>
      tx.query(
        `INSERT INTO unchained.views (id, resource, owner_id, name, shared, query, columns)
         VALUES ($1, $2, $3, $4, $5::text::boolean, $6, $7)`,
        [id, resource, ownerId, v.name, String(v.shared), v.query, listText(v.columns)],
      ),
    );
    return id;
  }

  async update(id: string, v: ViewContent): Promise<void> {
    await this.db.write((tx) =>
      tx.query(
        `UPDATE unchained.views SET name = $2, shared = $3::text::boolean, query = $4, columns = $5
         WHERE id = $1`,
        [id, v.name, String(v.shared), v.query, listText(v.columns)],
      ),
    );
  }

  async remove(id: string): Promise<void> {
    await this.db.write((tx) => tx.query("DELETE FROM unchained.views WHERE id = $1", [id]));
  }

  /** By resource. */
  async choices(userId: string): Promise<Map<string, ViewChoice>> {
    const rows = await this.db.read((tx) =>
      tx.query<{ resource: string; arrangement: string; first: string | null }>(
        "SELECT resource, arrangement, first FROM unchained.view_choices WHERE user_id = $1",
        [userId],
      ),
    );
    return new Map(
      rows.map((r) => [
        r.resource,
        { order: JSON.parse(r.arrangement) as string[], first: r.first },
      ]),
    );
  }

  async choose(userId: string, resource: string, choice: ViewChoice): Promise<void> {
    await this.db.write((tx) =>
      tx.query(
        `INSERT INTO unchained.view_choices (user_id, resource, arrangement, first)
         VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, resource)
         DO UPDATE SET arrangement = excluded.arrangement, first = excluded.first`,
        [userId, resource, JSON.stringify(choice.order), choice.first],
      ),
    );
  }
}

const listText = (columns: string[] | null) => (columns === null ? null : JSON.stringify(columns));
