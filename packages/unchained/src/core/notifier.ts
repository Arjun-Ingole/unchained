import type { AuditEntry, AuditKind } from "../store/audit.ts";
import type { Store } from "../store/index.ts";
import type { NewNotification, Outcome } from "../store/notifications.ts";
import type { Access } from "./access.ts";
import type { Approvals } from "./approvals.ts";
import { type App, CREATE, IMPORT } from "./compile.ts";
import type { Human } from "./define.ts";
import { ENDPOINT } from "./endpoint-changes.ts";
import type { Endpoints } from "./endpoints.ts";
import { Webhooks } from "./webhooks.ts";

/** The audit entries that can matter to someone. All others are skipped without being read. */
const KINDS = [
  "proposed",
  "rejected",
  "succeeded",
  "failed",
  "unknown",
  "access_requested",
  "access_approved",
  "access_rejected",
  "access_ended",
  "roles_changed",
  "mfa_reset",
  "agent_created",
  "agent_revoked",
] satisfies AuditKind[];
const PAGE = 200;

/** What happened, in words. `people` adds who should hear it. Record titles only go in-app. */
interface Told {
  type: string;
  text: string;
  link: string;
  people: NewNotification[];
}

/**
 * Turns audit entries into notifications and webhook messages. It follows the log from where it
 * stopped, so nothing is lost in a restart, and a change never waits for it or fails with it.
 */
export class Notifier {
  private webhooks: Webhooks;
  private running: Promise<void> | null = null;
  private again = false;
  private origin = "";

  constructor(
    private app: App,
    private access: Access,
    private approvals: Approvals,
    private endpoints: Endpoints,
    private store: Store,
  ) {
    this.webhooks = new Webhooks(app.notify?.webhooks ?? [], store.notifications);
  }

  /** Starts following the log. `origin` is the app's public address, used in links. */
  start(origin: string): () => void {
    this.origin = origin;
    const off = this.store.audit.on((entries) => {
      if (entries.some(matters)) void this.catchUp();
    });
    void this.catchUp();
    return () => {
      off();
      this.webhooks.stop();
    };
  }

