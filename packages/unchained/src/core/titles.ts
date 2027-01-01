import type { Row } from "../db/types.ts";
import type { Resource } from "./compile.ts";
import type { ResourceDef } from "./define.ts";
import type { LinkMap } from "./links.ts";
import { openValues } from "./rows.ts";
import type { Column } from "./schema.ts";
import { BETWEEN, words } from "./words.ts";

/** One column, several that are shown after each other, or a function that writes it. */
export type TitleDef =
  | string
  | string[]
  /** `links` has the title of each linked record, or its key if the person may not see that. */
  | ((record: Row, links: Record<string, string>) => string);

type Titled = Pick<ResourceDef, "title">;

/** The columns a title is made from. None for a function. */
export const titleParts = ({ title }: Titled): string[] =>
  typeof title === "function" ? [] : [title].flat();
/** The column that is the title, if it is only one. */
export const titleColumn = (r: Titled): string | null => {
  const [column, ...more] = titleParts(r);
  return column !== undefined && !more.length ? column : null;
};
/** The links whose titles it needs. */
export const titleLinks = (r: Resource): Map<string, Resource> =>
  typeof r.title === "function"
    ? r.linked
    : new Map([...r.linked].filter(([col]) => titleParts(r).includes(col)));

/** The title is the text of one column. The database can search, sort and return it by itself. */
export function plainTitle(r: Resource): string | null {
  const column = titleColumn(r);
  return column !== null && !r.linked.has(column) ? column : null;
}

function partOf(c: Column, value: unknown): string {
  if (value == null || value === "") return "";
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  if (c.kind === "enum" || c.options) {
    return (Object.hasOwn(c.optionLabels ?? {}, text) && c.optionLabels?.[text]) || words(text);
  }
  if (c.kind === "boolean") return text === "true" ? c.label : "";
  return c.kind === "datetime" ? text.slice(0, 10) : text;
}

/** Said once for each resource, not for every record. */
const failed = new WeakSet<Resource>();

/** What to call a record. `links` has what the person may see. Null if there is nothing to say. */
export function titleOf(r: Resource, row: Row, links: LinkMap): string | null {
  const { title } = r;
  if (typeof title === "string") return links[title]?.title ?? textIn(row[title]);
  if (typeof title !== "function") {
    const parts = title.map((name) => {
      if (r.linked.has(name)) return links[name]?.title ?? "";
      const c = r.cols.find((x) => x.name === name);
      return c ? partOf(c, row[name]) : "";
    });
    return parts.filter(Boolean).join(BETWEEN) || null;
  }
  const names = [...r.linked.keys()].map((col) => {
    const key = row[col] == null ? "" : `#${row[col]}`;
    return [col, links[col]?.title ?? key] as const;
  });
  try {
    return textIn(title(openValues(r, row), Object.fromEntries(names)));
  } catch (e) {
    if (!failed.has(r)) console.error(`[unchained] the title of a record in ${r.name} failed:`, e);
    failed.add(r);
    return null;
  }
}
const textIn = (v: unknown): string | null => (v == null || v === "" ? null : String(v));

/** The same for a record that isn't saved yet. A function may need what it doesn't have. */
export const newTitleOf = (r: Resource, input: Row, links: LinkMap): string | null =>
  typeof r.title === "function" ? null : titleOf(r, input, links);
