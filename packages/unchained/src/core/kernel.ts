import type { Db } from "../db/types.ts";
import type { AuditFilter, Checkpoint } from "../store/audit.ts";
import { Store } from "../store/index.ts";
import { Access } from "./access.ts";
import { RoleRequests } from "./access-requests.ts";
import { Actions } from "./actions.ts";
import { type Anchor, Anchoring } from "./anchor.ts";
import { Approvals } from "./approvals.ts";
import { type AuditFormat, exportAudit } from "./audit-export.ts";
import { Changes } from "./changes.ts";
import { type App, compile } from "./compile.ts";
import { Dashboards } from "./dashboards.ts";
import type { AppDef, Human, Role } from "./define.ts";
import { EndpointChanges } from "./endpoint-changes.ts";
import { EndpointRequests } from "./endpoint-requests.ts";
import { Endpoints } from "./endpoints.ts";
import { AppError } from "./errors.ts";
import { ImportRequests } from "./import-requests.ts";
import { Importing } from "./imports.ts";
import { Links } from "./links.ts";
import { Notifier } from "./notifier.ts";
import { Pages } from "./pages.ts";
import { PeopleAdmin } from "./people.ts";
import { RecordRequests } from "./record-requests.ts";
import { Records } from "./records.ts";
import { knownRoles } from "./roles.ts";
import { Rows } from "./rows.ts";
import { Search } from "./search.ts";
import { ServiceCalls } from "./service-calls.ts";
import { Unsettled } from "./unsettled.ts";
import { ViewsService } from "./views.ts";

export interface KernelOptions {
  /** Where Unchained keeps its own data. */
  system: Db;
  /** Signs the audit log and encrypts waiting requests. At least 32 characters. */
  secret: string;
  /** Keeps checkpoints of the audit log elsewhere, so a cut-off end is noticed. */
  anchor?: Anchor;
}

/**
 * The single path to your data. The UI, the HTTP API and MCP all go through these services, and
 * nothing else holds a database connection, so a check made here can't be skipped.
 */
export class Kernel {
  readonly access: Access;
  readonly records: Records;
  readonly actions: Actions;
  readonly imports: Importing;
  readonly approvals: Approvals;
  readonly unsettled: Unsettled;
  readonly people: PeopleAdmin;
  readonly roleRequests: RoleRequests;
  readonly endpoints: Endpoints;
  readonly dashboards: Dashboards;
  readonly pages: Pages;
  readonly search: Search;
  readonly views: ViewsService;
  readonly notifier: Notifier;
  readonly anchoring: Anchoring;
  private readonly calls: ServiceCalls;

  private constructor(
    readonly app: App,
    readonly store: Store,
    roles: Set<Role>,
    secret: string,
    anchor?: Anchor,
  ) {
    this.access = new Access(app);
    this.access.onUse = (h, role) => store.grants.used(h.id, role);
    store.agents.gate = (owner, mfa) => mfa || !this.access.needsMfa(owner);
    this.people = new PeopleAdmin(app, this.access, roles, store);
    this.roleRequests = new RoleRequests(app, this.access, roles, store);
    const rows = new Rows(this.access, secret);
    const links = new Links(this.access, rows);
    this.records = new Records(this.access, rows, links, store);
    this.calls = new ServiceCalls(store);
    const changes = new Changes(app, rows, links, this.calls, store);
    this.actions = new Actions(this.access, rows, changes, store);
    const endpointChanges = new EndpointChanges(app, rows, this.calls, store);
    this.endpoints = new Endpoints(app, this.access, rows, endpointChanges, store);
    const custom = new EndpointRequests(this.endpoints, this.access, store);
    const requests = new RecordRequests(app, this.access, rows, links);
    this.imports = new Importing(this.access, rows, links, changes, store);
    const files = new ImportRequests(app, this.access, rows, links, this.imports, store);
    this.approvals = new Approvals(this.access, requests, changes, custom, files, store);
    const ends = [changes, this.endpoints, endpointChanges, this.calls] as const;
    this.unsettled = new Unsettled(app, this.access, rows, links, ...ends, store);
    this.dashboards = new Dashboards(app, this.access, this.records);
    this.search = new Search(this.access, rows, links);
    this.views = new ViewsService(this.access, rows, store);
    this.pages = new Pages(app);
    this.notifier = new Notifier(app, this.access, this.approvals, this.endpoints, store);
    this.anchoring = new Anchoring(store.audit, anchor);
  }

