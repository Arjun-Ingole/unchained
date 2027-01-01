import { createHash, createHmac } from "node:crypto";
import type { Delivery, Notifications } from "../store/notifications.ts";
import type { WebhookDef } from "./extend.ts";

/** What other systems are told. It never holds record titles, inputs, reasons or values. */
export interface WebhookEvent {
  type: string;
  timestamp: string;
  data: {
    id: number;
    text: string;
    url: string;
    actor: string;
    resource?: string;
    record?: string;
    action?: string;
    request?: string;
  };
}

const TIMEOUT = 10_000;
/** Seconds to wait after each failed try. After the last one the message is dropped. */
const RETRIES = [10, 60, 300, 1800, 7200, 21_600];

/** Identifies a webhook without storing its address, which for Slack is a secret. */
const targetOf = (w: WebhookDef) => createHash("sha256").update(w.url).digest("hex").slice(0, 32);
const isLocal = (host: string) => ["localhost", "127.0.0.1", "[::1]"].includes(host);

/** Sends messages to the webhooks in the app's definition, and tries again when that fails. */
export class Webhooks {
  private hooks: Map<string, WebhookDef>;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(
    defs: WebhookDef[],
    private store: Notifications,
  ) {
    for (const w of defs) {
      const url = new URL(w.url);
      if (url.protocol !== "https:" && !isLocal(url.hostname)) {
        throw new Error("Webhooks need an https address.");
      }
      if (w.format !== "slack" && (w.secret?.length ?? 0) < 32) {
        throw new Error("A webhook needs a secret of at least 32 characters to sign messages.");
      }
    }
    this.hooks = new Map(defs.map((w) => [targetOf(w), w]));
  }

  messages(event: WebhookEvent): { target: string; body: string }[] {
    return [...this.hooks].map(([target, w]) => ({
      target,
      body: JSON.stringify(w.format === "slack" ? slack(event) : event),
    }));
  }

  /** Sends everything that is due and plans the next round. Never throws. */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    let wait: number | null = 60;
    try {
      for (;;) {
        // If this process dies while sending, another one picks the message up after a minute.
        const due = await this.store.claim(60);
        if (!due.length) break;
        await Promise.all(due.map((d) => this.deliver(d)));
      }
      wait = await this.store.nextDue();
    } catch (e) {
      console.error("[unchained] webhooks failed:", e);
    }
    if (this.stopped || wait === null) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), Math.max(1, wait) * 1000);
    this.timer.unref();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private async deliver(d: Delivery): Promise<void> {
    const w = this.hooks.get(d.target);
    // It was taken out of the definition while this message waited.
    if (!w) return this.store.remove(d);
    const problem = await send(w, d);
    if (!problem) return this.store.remove(d);
    const host = new URL(w.url).host;
    const wait = RETRIES[d.attempts - 1];
    if (wait !== undefined) return this.store.postpone(d, wait);
    console.error(`[unchained] gave up on a webhook message to ${host}: ${problem}`);
    await this.store.remove(d);
  }
}

/** Returns what went wrong, or null when the receiver accepted the message. */
async function send(w: WebhookDef, d: Delivery): Promise<string | null> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (w.format !== "slack") {
    // https://www.standardwebhooks.com: receivers can use any library for this scheme.
    const id = `msg_${d.seq}`;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", w.secret ?? "")
      .update(`${id}.${timestamp}.${d.body}`)
      .digest("base64");
    headers["webhook-id"] = id;
    headers["webhook-timestamp"] = timestamp;
    headers["webhook-signature"] = `v1,${signature}`;
  }
  try {
    const res = await fetch(w.url, {
      method: "POST",
      headers,
      body: d.body,
      // A redirect could send the message somewhere nobody configured.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT),
    });
    await res.body?.cancel();
    return res.ok ? null : `status ${res.status}`;
  } catch (e) {
    return (e as Error).name === "TimeoutError" ? "no answer in time" : "no connection";
  }
}

function slack({ data }: WebhookEvent) {
  const safe = data.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return { text: `${safe} <${data.url}|Open>` };
}
