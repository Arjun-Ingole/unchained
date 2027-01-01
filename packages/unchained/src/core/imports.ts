import type { Row } from "../db/types.ts";
import { auditActor } from "../store/audit.ts";
import type { Store } from "../store/index.ts";
import type { Access } from "./access.ts";
import type { Change, Changes } from "./changes.ts";
import { IMPORT, type Resource } from "./compile.ts";
import type { Human } from "./define.ts";
import { AppError, notFound } from "./errors.ts";
import type { ImportFile } from "./import-file.ts";
import { GONE } from "./import-match.ts";
import { type Importer, type PlannedRow, planImport, type RowProblem } from "./import-plan.ts";
import { checkFile, type ImportRights, mfaRule, needsApproval, rightsOf } from "./import-rules.ts";
import { CHANGED, type ImportItem, RowsRefused, saveAll } from "./import-save.ts";
import { type ImportedRow, showRows } from "./import-view.ts";
import { authorOf } from "./import-viewers.ts";
import { parseReason } from "./input.ts";
import { keyOf } from "./keys.ts";
import type { Links } from "./links.ts";
import { submitRequest } from "./requests.ts";
import type { Rows } from "./rows.ts";
import { type Job, run } from "./run.ts";
import { fixedValues } from "./scope.ts";

export interface ImportTotals {
  create: number;
  update: number;
}
export type ImportResult =
  | ({ status: "done" } & ImportTotals)
  | { status: "pending"; proposal: string }
  /** Nothing was saved, because of these. */
  | { status: "refused"; problems: RowProblem[] };

const totals = (items: { record: string | null }[]): ImportTotals => {
  const update = items.filter((x) => x.record !== null).length;
  return { create: items.length - update, update };
};
export const sayTotals = ({ create, update }: ImportTotals) =>
  [create && `${create} new`, update && `${update} changed`].filter(Boolean).join(", ");

/**
 * Adding and changing records from a file. Each record follows the rules of creating and editing.
 * All of them are saved in one transaction, so a file is never half imported.
 */
export class Importing {
  constructor(
    private access: Access,
    private rows: Rows,
    private links: Links,
    private changes: Changes,
    private store: Store,
  ) {}

  /** What each row would do and what is wrong with it. Reads only. Send a large file in parts. */
  async check(h: Human, name: string, file: ImportFile) {
    const who = await this.importer(h, name);
    checkFile(who.r, who.rights, file);
    const planned = await planImport(who, file);
    return {
      rows: await this.show(who, planned),
      approval: needsApproval(who.r, this.judged(who, planned)),
    };
  }

  /** Imports rows as they were checked. If any of them has a problem by now, nothing is saved. */
  async run(
    h: Human,
    name: string,
    { file, reason: why, source }: { file: ImportFile; reason: unknown; source?: string },
  ): Promise<ImportResult> {
    const who = await this.importer(h, name);
    const { r, rights } = who;
    this.access.requireMfa(h, mfaRule(r, rights));
    const reason = parseReason(why);
    checkFile(r, rights, file);
    const planned = await planImport(who, file);
    const problems = planned.flatMap((p, i) => {
      if (p.problems.length) return p.problems;
      const was = file.rows[i]?.version ?? null;
      const now = p.before ? String(p.before.$version) : null;
      return was === now ? [] : [{ row: p.row, message: CHANGED }];
    });
    if (problems.length) return { status: "refused", problems };
    const items = planned.filter((p) => p.kind !== "same").map((p) => itemOf(r, p));
    if (!items.length) throw new AppError("invalid", "These records already have these values.");
    this.access.used(h, r.import?.access ?? []);
    const about = { mode: file.mode, match: file.key, columns: file.columns };
    const input = { ...(source ? { file: source.slice(0, 200) } : {}), ...about, ...totals(items) };
    if (needsApproval(r, this.judged(who, planned))) return this.propose(who, items, reason, input);
    return this.execute(h, r, items, { reason, input });
  }

  private async importer(h: Human, name: string): Promise<Importer> {
    const r = this.access.resource(h, name);
    if (!r.import) throw notFound();
    const rights = await this.rights(h, r);
    return { access: this.access, rows: this.rows, h, r, rights };
  }

