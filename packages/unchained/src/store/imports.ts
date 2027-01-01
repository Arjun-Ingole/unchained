import type { Db, Tx } from "../db/types.ts";
import { Cipher, signer } from "./crypto.ts";

export const importsSchema = [
  `CREATE TABLE IF NOT EXISTS unchained.imports (
     id text PRIMARY KEY, body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`,
];

/**
 * The contents of files that wait for approval. Kept apart from the requests, because reading a
 * list of requests should not mean reading every file. Encrypted, as the input of a request is.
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

  /** The same contents always have the same id, so asking twice is recognised as a copy. */
  idOf = (text: string): string => this.sign(text);

  async save(tx: Tx, text: string): Promise<void> {
    const id = this.idOf(text);
    await tx.query(
      "INSERT INTO unchained.imports (id, body) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING",
      [id, this.cipher.seal(text, id)],
    );
  }

  /** Null if it was altered or is gone. */
  async read(id: string): Promise<string | null> {
    const [found] = await this.db.read((tx) =>
      tx.query<{ body: string }>("SELECT body FROM unchained.imports WHERE id = $1", [id]),
    );
    return found ? this.cipher.open(found.body, id) : null;
  }
}
