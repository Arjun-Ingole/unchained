import { z } from "zod";
import type { Dialect } from "../db/dialect.ts";
import type { Db } from "../db/types.ts";
import type { AnyAction, AppDef, Database, ResourceDef } from "./define.ts";
import { checkFillings, fills } from "./fill.ts";
import { type Column, loadColumns } from "./schema.ts";

export type { Column } from "./schema.ts";

/** The permission side of an action: who, with what input, and who has to approve. */
export type Rule = Omit<AnyAction, "run" | "available">;

/** The key that stands for adding a record wherever an action is named. */
export const CREATE = "create";

export interface Resource extends ResourceDef {
  name: string;
  /** The primary. Every read that a change or an approval relies on uses this one. */
  conn: Db;
  /** The replica if there is one. May lag behind, so only for lists, counts and exports. */
  reader: Db;
  /** The syntax of the database this table is in. */
  dialect: Dialect;
  tableSql: string;
  pk: Column;
  /** Exposed columns, primary key first. */
  cols: Column[];
  /** Every column in the table, used to check updates and scopes. */
  all: Map<string, Column>;
  allActions: Record<string, AnyAction>;
  creation?: Rule;
  /** Link columns and the resource each one points to. */
  linked: Map<string, Resource>;
}
export interface App extends Omit<AppDef, "resources"> {
  resources: Map<string, Resource>;
}

type Fail = (message: string) => never;

function formSchema(cols: Column[], creating: boolean): z.ZodObject {
  const shape: Record<string, z.ZodType> = {};
  for (const c of cols) {
    let t: z.ZodType;
    if (c.kind === "enum") t = z.enum(c.options as [string, ...string[]]);
    else if (c.kind === "boolean") t = z.boolean();
    else if (c.kind === "date") t = z.iso.date();
    else if (c.kind === "datetime") t = z.iso.datetime({ offset: true, local: true });
    // Numbers stay strings so bigint and numeric keep their full precision.
    else if (c.kind === "number") t = z.string().regex(/^-?\d+(\.\d+)?$/, "Enter a number");
    else if (c.kind === "json") t = z.json();
    else if (creating && c.required) t = z.string().min(1, "Required").max(10_000);
    else t = z.string().max(10_000);
    if (c.nullable) t = t.nullable();
    shape[c.name] = (creating && c.required ? t : t.optional()).describe(c.label);
  }
  const schema = z.strictObject(shape);
  if (creating) return schema;
  return schema.refine(
    (v) => Object.keys(v).length > 0,
    "Change at least one field",
  ) as z.ZodObject;
}

const connections = (db: Database) =>
  "primary" in db ? { conn: db.primary, reader: db.replica } : { conn: db, reader: db };

/** Checks the definition against the real database, so mistakes fail at startup, not in use. */
export async function compile(def: AppDef): Promise<App> {
  const list = await Promise.all(
    Object.entries(def.resources).map(([name, r]) => compileResource(def, name, r)),
  );
  const resources = new Map(list.map((r) => [r.name, r]));
  for (const r of list) connectLinks(resources, r);
  return { ...def, resources };
}

const failer =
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
  const all = await loadColumns(conn, path, r.sensitive);
  if (!all.size) fail(`table ${r.table} does not exist`);
  if (reader !== conn && !(await loadColumns(reader, path)).size) {
    fail(`table ${r.table} does not exist on the replica`);
  }

  const need = (col: string) => all.get(col) ?? fail(`column "${col}" does not exist`);
  const pkName = r.primaryKey ?? [...all.values()].find((c) => c.primary)?.name;
  const pk = need(pkName ?? fail("has no single-column primary key; set primaryKey"));
  const cols = [...new Set([pk.name, r.title, ...r.columns])].map(need);
  for (const c of Object.keys(r.sensitive ?? {})) need(c);
  for (const c of [r.title, pk.name, r.sort?.column ?? pk.name, ...(r.search ?? [])]) {
    // Searching or sorting a masked column would reveal it one guess at a time.
    if (need(c).sensitive) fail(`sensitive column "${c}" can't be a title, key, search or sort`);
  }

  const listed = (col: string) => col === pk.name || r.columns.includes(col);
  for (const c of [r.title, r.sort?.column ?? pk.name, ...(r.search ?? [])]) {
    // Searching an unlisted column would reveal it too, and a title is shown to everyone.
    if (!listed(c))
      fail(`column "${c}" is used for the title, search or sort, so list it in columns`);
  }

  checkFillings(r, [pk.name], need, fail);
  const allActions = compileActions(r, pk, need, fail);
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
    const namesKey = !r.create || r.create.fields.includes(pk.name) || fills(r, pk.name);
    const reason = await conn.read((tx) => dialect.refuses(tx, path, pk.name, namesKey));
    if (reason) fail(reason);
  }
  if (r.export && !r.export.access.length) fail("export has no roles in access");
  return {
    ...r,
    ...{ name, conn, reader, dialect, tableSql, pk, cols, all, allActions, linked: new Map() },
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
    const blind = a.access.filter((role) => !r.sensitive?.[field]?.includes(role));
    if (blind.length) {
      fail(
        `"${key}" lets ${blind.join(", ")} change "${field}" without being allowed to see it. By trying values they could find out what it is. Add them to sensitive.${field}, or remove them from access`,
      );
    }
  }
}

function compileActions(
  r: ResourceDef,
  pk: Column,
  need: (col: string) => Column,
  fail: Fail,
): Record<string, AnyAction> {
  const allActions: Record<string, AnyAction> = {};
  if (r.edit) {
    const fields = r.edit.fields.map(need);
    if (fields.some((f) => f.name === pk.name)) fail("the primary key can't be edited");
    for (const f of fields) if (f.generated) fail(`column "${f.name}" is set by the database`);
    allActions.edit = {
      label: "Edit",
      description: `Edit ${fields.map((f) => f.label.toLowerCase()).join(", ")}.`,
      ...r.edit,
      input: formSchema(fields, false),
      run: async ({ input, update }) => update(input),
    };
  }
  for (const [key, a] of Object.entries(r.actions ?? {})) {
    if (["edit", "archive", CREATE].includes(key) || !/^[a-z][a-z0-9_]*$/.test(key)) {
      fail(`invalid action name "${key}"`);
    }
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
  for (const f of fields) if (f.generated) fail(`column "${f.name}" is set by the database`);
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

function connectLinks(resources: Map<string, Resource>, r: Resource): void {
  const fail: Fail = failer(r.name);
  for (const [col, to] of Object.entries(r.links ?? {})) {
    const c = r.cols.find((x) => x.name === col) ?? fail(`link "${col}" isn't in columns`);
    // A linked title would say what the masked key is.
    if (c.sensitive) fail(`sensitive column "${col}" can't be a link`);
    const target = resources.get(to) ?? fail(`link "${col}" points to unknown resource "${to}"`);
    if (r.dialect.keyType(c) !== target.dialect.keyType(target.pk)) {
      fail(`link "${col}" is ${c.type}, but the key of "${to}" is ${target.pk.type}`);
    }
    r.linked.set(col, target);
  }
}
