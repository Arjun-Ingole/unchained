import { ident } from "../db/types.ts";
import type { Resource } from "./compile.ts";
import type { Actor } from "./define.ts";
import { AppError } from "./errors.ts";
import { type Condition, type Filters, isOperator, OPERATORS_BY_KIND } from "./filters.ts";
import type { Rows } from "./rows.ts";
import type { Column } from "./schema.ts";

/** Which records a list, count, chart or export is about. */
export interface Selection {
  search?: string;
  filters?: Filters;
}
export interface Sorting {
  sort?: string;
  dir?: "asc" | "desc";
}

const MAX_VALUES = 100;
const MAX_LENGTH = 1000;
const COMPARE = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;

const likePattern = (term: string) => `%${term.replace(/[\\%_]/g, "\\$&")}%`;

/** An exposed column that isn't sensitive. Anything else would leak values by guessing. */
export function open(r: Resource, col: string): Column {
  const c = r.cols.find((x) => x.name === col);
  if (!c || c.sensitive) throw new AppError("invalid", `Can't filter, sort or group by "${col}".`);
  return c;
}

/** The WHERE for a selection inside the actor's row scope. Null when they may see no rows. */
export function whereSql(
  rows: Rows,
  actor: Actor,
  r: Resource,
  q: Selection,
  params: unknown[],
): string | null {
  const scope = rows.scope(actor, r, params);
  if (scope === null) return null;
  const where = [scope];
  for (const [col, condition] of Object.entries(q.filters ?? {})) {
    const c = open(r, col);
    where.push(
      ...conditionSql(c, typeof condition === "string" ? { is: condition } : condition, params),
    );
  }
  const term = searchTerm(q);
  if (term && r.search?.length) {
    params.push(likePattern(term));
    const n = params.length;
    where.push(`(${r.search.map((c) => `b.${ident(c)}::text ILIKE $${n}`).join(" OR ")})`);
  }
  return where.join(" AND ");
}

export const searchTerm = (q: Selection) => q.search?.trim().slice(0, 200) ?? "";

export function orderSql(r: Resource, q: Sorting): string {
  const sort = q.sort ? open(r, q.sort).name : (r.sort?.column ?? r.pk.name);
  const dir = (q.sort ? q.dir : r.sort?.direction) === "desc" ? "DESC" : "ASC";
  return `ORDER BY b.${ident(sort)} ${dir} NULLS LAST, b.${ident(r.pk.name)}`;
}

function conditionSql(c: Column, condition: Condition, params: unknown[]): string[] {
  const col = `b.${ident(c.name)}`;
  const text = (raw: unknown) => {
    if (typeof raw !== "string" || raw.length > MAX_LENGTH) {
      throw new AppError("invalid", `The filter on "${c.label}" needs a text value.`);
    }
    return raw;
  };
  const bind = (value: string) => {
    params.push(value);
    return `$${params.length}::text`;
  };
  return Object.entries(condition).map(([op, raw]) => {
    if (!isOperator(op) || !Object.hasOwn(OPERATORS_BY_KIND[c.kind], op)) {
      throw new AppError("invalid", `"${op}" can't be used on "${c.label}".`);
    }
    switch (op) {
      case "is":
        return `${col} = ${bind(text(raw))}::${c.pgType}`;
      case "not":
        return `${col} IS DISTINCT FROM ${bind(text(raw))}::${c.pgType}`;
      case "in": {
        if (!Array.isArray(raw) || !raw.length || raw.length > MAX_VALUES) {
          throw new AppError("invalid", `Choose 1 to ${MAX_VALUES} values for "${c.label}".`);
        }
        return `${col} IN (${raw.map((v) => `${bind(text(v))}::${c.pgType}`).join(", ")})`;
      }
      case "contains":
        return `${col}::text ILIKE ${bind(likePattern(text(raw)))}`;
      case "empty":
        return c.kind === "text" ? `COALESCE(${col}::text, '') = ''` : `${col} IS NULL`;
      case "filled":
        return c.kind === "text" ? `COALESCE(${col}::text, '') <> ''` : `${col} IS NOT NULL`;
      default:
        return `${col} ${COMPARE[op]} ${bind(text(raw))}::${c.pgType}`;
    }
  });
}
