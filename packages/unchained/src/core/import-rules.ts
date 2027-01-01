import type { Row } from "../db/types.ts";
import type { Access } from "./access.ts";
import type { Resource, Rule } from "./compile.ts";
import type { Human, ResourceDef, Role } from "./define.ts";
import { AppError, notFound } from "./errors.ts";
import { needsPeer } from "./input.ts";

/** More than this is refused before anything is read. All of them are saved together. */
export const MAX_IMPORT = 5_000;

export const MODES = ["create", "update", "both"] as const;
/** Only add records, only change existing ones, or whichever fits each row. */
export type ImportMode = (typeof MODES)[number];

type Approver = { by: Role[] } | undefined;

/** One person has to be able to approve a whole file, whichever rule asks for it. */
const common = (rules: Approver[]): Role[] => {
  const [first, ...rest] = rules.filter((a) => a !== undefined);
  return first?.by.filter((role) => rest.every((a) => a.by.includes(role))) ?? [];
};

export function checkImport(r: ResourceDef, fail: (message: string) => never): void {
  if (!r.import?.access.length) fail("import has no roles in access");
  if (!r.create && !r.edit) fail("import needs create or edit, because it follows their rules");
  if (r.import?.approval && !r.import.approval.by.length) fail("import has no approver roles");
  const asks = r.import?.approval ?? r.create?.approval ?? r.edit?.approval;
  if (asks && !approversOf(r).length) {
    fail(
      "import, create and edit need approval from different roles. Name one role in all of them, so someone can approve a whole file",
    );
  }
}

/** What this person may do with a file here. */
export interface ImportRights {
  create: Rule | null;
  edit: Rule | null;
}

export function rightsOf(access: Access, h: Human, r: Resource): ImportRights | null {
  // Typed as a person, but this is what keeps agents out, so don't rely on that.
  if (h.kind !== "human" || !access.canImport(h, r)) return null;
  const { creation, allActions } = r;
  const rights = {
    create: creation && access.canAct(h, r, creation) ? creation : null,
    edit: allActions.edit && access.canAct(h, r, allActions.edit) ? allActions.edit : null,
  };
  return rights.create || rights.edit ? rights : null;
}

/** The rule a row falls under, or an error if this person may not do that. */
export function ruleFor(rights: ImportRights, creates: boolean): Rule {
  const rule = creates ? rights.create : rights.edit;
  if (rule) return rule;
  throw new AppError("forbidden", `You can't ${creates ? "add" : "change"} records here.`);
}

export interface Judged {
  /** The record as it is, or the values of the new one. */
  record: Row;
  input: Row;
  creates: boolean;
}

/** Whether someone else has to approve these changes first. One that needs it is enough. */
export function needsApproval(r: Resource, changes: Judged[]): boolean {
  const approval = r.import?.approval;
  const own = approval && { label: "Import", description: "", access: [], approval };
  return changes.some((c) => {
    const rule = c.creates ? r.creation : r.allActions.edit;
    return [own, rule].some((a) => a && needsPeer(a, c.record, c.input));
  });
}

/** The roles that may approve a file: those that every rule about it agrees on. */
export const approversOf = (r: ResourceDef): Role[] =>
  common([r.import?.approval, r.create?.approval, r.edit?.approval]);

/** Whether someone has to confirm who they are before importing or approving this. */
export const mfaRule = (r: Resource, rights: ImportRights) => ({
  label: "Import",
  mfa: !!(r.import?.mfa || rights.create?.mfa || rights.edit?.mfa),
});

/** Rows come as text. An empty cell is null and means "nothing said about this". */
export interface ImportRow {
  /** The number people see in a spreadsheet. */
  row: number;
  values: (string | null)[];
  /** The version of the record this row was checked against, null if it was going to be new. */
  version?: string | null | undefined;
}
export interface ImportFile {
  mode: ImportMode;
  /** The column that says which record a row is about. */
  key: string | null;
  columns: string[];
  rows: ImportRow[];
}

export function checkFile(r: Resource, rights: ImportRights, f: ImportFile): void {
  const invalid = (message: string) => new AppError("invalid", message);
  if (!f.rows.length) throw invalid("There are no rows to import.");
  if (f.rows.length > MAX_IMPORT) {
    throw invalid(`A file can have ${MAX_IMPORT.toLocaleString("en-US")} rows at most. Split it.`);
  }
  if (new Set(f.columns).size < f.columns.length) throw invalid("A column was chosen twice.");
  if (f.rows.some((x) => x.values.length !== f.columns.length)) {
    throw invalid("A row has more or fewer values than there are columns.");
  }
  if (new Set(f.rows.map((x) => x.row)).size < f.rows.length) throw invalid("Two rows are one.");
  if (f.mode !== "update") ruleFor(rights, true);
  if (f.mode !== "create") ruleFor(rights, false);
  if (f.mode !== "create" && !f.key) throw invalid("Choose the column that tells records apart.");
  if (f.key && !f.columns.includes(f.key))
    throw invalid("The column to match by isn't in the file.");
  if (f.key && !keysOf(r).includes(f.key))
    throw invalid("Records can't be matched by that column.");
  const usable = fieldsOf(r, f.mode, rights);
  for (const c of f.columns) if (c !== f.key && !usable.has(c)) throw notFound();
}

/** Columns that can tell which record a row is about. */
export const keysOf = (r: Resource): string[] =>
  r.cols
    .filter((c) => !c.sensitive && !r.linked.has(c.name) && /^(text|number)$/.test(c.kind))
    .map((c) => c.name);

/** The columns a file may fill in. */
export const fieldsOf = (r: Resource, mode: ImportMode, rights: ImportRights): Set<string> =>
  new Set([
    ...(mode !== "update" && rights.create ? (r.create?.fields ?? []) : []),
    ...(mode !== "create" && rights.edit ? (r.edit?.fields ?? []) : []),
  ]);