  static async create(def: AppDef, options: KernelOptions): Promise<Kernel> {
    const roles = knownRoles(def);
    const [app, store] = await Promise.all([
      compile(def),
      Store.open(options.system, options.secret),
    ]);
    return new Kernel(app, store, roles, options.secret, options.anchor);
  }

  /** Starts notifications, audit checkpoints and tidying up. `origin` is the app's public address. */
  start(origin: string): () => void {
    const stops = [this.notifier.start(origin), this.anchoring.start(), this.tidying()];
    return () => {
      for (const stop of stops) stop();
    };
  }

  /** Ends what can't go on by itself, so it doesn't wait or count against anyone forever. */
  async tidy(): Promise<void> {
    // First, because it knows more about the requests that a stopped server left behind.
    await this.calls.tidy();
    await this.store.proposals.tidy();
    await this.store.imports.tidy();
  }

  private tidying(): () => void {
    const tidy = () =>
      this.tidy().catch((e) => console.error("[unchained] couldn't close old requests:", e));
    void tidy();
    const timer = setInterval(tidy, 60_000);
    timer.unref();
    return () => clearInterval(timer);
  }

  async auditLog(h: Human, q: AuditFilter & { before?: number } = {}) {
    if (!this.access.isAuditor(h))
      throw new AppError("forbidden", "Only auditors can read the audit log.");
    this.access.used(h, this.app.auditors);
    return this.store.audit.list({ ...q, limit: 100 });
  }

  /** `kept` is a checkpoint the auditor saved earlier. Otherwise the stored one is used. */
  async verifyAudit(h: Human, kept?: Checkpoint) {
    if (!this.access.isAuditor(h))
      throw new AppError("forbidden", "Only auditors can verify the log.");
    return this.anchoring.verify(kept);
  }

  /** What the audit log can be filtered by. Includes people who left and every resource. */
  async auditOptions(h: Human) {
    if (!this.access.isAuditor(h))
      throw new AppError("forbidden", "Only auditors can read the audit log.");
    const people = await this.store.people.everyone();
    return {
      people: people.map(({ id, name, email }) => ({ id, name, email })),
      resources: [...this.app.resources.values()].map((r) => ({ name: r.name, label: r.label })),
    };
  }

  /** For an auditor to keep, as proof of how long the log was. */
  async auditCheckpoint(h: Human): Promise<Checkpoint | null> {
    if (!this.access.isAuditor(h))
      throw new AppError("forbidden", "Only auditors can read the audit log.");
    return this.store.audit.checkpoint();
  }

  exportAudit(h: Human, filter: AuditFilter, options: { format: AuditFormat; reason?: unknown }) {
    return exportAudit(this.access, this.store, h, filter, options);
  }

  /** What to show someone of their notifications. */
  async notifications(h: Human) {
    const all = await this.store.notifications.recent(h.id);
    // They name records, and someone's role or row scope may have changed since.
    const ids = [...new Set(all.flatMap((n) => n.request ?? []))];
    const visible = await this.approvals.visible(h, ids);
    const shown = all.filter((n) => !n.request || visible.has(n.request));
    return { unread: shown.filter((n) => !n.read).length, items: shown.slice(0, 50) };
  }

  async createAgent(
    h: Human,
    a: { name: string; resources: string[]; canPropose: boolean; days: number },
  ) {
    for (const name of a.resources) this.access.resource(h, name);
    return this.store.agents.create({ ...a, owner: h, mfa: !!h.mfa });
  }
}
