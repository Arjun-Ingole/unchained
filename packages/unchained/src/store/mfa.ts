import { createHash, randomBytes } from "node:crypto";
import type { Human } from "../core/define.ts";
import type { Db, Tx } from "../db/types.ts";
import type { AuditLog } from "./audit.ts";
import { Cipher } from "./crypto.ts";
import { base32, matchTotp, newTotpSecret } from "./totp.ts";

export const mfaSchema = [
  // secret is set once a code has proved that the authenticator app works. Until then, and while
  // changing apps, the new one waits in pending.
  `CREATE TABLE IF NOT EXISTS unchained.mfa (
     user_id text PRIMARY KEY REFERENCES unchained.users(id), secret text, pending text,
     last_step bigint NOT NULL DEFAULT 0, failed int NOT NULL DEFAULT 0,
     locked_until timestamptz)`,
  `CREATE TABLE IF NOT EXISTS unchained.mfa_recovery (
     user_id text NOT NULL REFERENCES unchained.users(id), code_hash text NOT NULL,
     PRIMARY KEY (user_id, code_hash))`,
];

const RECOVERY_CODES = 10;
/** Wrong codes in a row before the account is locked. Every further one doubles the wait. */
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const LOCK_MINUTES_MAX = 24 * 60;

interface MfaRow {
  secret: string | null;
  pending: string | null;
  last_step: string;
  locked: boolean;
}
/** "off" means there is no authenticator app to check the code against. */
export type CodeResult = "ok" | "wrong" | "locked" | "off";

const normal = (code: string) => code.toUpperCase().replace(/[\s-]/g, "");
/** Recovery codes are random and 80 bits long, so a plain hash can't be reversed by guessing. */
const hashCode = (userId: string, code: string) =>
  createHash("sha256")
    .update(`${userId}:${normal(code)}`)
    .digest("hex");

/** Two-factor authentication with an authenticator app, and recovery codes for when it's lost. */
export class Mfa {
  private cipher: Cipher;

  constructor(
    private db: Db,
    private audit: AuditLog,
    secret: string,
  ) {
    this.cipher = new Cipher(secret, "two-factor");
  }

