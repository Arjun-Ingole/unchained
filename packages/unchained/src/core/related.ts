import { Params } from "../db/dialect.ts";
import type { Row } from "../db/types.ts";
import type { Access } from "./access.ts";
import type { Resource } from "./compile.ts";
import type { Actor } from "./define.ts";
import type { Filters } from "./filters.ts";
import { linkKey } from "./links.ts";
import { whereSql } from "./query.ts";
import { at, type Rows } from "./rows.ts";

/** A list on a record's page with records that are further away than one link. */
export interface RelatedDef {
  /**
   * The way there from this record. Each step is one of its link columns, or a resource that
   * links to where you are: ["workspace_id", "invoices"] are the invoices of its workspace. If a
   * resource has several links there, add the column: "transfers.sender_id".
   */
  path: string[];
  /** Instead of the name of the last resource. */
  label?: string;
  /** What to show next to each title, 3 at most. The default is a status and an amount or date. */
  columns?: string[];
}

/** `out` follows a link of this resource. `in` goes to records of another that link here. */
type Step = { way: "out"; column: string; to: Resource } | InStep;
type InStep = { way: "in"; column: string; to: Resource };
export interface Relation {
  steps: Step[];
  target: Resource;
  label: string;
  columns?: string[];
}

/** A few records lead to the last list. With more than this, it only shows some of them. */
const MAX_BETWEEN = 100;
const MAX_COLUMNS = 3;

export function compileRelated(resources: Map<string, Resource>, r: Resource): Relation[] {
  const fail = (path: string[], why: string): never => {
    throw new Error(`Resource "${r.name}": related ${JSON.stringify(path)}: ${why}`);
  };
  return (r.related ?? []).map(({ path, label, columns }) => {
    let here = r;
    const steps = path.map((name): Step => {
      const from = here;
      const out = from.linked.get(name);
      if (out) {
        here = out;
        return { way: "out", column: name, to: out };
      }
      const [other = "", given] = name.split(".");
      const to =
        resources.get(other) ??
        fail(path, `"${name}" is neither a link of "${from.name}" nor a resource`);
      const links = [...to.linked].filter(([, target]) => target === from).map(([col]) => col);
      const fitting = given ? links.filter((col) => col === given) : links;
      const [column, ...more] = fitting;
      if (!column) return fail(path, `"${name}" doesn't link to "${from.name}"`);
      if (more.length) fail(path, `"${other}" has several links there. Write "${other}.${column}"`);
      here = to;
      return { way: "in", column, to };
    });
    if (!steps.some((s) => s.way === "in") && steps.length < 2) {
      fail(path, "a list needs more than one link, which is shown already");
    }
    for (const name of columns ?? []) {
      const c = here.cols.find((x) => x.name === name);
      if (!c) fail(path, `"${here.name}" has no column "${name}" in columns`);
      if (c?.sensitive) fail(path, `"${name}" is sensitive, so it isn't shown in lists`);
    }
    if ((columns?.length ?? 0) > MAX_COLUMNS)
      fail(path, `only has room for ${MAX_COLUMNS} columns`);
    return { steps, target: here, label: label ?? here.label, ...(columns ? { columns } : {}) };
  });
}

/** Only ways along which someone may read everything. Otherwise a list would say what is there. */
export const canFollow = (access: Access, actor: Actor, { steps }: Relation): boolean =>
  steps.every(({ to }) => access.canRead(actor, to));

/** How to get a list: these filters on its resource. Null if there is nothing in it. */
export interface Way {
  filters: Filters | null;
  /** More records are in between than could be followed. */
  more: boolean;
}

/**
 * Follows a relation from a record the actor may see. Each record in between is read inside their
 * own row scope, and the last list is an ordinary one, so this can't lead to anything they
 * couldn't find themselves.
 */
export async function follow(rows: Rows, actor: Actor, relation: Relation, from: Row, r: Resource) {
  let found: Row[] = [from];
  let more = false;
  let filters: Filters | null = null;
  let here = r;
  for (const [i, { way, column, to }] of relation.steps.entries()) {
    const values = valuesOf(found, way === "out" ? column : linkKey(here).name);
    if (!values.length) return { filters: null, more };
    filters = { [way === "out" ? linkKey(to).name : column]: conditionOn(values) };
    here = to;
    if (i === relation.steps.length - 1) break;
    found = await between(rows, actor, to, filters);
    more ||= found.length > MAX_BETWEEN;
    found = found.slice(0, MAX_BETWEEN);
  }
  return { filters, more } satisfies Way;
}

const valuesOf = (rows: Row[], column: string) => [
  ...new Set(rows.flatMap((row) => (row[column] == null ? [] : String(row[column])))),
];
const conditionOn = ([first, ...more]: string[]) =>
  more.length ? { in: [first as string, ...more] } : (first as string);

async function between(rows: Rows, actor: Actor, r: Resource, filters: Filters): Promise<Row[]> {
  const params = new Params(r.dialect);
  const where = whereSql(rows, actor, r, { filters }, params);
  if (where === null) return [];
  const order = r.keys.map((k) => at(r, k.name)).join(", ");
  const tail = `${where} ORDER BY ${order} LIMIT ${MAX_BETWEEN + 1}`;
  return rows.guard(() => r.conn.read((tx) => rows.select(tx, r, tail, params)));
}

export interface RelatedList {
  resource: string;
  label: string;
  /** Records that link here directly: filter that resource by this column. */
  column?: string;
  columnLabel?: string;
  /** For others, which answer of /api/r/<resource>/<id>/related has the filters. */
  at?: number;
  /** The link it goes through first, whose title says whose records these are. */
  through?: string;
  columns?: string[];
}

/** The lists on a record's page: those of the definition, then whatever else links here. */
export function relatedLists(
  access: Access,
  actor: Actor,
  r: Resource,
  readable: Resource[],
): RelatedList[] {
  const direct = readable.flatMap((other) =>
    [...other.linked]
      .filter(([, target]) => target === r)
      .map(([column]) => ({
        ...{ resource: other.name, label: other.label, column },
        columnLabel: other.all.get(column)?.label ?? column,
      })),
  );
  const chosen = r.relations.flatMap((x, at): RelatedList[] => {
    if (!canFollow(access, actor, x)) return [];
    const [first] = x.steps;
    const about = { label: x.label, ...(x.columns ? { columns: x.columns } : {}) };
    if (x.steps.length === 1) {
      // Only says how to show a list that would be there anyway.
      const same = (d: RelatedList) => d.resource === x.target.name && d.column === first?.column;
      const at = direct.findIndex(same);
      return at < 0 ? [] : direct.splice(at, 1).map((d) => ({ ...d, ...about }));
    }
    const through = first?.way === "out" ? { through: first.column } : {};
    return [{ resource: x.target.name, at, ...through, ...about }];
  });
  return [...chosen, ...direct];
}
