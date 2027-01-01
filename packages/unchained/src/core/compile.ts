import type { z } from "zod";
import type { Dialect } from "../db/dialect.ts";
import type { Db } from "../db/types.ts";
import { checkTargets, type Identity, identityOf } from "./call-target.ts";
import { computedColumns } from "./computed.ts";
import { connectLinks } from "./connect.ts";
import type { AnyAction, AppDef, CallOptions, Database, ResourceDef } from "./define.ts";
import { checkDisplay, checkImageHosts, describeColumn } from "./display.ts";
import { checkFillings, fills } from "./fill.ts";
import { formSchema } from "./forms.ts";
import { checkImport } from "./import-rules.ts";
import { compileRelated, type Relation } from "./related.ts";
import { type Column, loadTable } from "./schema.ts";
import { MAX_SECONDS } from "./service-calls.ts";
import { titleParts } from "./titles.ts";
import { inSentence } from "./words.ts";

export type { Column } from "./schema.ts";

/** The permission side of an action: who, with what input, and who has to approve. */
export type Rule = Omit<AnyAction, "run" | "call" | "available">;

/** The key that stands for adding a record wherever an action is named. */
export const CREATE = "create";
/** The same for adding and changing records from a file. */
export const IMPORT = "import";

export interface Resource extends ResourceDef {
  name: string;
  /** The primary. Every read that a change or an approval relies on uses this one. */
  conn: Db;
  /** The replica if there is one. May lag behind, so only for lists, counts and exports. */
  reader: Db;
  /** The syntax of the database this table is in. */
  dialect: Dialect;
  tableSql: string;
  /** The key's columns, in its order. */
  keys: [Column, ...Column[]];
  /** The row itself, which another resource may show too. */
  identity: Identity;
  /** Exposed columns, primary key first. */
  cols: Column[];
  /** Every column in the table, used to check updates and scopes. */
  all: Map<string, Column>;
  allActions: Record<string, AnyAction>;
  creation?: Rule;
  /** Link columns and the resource each one points to. */
  linked: Map<string, Resource>;
  relations: Relation[];
  /** For actions with `links` of their own: those and the resource's, by that definition. */
  inputLinks: Map<Record<string, string>, Map<string, Resource>>;
}
export interface App extends Omit<AppDef, "resources"> {
  resources: Map<string, Resource>;
}

export type Fail = (message: string) => never;

const connections = (db: Database) =>
  "primary" in db ? { conn: db.primary, reader: db.replica } : { conn: db, reader: db };

/** Checks the definition against the real database, so mistakes fail at startup, not in use. */
export async function compile(def: AppDef): Promise<App> {
  checkImageHosts(def.imageHosts);
  const list = await Promise.all(
    Object.entries(def.resources).map(([name, r]) => compileResource(def, name, r)),
  );
  const resources = new Map(list.map((r) => [r.name, r]));
  for (const r of list) connectLinks(resources, r);
  for (const r of list) r.relations = compileRelated(resources, r);
  checkTargets(list);
  return { ...def, resources };
}

export const failer =
  (name: string): Fail =>
  (message) => {
    throw new Error(`Resource "${name}": ${message}`);
  };

