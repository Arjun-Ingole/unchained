import type { Row } from "../db/types.ts";
import { auditActor } from "../store/audit.ts";
import type { Store } from "../store/index.ts";
import type { Proposal } from "../store/proposals.ts";
import type { Access } from "./access.ts";
import { hasRole } from "./access.ts";
import { type App, IMPORT, type Resource } from "./compile.ts";
import type { Human } from "./define.ts";
import { ENDPOINT } from "./endpoint-changes.ts";
import { AppError, notFound } from "./errors.ts";
import { labelOf } from "./import-plan.ts";
import { approversOf, mfaRule, rightsOf } from "./import-rules.ts";
import { type ImportItem, RowsRefused } from "./import-save.ts";
import { showRows } from "./import-view.ts";
import { readItems, seesAll } from "./import-viewers.ts";
import type { Importing } from "./imports.ts";
import { parseInput, parseReason } from "./input.ts";
import { keyOf } from "./keys.ts";
import type { Links } from "./links.ts";
import { rejectRequest } from "./requests.ts";
import type { Rows } from "./rows.ts";
import { taken } from "./run.ts";

export const isImport = (p: Proposal) => p.action === IMPORT && p.resource !== ENDPOINT;

/** Rows an approver sees at once. */
const PAGE = 100;

/** Files that wait for approval. They follow the same rules as requests about one record. */
export class ImportRequests {
  constructor(
    private app: App,
    private access: Access,
    private rowsOf: Rows,
    private links: Links,
    private importing: Importing,
    private store: Store,
  ) {}

  /** The resource, if this person may see everything the file is about. */
  private async find(h: Human, p: Proposal): Promise<Resource | null> {
    const r = this.app.resources.get(p.resource);
    if (!r?.import || !this.access.canRead(h, r)) return null;
    return (await seesAll(this.rowsOf, this.store, h, r, p)) ? r : null;
  }

  /** People who don't decide on it. */
  private isShown = (h: Human, p: Proposal) => h.id === p.requester.id || this.access.isAuditor(h);

  canSee = async (h: Human, p: Proposal): Promise<boolean> => (await this.find(h, p)) !== null;

  async canDecide(h: Human, p: Proposal): Promise<boolean> {
    const r = this.app.resources.get(p.resource);
    // The cheap question first, because the other one can take reading the file.
    return !!r && this.allowed(h, r, p) && this.canSee(h, p);
  }

  private allowed = (h: Human, r: Resource, p: Proposal) =>
    p.status === "pending" && h.id !== p.requester.id && hasRole(h, this.needs(r));

  /** If nothing asks for approval any more, what is waiting still needs a second person. */
  private needs(r: Resource): string[] {
    const roles = approversOf(r);
    return roles.length ? roles : (r.import?.access ?? []);
  }

  private async shown(h: Human, p: Proposal): Promise<Resource> {
    const r = await this.find(h, p);
    const may = r && (this.allowed(h, r, p) || this.isShown(h, p));
    if (!r || !may) throw notFound();
    return r;
  }

  /** Sensitive columns in the file whose values this person may ask to see. */
  private revealable(h: Human, r: Resource, p: Proposal): string[] {
    const columns = (p.input?.columns ?? []) as string[];
    return columns.filter((name) => {
      const c = r.all.get(name);
      return c?.sensitive && this.access.canSee(h, r, c);
    });
  }

  /** In the same shape as requests about records. */
  async list(h: Human, proposals: Proposal[]) {
    const found = await Promise.all(
      proposals.map((p) => {
        const r = this.app.resources.get(p.resource);
        const mine = this.isShown(h, p) || (r && this.allowed(h, r, p));
        return mine ? this.find(h, p) : null;
      }),
    );
    return proposals.flatMap((p, i) => {
      const r = found[i];
      if (!r) return [];
      const canDecide = this.allowed(h, r, p);
      const { roles: _, ...requester } = p.requester;
      const { file, create = 0, update = 0 } = p.input ?? {};
      return {
        ...p,
        requester,
        input: {},
        import: {
          file: file ? String(file) : null,
          create: Number(create),
          update: Number(update),
        },
        canReveal: this.revealable(h, r, p).length > 0,
        readable: p.input !== null,
        current: {},
        links: { current: {}, input: {} },
        actionLabel: "Import",
        resourceLabel: r.label,
        creates: false,
        danger: false,
        mfa: mfaRule(r, this.rules(r)).mfa,
        // Finding out means reading every record in it. See rows().
        stale: false,
        canDecide,
        needs: this.needs(r),
      };
    });
  }

  private rules = (r: Resource) => ({
    create: r.creation ?? null,
    edit: r.allActions.edit ?? null,
  });

