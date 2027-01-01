import type { AuditEntry, AuditFilter } from "../store/audit.ts";
import { auditActor } from "../store/audit.ts";
import type { Store } from "../store/index.ts";
import type { Access } from "./access.ts";
import type { Human } from "./define.ts";
import { AppError } from "./errors.ts";
import { csvLine } from "./export.ts";
import { parseReason } from "./input.ts";

export type AuditFormat = "csv" | "jsonl";
const PAGE = 1000;
const COLUMNS = [
  ...["seq", "at", "kind", "person", "agent", "about", "resource", "record", "action", "reason"],
  ...["approvedBy", "changes", "input", "detail", "request", "operation"],
];

const toRow = (e: AuditEntry): unknown[] => [
  ...[e.seq, e.at, e.kind, e.actor.owner ?? e.actor.name],
  ...[e.actor.kind === "agent" ? e.actor.name : "", e.subject?.name, e.resource, e.record],
  ...[e.action, e.reason, e.approvedBy, e.changes, e.input, e.detail, e.proposal, e.operation],
];

/**
 * The matching entries, oldest first. Streams, so the size of the log doesn't matter, and stops
 * at the entry that records this export, so entries added meanwhile can't keep it going.
 */
export async function exportAudit(
  access: Access,
  store: Store,
  h: Human,
  filter: AuditFilter,
  options: { format: AuditFormat; reason?: unknown },
): Promise<ReadableStream<Uint8Array>> {
  const actor = auditActor(h);
  if (!access.isAuditor(h)) {
    await store.audit.write({ kind: "denied", actor, action: "export", detail: "Audit log" });
    throw new AppError("forbidden", "Only auditors can export the audit log.");
  }
  const reason = parseReason(options.reason);
  const end = await store.audit.checkpoint();
  const input = { format: options.format, ...filter };
  const detail = "Exported the audit log";
  await store.audit.write({ kind: "exported", actor, action: "export", reason, input, detail });

  const csv = options.format === "csv";
  const line = (e: AuditEntry) => (csv ? csvLine(toRow(e)) : `${JSON.stringify(e)}\n`);
  const encoder = new TextEncoder();
  let after = 0;
  return new ReadableStream({
    start(stream) {
      // The byte order mark makes Excel read the file as UTF-8.
      if (csv) stream.enqueue(encoder.encode(`\uFEFF${csvLine(COLUMNS)}`));
    },
    async pull(stream) {
      const before = (end?.seq ?? 0) + 1;
      const page = await store.audit.list({ ...filter, after, before, limit: PAGE });
      const last = page.at(-1);
      if (!last) return stream.close();
      after = last.seq;
      stream.enqueue(encoder.encode(page.map(line).join("")));
    },
  });
}