async function compileResource(def: AppDef, name: string, r: ResourceDef): Promise<Resource> {
  const fail: Fail = failer(name);
  if (!/^[a-z][a-z0-9_]*$/.test(name)) fail("names must be lower_snake_case");
  const database = def.databases[r.db ?? "main"] ?? fail(`unknown database "${r.db ?? "main"}"`);
  const { conn, reader } = connections(database);
  const { dialect } = conn;
  if (reader.dialect !== dialect) fail("its replica is another kind of database");
  const path = r.table.split(".");
  const tableSql = path.map(dialect.ident).join(".");
  const table = (await loadTable(conn, path, r)) ?? fail(`table ${r.table} does not exist`);
  const { columns: all, isView } = table;
  if (reader !== conn && !(await loadTable(reader, path))) {
    fail(`table ${r.table} does not exist on the replica`);
  }

  const computed = await computedColumns(r, conn, tableSql, all, fail);
  for (const [name, c] of computed) computed.set(name, describeColumn(c, r));
  const need = (col: string) =>
    all.get(col) ?? computed.get(col) ?? fail(`column "${col}" does not exist`);
  const key = r.primaryKey === undefined ? table.primaryKey : [r.primaryKey].flat();
  const [pk, ...others] = key.map(need);
  if (!pk) return fail("has no primary key; set primaryKey to what tells its records apart");
  const keys: Resource["keys"] = [pk, ...others];
  const isKey = (col: string) => keys.some((k) => k.name === col);
  if (key.some((k) => computed.has(k))) fail("its key can't be computed");
  if (Array.isArray(r.title) && !r.title.length) fail("title needs at least one column");
  const cols = [...new Set([...key, ...titleParts(r), ...r.columns])].map(need);
  // The first is where a record keeps its version, and JavaScript treats the second differently.
  for (const c of cols) {
    if (/^(\$version|__proto__)$/.test(c.name)) fail(`column "${c.name}" can't be listed`);
  }
  for (const c of Object.keys(r.sensitive ?? {})) need(c);
  for (const c of [...titleParts(r), ...key, r.sort?.column ?? pk.name, ...(r.search ?? [])]) {
    // Searching or sorting a masked column would reveal it one guess at a time.
    if (need(c).sensitive) fail(`sensitive column "${c}" can't be a title, key, search or sort`);
    if (need(c).compute) fail(`"${c}" needs sql to be a title, search or sort, not a value`);
  }

  const listed = (col: string) => isKey(col) || r.columns.includes(col);
  for (const c of [...titleParts(r), r.sort?.column ?? pk.name, ...(r.search ?? [])]) {
    // Searching an unlisted column would reveal it too, and a title is shown to everyone.
    if (!listed(c))
      fail(`column "${c}" is used for the title, search or sort, so list it in columns`);
  }

  checkDisplay(r, need, fail);
  checkFillings(r, keys, need, fail);
  const allActions = compileActions(r, isKey, need, fail);
  const creation = r.create && compileCreate(r, r.create, all, need, fail);
  for (const [key, a] of Object.entries({ ...allActions, ...(creation && { create: creation }) })) {
    if (!a.access.length) fail(`action "${key}" has no roles in access`);
    if (a.approval && !a.approval.by.length) fail(`action "${key}" has no approver roles`);
    for (const field of a.masked ?? []) {
      if (!Object.hasOwn(a.input?.shape ?? {}, field)) {
        fail(`masked field "${field}" isn't in the input of "${key}"`);
      }
      if (cols.some((c) => c.name === field && !c.sensitive)) {
        // The title of a request, the record and its history would all show it.
        fail(`"${key}" masks "${field}", a column everyone can see. Make the column sensitive`);
      }
    }
    if (key !== CREATE) checkBlindEdits(r, key, a, fail);
    if (a.agents !== "propose") continue;
    for (const [field, schema] of Object.entries<z.ZodType>(a.input?.shape ?? {})) {
      const hidden = all.get(field)?.sensitive || a.masked?.includes(field);
      if (hidden && !schema.safeParse(undefined).success) {
        fail(`agents can't use "${key}", because "${field}" is required and sensitive`);
      }
    }
  }
  if (creation || Object.keys(allActions).length) {
    const named = (col: string) => !r.create || r.create.fields.includes(col) || fills(r, col);
    const unnamed = key.filter((k) => !named(k));
    const reason = await conn.read((tx) => dialect.refuses(tx, path, unnamed));
    if (reason) fail(reason);
    if (isView) fail("is a view, which can only be read. Leave out its actions");
  }
  if (r.export && !r.export.access.length) fail("export has no roles in access");
  if (r.import) checkImport(r, fail);
  return {
    ...r,
    ...{ name, conn, reader, dialect, tableSql, keys, cols, all, allActions },
    ...{ identity: identityOf(def, conn, table, keys), linked: new Map(), relations: [] },
    inputLinks: new Map(),
    ...(creation ? { creation } : {}),
  };
}

/**
 * Someone who can write a sensitive column but not see it can still find out what it was: they try
 * values until the record's version is back to what it was, or its history shows no change.
 * Creating is fine, because there is nothing to find out about a record that is new.
 */