  /** Handles every new entry. Resolves when it has reached the end of the log. */
  catchUp(): Promise<void> {
    this.again = true;
    this.running ??= this.follow()
      .catch((e) => console.error("[unchained] notifications failed:", e))
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async follow(): Promise<void> {
    while (this.again) {
      this.again = false;
      let after = await this.store.notifications.cursor();
      for (;;) {
        const entries = await this.store.audit.list({ after, kinds: KINDS, limit: PAGE });
        const last = entries.at(-1);
        if (!last) break;
        const outcomes: Outcome[] = [];
        for (const entry of entries.filter(matters)) outcomes.push(await this.outcome(entry));
        await this.store.notifications.save(outcomes, last.seq);
        after = last.seq;
      }
      // Not awaited: a slow receiver must not hold up the next notification.
      void this.webhooks.flush();
    }
  }

  private async outcome(entry: AuditEntry): Promise<Outcome> {
    const nothing = { seq: entry.seq, at: entry.at, people: [], webhooks: [] };
    try {
      const told = await this.tell(entry);
      if (!told) return nothing;
      const { resource, record, action, proposal } = entry;
      const event = {
        type: told.type,
        timestamp: entry.at,
        data: {
          id: entry.seq,
          text: told.text,
          url: `${this.origin}${told.link}`,
          actor: entry.actor.name,
          ...(resource ? { resource } : {}),
          ...(record ? { record } : {}),
          ...(action ? { action } : {}),
          ...(proposal ? { request: proposal } : {}),
        },
      };
      return { ...nothing, people: told.people, webhooks: this.webhooks.messages(event) };
    } catch (e) {
      // One entry that can't be handled must not stop everyone's notifications.
      console.error(`[unchained] no notification for audit entry ${entry.seq}:`, e);
      return nothing;
    }
  }

  private tell(entry: AuditEntry): Promise<Told | null> | Told | null {
    switch (entry.kind) {
      case "proposed":
        return this.requested(entry);
      case "rejected":
      case "succeeded":
      case "failed":
        return this.decided(entry);
      case "unknown":
        return this.unknown(entry);
      case "access_requested":
        return this.accessRequested(entry);
      case "agent_created":
      case "agent_revoked":
        return this.agentChanged(entry);
      default:
        return accessChanged(entry);
    }
  }

  private async requested(entry: AuditEntry): Promise<Told | null> {
    const id = entry.proposal ?? "";
    const [p] = await this.store.proposals.list({ id });
    if (!p) return null;
    const link = `/requests?id=${id}`;
    const what = this.describe(entry);
    const asks = `${entry.actor.name} asks for approval`;
    const text = `${asks}: ${what}`;
    const people: NewNotification[] = [];
    for (const h of await this.store.people.all()) {
      if (!(await this.approvals.decidable(h, p))) continue;
      const own = `${asks}: ${this.named(entry, p.title)}`;
      people.push({ userId: h.id, type: "request", text: own, link, ...about(entry) });
    }
    return { type: "request.created", text, link, people };
  }

  private async decided(entry: AuditEntry): Promise<Told | null> {
    const id = entry.proposal ?? "";
    const [p] = await this.store.proposals.list({ id });
    // An endpoint also logs each record it changed. Those belong to the same decision.
    if (!p || p.resource !== entry.resource) return null;
    const by = entry.kind === "rejected" ? entry.actor.name : (entry.approvedBy ?? "");
    const type =
      entry.kind === "rejected" ? "rejected" : entry.kind === "failed" ? "failed" : "approved";
    const words = {
      rejected: [`${by} rejected`, ""],
      approved: [`${by} approved`, ""],
      failed: [`${by} approved`, ", but it couldn't be done"],
    }[type];
    const link = `/requests?id=${id}`;
    const say = (whose: string, what: string) => `${words[0]} ${whose} request${words[1]}: ${what}`;
    const text = say("a", this.describe(entry));
    // Nobody needs to hear about what they just decided themselves.
    const decider = entry.kind === "rejected" ? entry.actor.id : entry.approvedById;
    const own = decider === p.requester.id;
    const title = say("your", this.named(entry, p.title));
    const person: NewNotification = { userId: p.requester.id, type, text: title, link };
    return {
      type: `request.${type}`,
      text,
      link,
      people: own ? [] : [{ ...person, ...about(entry) }],
    };
  }

  /** Someone has to find out how this ended, and until then nobody can do it again. */
  private unknown(entry: AuditEntry): Told {
    const { actor, resource = "", record = "", approvedById, proposal } = entry;
    const link = proposal
      ? `/requests?id=${proposal}`
      : resource === ENDPOINT
        ? "/requests"
        : `/r/${resource}/${encodeURIComponent(record)}`;
    const text = `Nobody knows whether this was done: ${this.describe(entry)}`;
    const concerned = new Set([actor.ownerId ?? actor.id, ...(approvedById ? [approvedById] : [])]);
    const people = [...concerned].map((userId) => ({
      ...{ userId, type: "failed" as const, text, link },
      ...about(entry),
    }));
    return { type: "change.unknown", text, link, people };
  }

  private async accessRequested(entry: AuditEntry): Promise<Told> {
    const link = "/people?view=requests";
    const text = `${entry.actor.name} asks for access${entry.detail ? `: ${entry.detail}` : ""}`;
    const deciders = (await this.store.people.all()).filter(
      (h: Human) => this.access.isAdmin(h) && h.id !== entry.actor.id,
    );
    const people = deciders.map((h) => ({ userId: h.id, type: "request" as const, text, link }));
    return { type: "access.requested", text, link, people };
  }

  private agentChanged(entry: AuditEntry): Told {
    const created = entry.kind === "agent_created";
    const link = "/agents";
    const owner = entry.subject?.id ?? entry.actor.ownerId ?? entry.actor.id;
    const name = entry.subject?.name ?? entry.actor.owner ?? entry.actor.name;
    const what = entry.detail ?? "";
    const text = created ? `${name} connected an agent: ${what}` : `Agent disconnected: ${what}`;
    // Connecting is always reported: it is how someone finds out about one they didn't connect.
    const people =
      created || owner !== entry.actor.id
        ? [{ userId: owner, type: "agent" as const, text, link }]
        : [];
    return { type: created ? "agent.connected" : "agent.disconnected", text, link, people };
  }

  /** "Mark as paid (Invoices)". Uses only labels from the definition. */
  private describe({ resource = "", record = "", action = "" }: AuditEntry): string {
    if (resource === ENDPOINT) return this.endpoints.find(record)?.label ?? record;
    const r = this.app.resources.get(resource);
    const a = action === CREATE ? r?.creation : r?.allActions[action];
    const label = action === IMPORT ? "Import" : (a?.label ?? action);
    return `${label} (${r?.label ?? resource})`;
  }

  /** "Mark as paid INV-2004". Only for people who may see the record. */
  private named(entry: AuditEntry, title: string): string {
    const what = this.describe(entry);
    return entry.resource === ENDPOINT ? what : `${what.replace(/ \([^()]*\)$/, "")} ${title}`;
  }
}

/** Outcomes only matter here when they decide a request. */
const matters = (e: AuditEntry) =>
  (KINDS as AuditKind[]).includes(e.kind) &&
  (!["succeeded", "failed"].includes(e.kind) || !!e.proposal);

/** Ties a notification to its request, which decides who may still see it. */
const about = (e: AuditEntry) => ({
  ...(e.resource && e.resource !== ENDPOINT ? { resource: e.resource } : {}),
  ...(e.proposal ? { request: e.proposal } : {}),
});

const ACCESS: Partial<Record<AuditKind, string>> = {
  access_approved: "access was approved",
  access_rejected: "request for access was rejected",
  access_ended: "temporary access ended",
  roles_changed: "roles were changed",
  mfa_reset: "two-factor sign-in was reset",
};

function accessChanged(entry: AuditEntry): Told | null {
  const { subject, actor, detail } = entry;
  if (!subject) return null;
  const change = `${ACCESS[entry.kind]}${detail ? `: ${detail}` : ""}`;
  const link = "/access";
  const people =
    subject.id === actor.id
      ? []
      : [{ userId: subject.id, type: "access" as const, text: `Your ${change}`, link }];
  return { type: "access.changed", text: `${subject.name}'s ${change}`, link, people };
}
