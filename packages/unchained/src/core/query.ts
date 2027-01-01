import type { Params } from "../db/dialect.ts";
import type { Resource } from "./compile.ts";
import { at, conditionSql } from "./conditions.ts";
import type { Actor } from "./define.ts";
import { AppError } from "./errors.ts";
import { type Condition, type Filters, isOperator, OPERATORS_BY_KIND } from "./filters.ts";
import type { Rows } from "./rows.ts";
import type { Column } from "./schema.ts";
import { resolveDate } from "./when.ts";

/** Which records a list, count, chart or export is about. */
export interface Selection {
  search?: string;
  filters?: Filters;
}

const MAX_VALUES = 100;
const MAX_LENGTH = 1000;

/** An exposed column that isn't sensitive. Anything else would leak values by guessing. */
export function open(r: Resource, col: string): Column {
  const c = r.cols.find((x) => x.name === col);
  if (!c || c.sensitive || c.compute)
    throw new AppError("invalid", `Can't filter, sort or group by "${col}".`);
  return c;
}

/** The WHERE for a selection inside the actor's row scope. Null when they may see no rows. */
export function whereSql(
  rows: Rows,
  actor: Actor,
  r: Resource,
  q: Selection,
  params: Params,
): string | null {
  const scope = rows.scope(actor, r, params);
  if (scope === null) return null;
  const where = [scope];
  where.push(...filtersSql(r, q.filters ?? {}, params));
  const term = searchTerm(q);
  if (term && r.search?.length) {
    // Lists are searched like text, because nobody types an item of one exactly.
    const found = r.search.map((name) =>
      r.dialect.contains(at(r, name), { ...open(r, name), kind: "text" }, term, params),
    );
    where.push(`(${found.join(" OR ")})`);
  }
  return where.join(" AND ");
}

/** Each filter as SQL. Throws if one can't be used, such as on a hidden column. */
export const filtersSql = (r: Resource, filters: Filters, params: Params): string[] =>
  Object.entries(filters).flatMap(([col, condition]) =>
    asked(r, open(r, col), typeof condition === "string" ? { is: condition } : condition, params),
  );

export const searchTerm = (q: Selection) => q.search?.trim().slice(0, 200) ?? "";

/** The conditions of one filter, as far as someone may ask for them. */
function asked(r: Resource, c: Column, condition: Condition, params: Params): string[] {
  const text = (raw: unknown) => {
    if (typeof raw !== "string" || raw.length > MAX_LENGTH) {
      throw new AppError("invalid", `The filter on "${c.label}" needs a text value.`);
    }
    if (c.kind !== "date" && c.kind !== "datetime") return raw;
    const date = resolveDate(raw, c.kind);
    // Some databases know words such as "today+7" too, and read them as something else.
    if (/^(?!-?infinity$)\s*[a-z]/i.test(date)) {
      throw new AppError("invalid", `"${raw}" isn't a date for "${c.label}".`);
    }
    return date;
  };
  return Object.entries(condition).map(([op, raw]: [string, unknown]) => {
    if (!isOperator(op) || !Object.hasOwn(OPERATORS_BY_KIND[c.kind], op)) {
      throw new AppError("invalid", `"${op}" can't be used on "${c.label}".`);
    }
    if (op === "empty" || op === "filled") return conditionSql(r, c, op, [], params);
    if (op !== "in") return conditionSql(r, c, op, [text(raw)], params);
    if (!Array.isArray(raw) || !raw.length || raw.length > MAX_VALUES) {
      throw new AppError("invalid", `Choose 1 to ${MAX_VALUES} values for "${c.label}".`);
    }
    return conditionSql(r, c, op, raw.map(text), params);
  });
}