function checkBlindEdits(r: ResourceDef, key: string, a: Rule, fail: Fail): void {
  for (const field of Object.keys(a.input?.shape ?? {})) {
    if (!r.sensitive || !Object.hasOwn(r.sensitive, field)) continue;
    const only = key === "edit" ? (r.edit?.only ?? {}) : {};
    const writers = (Object.hasOwn(only, field) && only[field]) || a.access;
    const blind = writers.filter((role) => !r.sensitive?.[field]?.includes(role));
    if (blind.length) {
      fail(
        `"${key}" lets ${blind.join(", ")} change "${field}" without being allowed to see it. By trying values they could find out what it is. Add them to sensitive.${field}, or remove them from access`,
      );
    }
  }
}

function checkWritable(fields: Column[], fail: Fail): void {
  for (const f of fields) {
    if (f.compute || f.expression) fail(`"${f.name}" is computed, so it can't be changed`);
    if (f.generated) fail(`column "${f.name}" is set by the database`);
    if (f.kind === "list" && !f.items) fail(`"${f.name}" is a ${f.type}, which can only be shown`);
  }
}

export function checkCall({ seconds = 1, retryHours = 1 }: CallOptions, fail: Fail): void {
  if (!(seconds > 0 && seconds <= MAX_SECONDS)) fail(`call.seconds can be ${MAX_SECONDS} at most`);
  if (!(retryHours > 0)) fail("call.retryHours has to be more than 0");
}

function compileActions(
  r: ResourceDef,
  isKey: (col: string) => boolean,
  need: (col: string) => Column,
  fail: Fail,
): Record<string, AnyAction> {
  const allActions: Record<string, AnyAction> = {};
  if (r.edit) {
    const fields = r.edit.fields.map(need);
    if (fields.some((f) => isKey(f.name))) fail("the primary key can't be edited");
    checkWritable(fields, fail);
    for (const [name, roles] of Object.entries(r.edit.only ?? {})) {
      if (!r.edit.fields.includes(name)) fail(`edit.only has "${name}", which isn't in its fields`);
      if (!roles.length) fail(`edit.only.${name} has no roles`);
    }
    allActions.edit = {
      label: "Edit",
      description: `Edit ${fields.map((f) => inSentence(f.label)).join(", ")}.`,
      ...r.edit,
      input: formSchema(fields, false),
      run: async ({ input, update }) => update(input),
    };
  }
  for (const [key, a] of Object.entries(r.actions ?? {})) {
    if (["edit", "archive", CREATE, IMPORT].includes(key) || !/^[a-z][a-z0-9_]*$/.test(key)) {
      fail(`invalid action name "${key}"`);
    }
    if (!a.run && !a.call) fail(`action "${key}" has neither run nor call`);
    if (a.call) checkCall(a.call, (problem) => fail(`action "${key}": ${problem}`));
    allActions[key] = a;
  }
  if (r.archive) {
    const { set, ...rest } = r.archive;
    for (const c of Object.keys(set)) need(c);
    allActions.archive = {
      label: "Archive",
      description: "Hide this record from day-to-day use. It can be restored; nothing is deleted.",
      danger: true,
      ...rest,
      available: (rec) => Object.entries(set).some(([k, v]) => k in rec && rec[k] !== v),
      run: async ({ update }) => update(set),
    };
  }
  return allActions;
}

function compileCreate(
  r: ResourceDef,
  create: NonNullable<ResourceDef["create"]>,
  all: Map<string, Column>,
  need: (col: string) => Column,
  fail: Fail,
): Rule {
  const fields = create.fields.map(need);
  checkWritable(fields, fail);
  for (const c of all.values()) {
    if (!c.required || fields.includes(c) || fills(r, c.name)) continue;
    fail(
      `create needs "${c.name}": it is required and has no default. Add it to fields or defaults`,
    );
  }
  // Left empty, a field with a default gets that.
  const asked = fields.map((f) => (fills(r, f.name) ? { ...f, required: false } : f));
  return {
    label: "Create",
    description: `Add a record to ${r.label}.`,
    ...create,
    input: formSchema(asked, true),
  };
}