  private async contents(p: Proposal): Promise<ImportItem[]> {
    if (p.status !== "pending" && p.status !== "executing") {
      throw new AppError(
        "conflict",
        "Nobody has to decide about this file any more, so it is gone.",
      );
    }
    const items = await readItems(this.store, p);
    if (!items) {
      throw new AppError("conflict", "This request can no longer be read. Ask for it again.");
    }
    return items;
  }

  /** What the file would do to each record as it is now, and how many changed in the meantime. */
  async rows(h: Human, p: Proposal, offset: number) {
    const r = await this.shown(h, p);
    const items = await this.contents(p);
    const current = await this.records(h, r, items);
    const from = Math.max(0, Math.trunc(offset));
    const page = items.slice(from, from + PAGE);
    const pending = p.status === "pending";
    const isStale = (x: ImportItem) =>
      pending && x.record !== null && current.get(x.record)?.$version !== x.version;
    const planned = page.map((x) => ({
      ...{ row: x.row, record: x.record, input: x.input },
      before: x.record === null ? null : (current.get(x.record) ?? {}),
    }));
    const shown = await showRows(this.links, h, r, planned);
    return {
      total: items.length,
      stale: items.filter(isStale).length,
      columns: [...new Set(page.flatMap((x) => Object.keys(x.input)))].map((name) => ({
        ...{ name, label: labelOf(r, name) },
      })),
      rows: shown.map((x, i) => ({ ...x, stale: isStale(page[i] as ImportItem) })),
    };
  }

  private async records(h: Human, r: Resource, items: ImportItem[]): Promise<Map<string, Row>> {
    const ids = items.flatMap((x) => x.record ?? []);
    const found = await this.rowsOf.guard(() =>
      r.conn.read((tx) => this.rowsOf.findMany(tx, h, r, ids)),
    );
    return new Map(found.map((row) => [keyOf(r, row), row]));
  }

  /** The hidden values, by column and then by row. Each look is logged. */
  async reveal(h: Human, p: Proposal): Promise<Row> {
    const r = await this.shown(h, p);
    const names = this.revealable(h, r, p);
    if (!names.length) throw new AppError("forbidden", "You can't see the hidden values.");
    const items = await this.contents(p);
    for (const name of names) this.access.used(h, r.sensitive?.[name] ?? []);
    await this.store.audit.write({
      ...{ kind: "read", actor: auditActor(h), resource: r.name, action: IMPORT, proposal: p.id },
      detail: `Saw ${names.map((n) => labelOf(r, n)).join(", ")} in a request`,
    });
    return Object.fromEntries(
      names.map((name) => [
        name,
        Object.fromEntries(items.filter((x) => name in x.input).map((x) => [x.row, x.input[name]])),
      ]),
    );
  }

  async decide(h: Human, p: Proposal, approve: boolean, note?: string): Promise<void> {
    const r = await this.find(h, p);
    if (!r) throw notFound();
    const base = {
      ...{ actor: auditActor(h), resource: r.name, action: IMPORT, proposal: p.id },
    };
    if (!this.allowed(h, r, p)) {
      if (this.allowed(h, r, { ...p, status: "pending" })) throw taken();
      const detail = "Tried to decide a request";
      await this.store.audit.write({ ...base, kind: "denied", detail });
      const own = h.id === p.requester.id;
      throw new AppError(
        "forbidden",
        own ? "Someone else has to approve your request." : "You can't decide this request.",
      );
    }
    if (approve) {
      this.access.requireMfa(h, mfaRule(r, this.rules(r)));
      await this.approve(h, r, p);
    } else {
      await rejectRequest(this.store, h, p.id, { ...base, reason: parseReason(note) });
    }
    this.access.used(h, this.needs(r));
  }

  private async approve(h: Human, r: Resource, p: Proposal): Promise<void> {
    const items = await this.contents(p);
    // Access may have been removed since the request was made, so check it again now.
    const requester = await this.store.people.byId(p.requester.id);
    const rights = requester && rightsOf(this.access, requester, r);
    const checked = items.map((x) => {
      const rule = x.record === null ? rights?.create : rights?.edit;
      if (!rule) {
        throw new AppError("conflict", "The requester no longer has permission to do this.");
      }
      const input = parseInput(rule, x.input);
      if (this.access.notTheirs(requester as Human, r, rule, input).length) {
        throw new AppError("conflict", "The requester no longer has permission to do this.");
      }
      return { ...x, input };
    });
    const { contents: _, author: __, ...input } = p.input ?? {};
    const approval = { id: p.id, by: h };
    const about = { reason: p.reason, input, approval };
    const result = await this.importing.execute(requester as Human, r, checked, about);
    if (result.status === "refused") throw new RowsRefused(result.problems);
  }
}
