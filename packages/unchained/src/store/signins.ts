import type { Db } from "../db/types.ts";
import { hashToken } from "./sessions.ts";

export const signInsSchema = [
  `CREATE TABLE IF NOT EXISTS unchained.sign_ins (
     id_hash text PRIMARY KEY, return_to text NOT NULL, expires_at timestamptz NOT NULL)`,
];

/** Sign-ins sent to the provider that haven't come back yet. Each can be finished only once. */
export class SignIns {
  constructor(private db: Db) {}

  async start(id: string, returnTo: string, minutes: number): Promise<void> {
    await this.db.write(async (tx) => {
      await tx.query("DELETE FROM unchained.sign_ins WHERE expires_at < now()");
      await tx.query(
        `INSERT INTO unchained.sign_ins (id_hash, return_to, expires_at)
         VALUES ($1, $2, now() + $3::text::int * interval '1 minute')`,
        [hashToken(id), returnTo, String(minutes)],
      );
    });
  }

  /** Returns where to go afterwards, or null if it expired, was finished or never started. */
  async finish(id: string): Promise<string | null> {
    const [row] = await this.db.write((tx) =>
      tx.query<{ return_to: string }>(
        `DELETE FROM unchained.sign_ins WHERE id_hash = $1 AND expires_at > now()
         RETURNING return_to`,
        [hashToken(id)],
      ),
    );
    return row?.return_to ?? null;
  }
}
