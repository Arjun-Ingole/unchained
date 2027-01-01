import type { Db, Tx } from "../db/types.ts";
import { Cipher, signer } from "./crypto.ts";

/** `id` is the request that the file belongs to. */
export const importsSchema = [
  `CREATE TABLE IF NOT EXISTS unchained.imports (
     id text PRIMARY KEY, body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`,
];

/** How long a file waits for someone to decide. */
const DAYS = 30;
const EXPIRED = `Nobody decided within ${DAYS} days, so the file was deleted. Import it again if it is still needed.`;

/**
 * The contents of files that wait for approval. Kept apart from the requests, because reading a
 * list of requests should not mean reading every file. Encrypted, as the input of a request is,
 * and deleted as soon as nobody has to decide about them any more.
 */
export class Imports {
  private cipher: Cipher;
  private sign: (text: string) => string;

  constructor(
    private db: Db,
    secret: string,
  ) {
    this.cipher = new Cipher(secret, "imports");
    this.sign = signer(secret, "imports");
  }

  /** The same for the same contents, so asking twice is recognised as a copy. */
  digestOf = (text: string): string => this.sign(text);

  async save(tx: Tx, request: string, text: string): Promise<void> {
    await tx.query("INSERT INTO unchained.imports (id, body) VALUES ($1, $2)", [
      request,
      this.cipher.seal(text, request),
    ]);
  }

  /** Null if it was altered or is gone. */
  async read(request: string): Promise<string | null> {
    const [found] = await this.db.read((tx) =>
      tx.query<{ body: string }>("SELECT body FROM unchained.imports WHERE id = $1", [request]),
    );
    return found ? this.cipher.open(found.body, request) : null;
  }

  /** Ends requests that waited too long, and deletes every file without one that still waits. */
  async tidy(): Promise<void> {
    await this.db.write(async (tx) => {
      await tx.query(
        `UPDATE unchained.proposals SET status = 'withdrawn', note = $1 WHERE id IN
           (SELECT p.id FROM unchained.proposals p JOIN unchained.imports i ON i.id = p.id
            WHERE p.status = 'pending' AND p.created_at < now() - interval '${DAYS} days'
            FOR UPDATE OF p SKIP LOCKED)`,
        [EXPIRED],
      );
      await tx.query(
        `DELETE FROM unchained.imports i WHERE NOT EXISTS (SELECT 1 FROM unchained.proposals p
           WHERE p.id = i.id AND p.status IN ('pending', 'executing'))`,
      );
    });
  }
}

/** Deletes the file of a request in the transaction that ends it. Most requests have none. */
export async function deleteFile(tx: Tx, request: string): Promise<void> {
  await tx.query("DELETE FROM unchained.imports WHERE id = $1", [request]);
}