  private async rights(h: Human, r: Resource): Promise<ImportRights> {
    const rights = rightsOf(this.access, h, r);
    if (rights) return rights;
    await this.store.audit.write({
      ...{ kind: "denied", actor: auditActor(h), resource: r.name, action: IMPORT },
    });
    throw new AppError("forbidden", `You don't have permission to import ${r.label}.`);
  }

  private judged({ rows, h, r }: Importer, planned: PlannedRow[]) {
    return planned.flatMap((p) => {
      if (p.kind !== "create" && p.kind !== "update") return [];
      const record = p.before ?? { ...fixedValues(rows.limits(h, r)), ...p.input };
      return { record, input: p.input, creates: !p.before };
    });
  }

  private async show({ h, r }: Importer, planned: PlannedRow[]) {
    const shown = await showRows(
      this.links,
      h,
      r,
      planned.map((p) => ({ ...p, record: p.before && keyOf(r, p.before) })),
    );
    return planned.map((p, i) => ({
      ...(shown[i] as ImportedRow),
      kind: p.kind,
      version: p.before ? String(p.before.$version) : null,
      problems: p.problems,
    }));
  }

  private async propose(
    { h, r }: Importer,
    items: ImportItem[],
    reason: string,
    about: Row & ImportTotals,
  ): Promise<ImportResult> {
    const body = JSON.stringify(items);
    const input = {
      ...about,
      author: authorOf(this.rows, h, r),
      contents: this.store.imports.digestOf(body),
    };
    const title = sayTotals(about);
    return submitRequest(
      this.store,
      h,
      {
        ...{ resource: r.name, record: null, version: null, title, action: IMPORT, input, reason },
        ...{ peer: true, requester: h, agent: null },
      },
      { ...this.event(h, r, reason), kind: "proposed", input: about },
      (tx, id) => this.store.imports.save(tx, id, body),
    );
  }

  private event = (h: Human, r: Resource, reason: string) => ({
    ...{ actor: auditActor(h), resource: r.name, action: IMPORT, reason },
  });

  /** Saves everything or nothing. Each record gets its own entry in the audit log. */
  async execute(
    h: Human,
    r: Resource,
    items: ImportItem[],
    { reason, input, approval }: { reason: string; input: Row; approval?: Job["approval"] },
  ): Promise<ImportResult> {
    const changes = items.map((x) => this.change(h, r, x, reason));
    const sum = totals(items);
    const job = { actor: h, event: this.event(h, r, reason), input, approval };
    const by = approval ? { approvedBy: approval.by.name, approvedById: approval.by.id } : {};
    try {
      return await run(this.store, job, async (base) => {
        await this.checkLinks(h, r, items);
        const operation = base.operation ?? "";
        const saved = await saveAll(this.rows, this.changes, r, items, changes, operation);
        const also = saved.map(({ outcome }, i) => ({
          // Without the request, or its requester would be told about every single record.
          ...{ kind: "succeeded" as const, actor: base.actor, resource: r.name, reason },
          ...{ action: items[i]?.record == null ? "create" : "edit", ...outcome, ...by },
          operation,
        }));
        const result: ImportResult = { status: "done", ...sum };
        return { result, outcome: { detail: `Imported ${sayTotals(sum)}` }, also };
      });
    } catch (e) {
      if (!(e instanceof RowsRefused)) throw e;
      return { status: "refused", problems: e.problems };
    }
  }

  private change(h: Human, r: Resource, x: ImportItem, reason: string): Change {
    const change = { actor: h, resource: r, input: x.input, reason };
    const action = r.allActions.edit;
    if (x.record === null) return { ...change, action: null };
    if (!action || x.version === null) throw notFound();
    return { ...change, key: "edit", action, record: x.record, version: x.version };
  }

  /** Links may point to another database, so they are checked before anything is written. */
  private async checkLinks(h: Human, r: Resource, items: ImportItem[]): Promise<void> {
    const maps = await this.links.of(
      h,
      r,
      items.map((x) => x.input),
    );
    const problems = items.flatMap((x, i) =>
      [...r.linked.keys()]
        .filter((col) => x.input[col] != null && !maps[i]?.[col])
        .map((column) => ({
          ...{ row: x.row, column, message: GONE },
        })),
    );
    if (problems.length) throw new RowsRefused(problems);
  }
}

const itemOf = (r: Resource, p: PlannedRow): ImportItem => ({
  row: p.row,
  record: p.before ? keyOf(r, p.before) : null,
  version: p.before ? String(p.before.$version) : null,
  input: p.input,
});