  async recoveryCodesLeft(userId: string): Promise<number> {
    const [row] = await this.db.read((tx) =>
      tx.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM unchained.mfa_recovery WHERE user_id = $1",
        [userId],
      ),
    );
    return row?.n ?? 0;
  }

  /** Seconds until someone may try a code again. */
  async lockedFor(userId: string): Promise<number> {
    const [row] = await this.db.read((tx) =>
      tx.query<{ seconds: number }>(
        `SELECT ceil(extract(epoch FROM locked_until - now()))::int AS seconds
         FROM unchained.mfa WHERE user_id = $1`,
        [userId],
      ),
    );
    return Math.max(1, row?.seconds ?? 1);
  }

  /** Prepares a new authenticator app. It does nothing until confirm() gets a code from it. */
  async prepare(tx: Tx, h: Human): Promise<string> {
    const secret = newTotpSecret();
    await tx.query(
      `INSERT INTO unchained.mfa (user_id, pending) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET pending = excluded.pending`,
      [h.id, this.cipher.seal(secret, h.id)],
    );
    return secret;
  }

  /** prepare() for someone without two-factor. Null if they have it: changing needs a code. */
  prepareFirst(h: Human): Promise<string | null> {
    return this.db.write(async (tx) => {
      const [row] = await this.lock(tx, h);
      return row?.secret ? null : this.prepare(tx, h);
    });
  }

  /** Starts using the prepared app in place of any earlier one, and returns new recovery codes. */
  async confirm(
    h: Human,
    code: string,
    then: (tx: Tx) => Promise<unknown>,
  ): Promise<{ result: CodeResult; codes: string[] }> {
    let codes: string[] = [];
    const result = await this.attempt(h, async (tx, row) => {
      if (!row.pending) return "off";
      const step = matchTotp(this.open(row.pending, h), code, 0);
      if (step === null) return "wrong";
      await tx.query(
        `UPDATE unchained.mfa SET secret = pending, pending = NULL, last_step = $2::text::bigint
         WHERE user_id = $1`,
        [h.id, String(step)],
      );
      codes = await this.newRecoveryCodes(tx, h);
      await this.log(tx, h, "mfa_enabled");
      await then(tx);
      return "ok";
    });
    return { result, codes };
  }

  /**
   * Checks a code from the app or a recovery code. Either works once. `then` runs in the same
   * transaction, so what the code was needed for can't happen without it.
   */
  check(h: Human, code: string, then?: (tx: Tx) => Promise<unknown>): Promise<CodeResult> {
    return this.attempt(h, async (tx, row) => {
      if (!row.secret) return "off";
      const step = matchTotp(this.open(row.secret, h), normal(code), Number(row.last_step));
      if (step !== null) {
        await tx.query("UPDATE unchained.mfa SET last_step = $2::text::bigint WHERE user_id = $1", [
          h.id,
          String(step),
        ]);
      } else {
        const used = await tx.query(
          `DELETE FROM unchained.mfa_recovery WHERE user_id = $1 AND code_hash = $2
           RETURNING user_id`,
          [h.id, hashCode(h.id, code)],
        );
        if (!used.length) return "wrong";
        await this.log(tx, h, "mfa_recovery_used");
      }
      await then?.(tx);
      return "ok";
    });
  }

  /** Replaces all recovery codes and returns the new ones. They can't be shown again. */
  async newRecoveryCodes(tx: Tx, h: Human): Promise<string[]> {
    await tx.query("DELETE FROM unchained.mfa_recovery WHERE user_id = $1", [h.id]);
    const codes = Array.from({ length: RECOVERY_CODES }, () =>
      (base32(randomBytes(10)).match(/.{4}/g) as string[]).join("-"),
    );
    for (const code of codes) {
      await tx.query("INSERT INTO unchained.mfa_recovery (user_id, code_hash) VALUES ($1, $2)", [
        h.id,
        hashCode(h.id, code),
      ]);
    }
    return codes;
  }

  async remove(tx: Tx, userId: string): Promise<void> {
    await tx.query("DELETE FROM unchained.mfa_recovery WHERE user_id = $1", [userId]);
    await tx.query("DELETE FROM unchained.mfa WHERE user_id = $1", [userId]);
  }

  log(
    tx: Tx,
    h: Human,
    kind: "mfa_enabled" | "mfa_disabled" | "mfa_failed" | "mfa_recovery_used",
    detail?: string,
  ) {
    const actor = { kind: "human" as const, id: h.id, name: h.name };
    return this.audit.append(tx, { kind, actor, ...(detail ? { detail } : {}) });
  }

  private lock(tx: Tx, h: Human): Promise<MfaRow[]> {
    return tx.query<MfaRow>(
      `SELECT secret, pending, last_step::text, COALESCE(locked_until > now(), false) AS locked
       FROM unchained.mfa WHERE user_id = $1 FOR UPDATE`,
      [h.id],
    );
  }

  /** Holds the person's row while checking, so the same code can't pass twice at the same time. */
  private attempt(
    h: Human,
    verify: (tx: Tx, row: MfaRow) => Promise<CodeResult>,
  ): Promise<CodeResult> {
    return this.db.write(async (tx) => {
      const [row] = await this.lock(tx, h);
      if (!row) return "off";
      if (row.locked) return "locked";
      const result = await verify(tx, row);
      if (result === "ok") {
        await tx.query(
          "UPDATE unchained.mfa SET failed = 0, locked_until = NULL WHERE user_id = $1",
          [h.id],
        );
      }
      if (result !== "wrong") return result;
      const [after] = await tx.query<{ locked: boolean }>(
        `UPDATE unchained.mfa SET failed = failed + 1, locked_until = CASE
           WHEN failed + 1 >= ${MAX_FAILED} THEN now() + interval '1 minute' *
             LEAST(${LOCK_MINUTES_MAX}, ${LOCK_MINUTES} * power(2, LEAST(failed + 1 - ${MAX_FAILED}, 10)))
           END WHERE user_id = $1 RETURNING locked_until IS NOT NULL AS locked`,
        [h.id],
      );
      await this.log(tx, h, "mfa_failed", after?.locked ? "Wrong code. Locked for a while." : "");
      return after?.locked ? "locked" : "wrong";
    });
  }

  private open(sealed: string, h: Human): string {
    const secret = this.cipher.open(sealed, h.id);
    if (secret) return secret;
    throw new Error("Can't read a two-factor secret. Was the app's secret changed?");
  }
}
