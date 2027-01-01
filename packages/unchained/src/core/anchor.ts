import type { AuditLog, Checkpoint, Verification } from "../store/audit.ts";

/**
 * Keeps signed checkpoints of the audit log somewhere the system database's admins can't change,
 * such as another account's storage. With it, verifying finds out when the end was cut off.
 */
export interface Anchor {
  /** Stores a checkpoint. Keep older ones too if you can. */
  save(checkpoint: Checkpoint): Promise<void>;
  /** Returns the checkpoint stored last, or null before the first one. */
  latest(): Promise<Checkpoint | null>;
  /** Minutes between checkpoints while there are new entries. Defaults to 5. */
  minutes?: number;
}

export interface AnchoredVerification extends Verification {
  /** Whether a checkpoint was compared, and if not, why. Left out when none is kept. */
  anchor?: "checked" | "empty" | "invalid" | "unreachable";
}

export class Anchoring {
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private audit: AuditLog,
    private anchor: Anchor | undefined,
  ) {}

  /** Plans a checkpoint whenever there are new entries. */
  start(): () => void {
    const { anchor } = this;
    if (!anchor) return () => {};
    const plan = () => {
      if (this.timer) return;
      this.timer = setTimeout(
        () => {
          this.timer = undefined;
          this.save().catch((e) => console.error("[unchained] audit checkpoint failed:", e));
        },
        (anchor.minutes ?? 5) * 60_000,
      );
      this.timer.unref();
    };
    const off = this.audit.on(plan);
    plan();
    return () => {
      off();
      clearTimeout(this.timer);
    };
  }

  /**
   * Stores a new checkpoint. Refuses if the log no longer contains the last one: replacing it
   * would destroy the proof that entries are missing.
   */
  async save(): Promise<void> {
    if (!this.anchor) return;
    const last = await this.anchor.latest();
    if (last && !this.audit.isOurs(last)) {
      throw new Error("The stored audit checkpoint has a wrong signature.");
    }
    if (last && !(await this.audit.holds(last))) {
      throw new Error(`The audit log no longer contains entry ${last.seq}. Verify it now.`);
    }
    const next = await this.audit.checkpoint();
    if (next && next.seq !== last?.seq) await this.anchor.save(next);
  }

  /** Verifies the log against the stored checkpoint, or one that an auditor kept. */
  async verify(kept?: Checkpoint): Promise<AnchoredVerification> {
    const [known, anchor] = kept ? this.judge(kept) : await this.stored();
    const result = await this.audit.verify(known);
    // A checkpoint that can't be trusted is a finding in itself, not a reason to report success.
    const ok = result.ok && anchor !== "invalid" && anchor !== "unreachable";
    return { ...result, ok, ...(anchor ? { anchor } : {}) };
  }

  private async stored(): Promise<[Checkpoint | null, AnchoredVerification["anchor"]]> {
    if (!this.anchor) return [null, undefined];
    try {
      const last = await this.anchor.latest();
      return last ? this.judge(last) : [null, "empty"];
    } catch (e) {
      console.error("[unchained] couldn't read the audit checkpoint:", e);
      return [null, "unreachable"];
    }
  }

  private judge(c: Checkpoint): [Checkpoint | null, AnchoredVerification["anchor"]] {
    return this.audit.isOurs(c) ? [c, "checked"] : [null, "invalid"];
  }
}
