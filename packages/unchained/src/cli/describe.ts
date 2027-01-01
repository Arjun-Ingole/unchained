import type { ColumnInfo, TableInfo } from "../db/inspect.ts";
import type { Limits, Source } from "./connect.ts";
import { type Fills, findFills } from "./fills.ts";
import { findFormats } from "./formats.ts";
import { type Names, words } from "./names.ts";
import type { Value } from "./print.ts";
import { sensitivityIn } from "./sensitive.ts";
import { keyOf, pointsTo, unusable } from "./tables.ts";

/** Longer definitions stop being readable. The rest can be added by hand. */
const MAX_COLUMNS = 30;
const MAX_SEARCH = 4;
/** Above this, sorting by a column without an index is too slow to open a list with. */
const MANY_ROWS = 1_000_000;

export type Archive =
  { how: "set"; column: string; value: string | boolean } | { how: "date"; column: string };

/** Everything a definition file says about a table. */
export interface Draft {
  names: Names;
  table: TableInfo;
  title: string;
  columns: string[];
  secrets: string[];
  /** Columns of a type that can't be shown, such as files. */
  binary: string[];
  /** How many more columns there are than we list. */
  unlisted: number;
  links: Record<string, string>;
  search: string[];
  sort: { column: string; direction: "asc" | "desc" };
  large: boolean;
  personal: string[];
  /** How to show columns, by name. */
  display: Record<string, Value>;
  write: Write | null;
}
export interface Write {
  /** Why the database can't change this table safely. Then there is nothing else here. */
  refused: string | null;
  create: string[] | null;
  /** Why records can't be added, when the database is the reason. */
  notCreated: string | null;
  /** Required columns that stop records from being added, because a person can't fill them in. */
  blocked: string[];
  edit: string[];
  archive: Archive | null;
  /** Null when nothing can be changed. */
  fills: Fills | null;
}
export interface Target {
  key: string;
  table: TableInfo;
}

const BINARY =
  /bytea|blob|binary|tsvector|tsquery|vector|^geo|^point|^(multi)?(line|point|polygon)|raster|image/i;
/** In SQLite a column doesn't need a type. */
const isText = (c: ColumnInfo) =>
  /char|text|string|clob|^$/i.test(c.type) && !c.type.endsWith("[]");
const named = (c: ColumnInfo) => words(c.name).join(" ");
const isLong = (c: ColumnInfo) =>
  /(^| )(description|body|content|notes?|comments?|message|url|address|bio|html|markdown|path)$/.test(
    named(c),
  );
const CREATED =
  /^(created|inserted|added|date created|creation|registered|placed|ordered)( (at|on|date|time|datetime))?$/;
const TOUCHED =
  /^(updated|modified|last modified|changed|deleted|archived|discarded)( (at|on|date|time))?$/;

/** From the best name for a record's title to the worst that is still readable. */
const TITLES = [
  /^((full|display|legal|trading) )?name$/,
  /^(title|subject|label|headline|summary)$/,
  /(^| )(name|nm|title)$/,
  /(^| )(number|no|nr|num|reference|ref|code|sku)$/,
  /^(user ?name|login|handle|slug|identifier)$/,
  /(^| )e ?mail( address)?$/,
];

/** Codes and numbers that many records share, or that say nothing about which one this is. */
const SHARED =
  /(^| )(phone|mobile|fax|postal|post|zip|country|currency|language|area|region|version|first|middle|file)( |$)/;

function chooseTitle(t: TableInfo, usable: ColumnInfo[], keys: string[]): string {
  // What joins two tables is called after the first. People see the title behind a linked key.
  if (keys.length > 1) return keys[0] as string;
  const rest = usable.filter((c) => !keys.includes(c.name) && isText(c) && !SHARED.test(named(c)));
  const own = words(t.name);
  // Of a first and a last name, the last says more.
  const last = rest.find((c) => /^(last|family|sur) ?name$/.test(named(c)));
  if (last && !rest.some((c) => TITLES[0]?.test(named(c)))) return last.name;
  for (const pattern of TITLES) {
    const fits = rest.filter((c) => pattern.test(named(c)));
    const best = fits.find((c) => own.some((w) => w.startsWith(words(c.name)[0] as string)));
    const found = best ?? fits[0];
    if (found) return found.name;
  }
  return rest.find((c) => !c.nullable && !isLong(c))?.name ?? (keys[0] as string);
}

/** Where a column belongs in a list: what identifies and describes a record comes first. */
function place(c: ColumnInfo, d: { title: string; links: object; personal: string[] }): number {
  if (c.name === d.title) return 0;
  if (Object.hasOwn(d.links, c.name) || c.kind === "enum") return 1;
  if (c.kind === "json") return 6;
  if (TOUCHED.test(named(c))) return 5;
  if (isLong(c) || d.personal.includes(c.name)) return 4;
  return CREATED.test(named(c)) ? 3 : 2;
}

function findLinks(
  t: TableInfo,
  usable: ColumnInfo[],
  targets: Target[],
  keyType: Source["keyType"],
): Record<string, string> {
  const links = usable.flatMap((c) => {
    for (const f of t.foreignKeys) {
      if (f.columns.length !== 1 || f.columns[0] !== c.name) continue;
      const to = targets.find((x) => pointsTo(f, t, x.table));
      const [only, ...more] = to?.table.primaryKey ?? [];
      const key = more.length ? undefined : to?.table.columns.find((x) => x.name === only);
      if (!to || !key || f.references[0] !== key.name || keyType(c) !== keyType(key)) continue;
      return [[c.name, to.key]];
    }
    return [];
  });
  return Object.fromEntries(links);
}

const ARCHIVED = /^(archived|inactive|deactivated|disabled|deleted)$/i;

function findArchive(usable: ColumnInfo[]): Archive | null {
  const writable = usable.filter((c) => !c.generated);
  const at = writable.find(
    (c) =>
      c.kind === "datetime" &&
      c.nullable &&
      /^(soft )?(deleted|archived|discarded|deactivated) (at|on|date)$/.test(named(c)),
  );
  if (at) return { how: "date", column: at.name };
  const flag = (pattern: RegExp) =>
    writable.find((c) => c.kind === "boolean" && pattern.test(named(c)));
  const gone = flag(/^(is )?(archived|deleted|discarded|inactive)$/);
  if (gone) return { how: "set", column: gone.name, value: true };
  for (const c of writable) {
    if (!/(^| )(status|state)$/.test(named(c))) continue;
    const value = c.options?.find((o) => ARCHIVED.test(o));
    if (value) return { how: "set", column: c.name, value };
  }
  const active = flag(/^(is )?(active|enabled)$/);
  return active ? { how: "set", column: active.name, value: false } : null;
}

/** Times the app behind the database fills in, so a person shouldn't have to. */
const automatic = (c: ColumnInfo) =>
  (c.kind === "datetime" || c.kind === "date") &&
  (CREATED.test(named(c)) || TOUCHED.test(named(c)));

function findWrites(
  d: Omit<Draft, "write">,
  listed: ColumnInfo[],
  limits: Limits | undefined,
): Write {
  const none = { refused: null, create: null, notCreated: null, blocked: [], edit: [] };
  const refused = d.table.view ? "this is a view" : limits?.change;
  if (refused) return { ...none, refused, archive: null, fills: null };
  const fills = findFills(d.table);
  const filled = (c: ColumnInfo) => c.name in fills.defaults || c.name in fills.touch;
  const key = d.table.primaryKey;
  const required = d.table.columns.filter(
    (c) => !c.nullable && !c.hasDefault && !c.generated && !filled(c),
  );
  const byHand = (c: ColumnInfo) =>
    !c.generated &&
    !automatic(c) &&
    !filled(c) &&
    c.kind !== "json" &&
    (c.kind !== "list" || !!c.items) &&
    // A link is picked from a list, whatever its key looks like.
    (isText(c) || c.kind !== "text" || c.type === "uuid" || Object.hasOwn(d.links, c.name));
  const archive = findArchive(listed);
  // A key made of other tables' keys, or a code that people choose, has to be typed.
  const typedKey = d.table.columns.filter((c) => required.includes(c) && key.includes(c.name));
  const usable = (c: ColumnInfo) =>
    byHand(c) && (isText(c) || !key.includes(c.name) || key.length > 1);
  const blocked = required
    .filter((c) => !(listed.includes(c) || typedKey.includes(c)) || !usable(c))
    .map((c) => c.name);
  const fields = listed.filter((c) => byHand(c) && !key.includes(c.name));
  const edit = fields.filter((c) => !d.personal.includes(c.name));
  // Nobody adds a record that is archived from the start.
  const create = [...typedKey.filter(usable), ...fields].filter(
    (c) => c.kind !== "boolean" || c.name !== archive?.column,
  );
  const keyKnown = key.every((k) => k in fills.defaults || create.some((c) => c.name === k));
  const notCreated = keyKnown ? null : (limits?.create ?? null);
  return {
    refused: null,
    create: blocked.length || notCreated || !create.length ? null : create.map((c) => c.name),
    notCreated,
    blocked,
    edit: edit.map((c) => c.name),
    archive,
    fills,
  };
}

/** Decides what a table's definition should say. `targets` are the tables it may link to. */
export function describe(
  table: TableInfo,
  names: Names,
  targets: Target[],
  source: Pick<Source, "keyType" | "limits">,
  write: boolean,
): Draft {
  const keys = keyOf(table);
  const pk = keys[0] as string;
  const secrets = table.columns.filter((c) => sensitivityIn(table, c) === "secret");
  const readable = table.columns.filter((c) => !secrets.includes(c) && !unusable(c));
  const personal = readable
    .filter((c) => sensitivityIn(table, c) === "personal")
    .map((c) => c.name);
  const isOpen = (c: ColumnInfo) => !personal.includes(c.name);
  const links = findLinks(table, readable.filter(isOpen), targets, source.keyType);
  // Keys can be binary, as UUIDs often are in MySQL. People see the title of what they link to.
  const binary = readable.filter(
    (c) => BINARY.test(c.type) && !keys.includes(c.name) && !Object.hasOwn(links, c.name),
  );
  const shown = readable.filter((c) => !binary.includes(c));
  const open = shown.filter(isOpen);
  const unlinked = open.filter((c) => !Object.hasOwn(links, c.name));
  const title = chooseTitle(table, unlinked, keys);
  const ordered = shown
    // A single key is rarely worth a column. The parts of a longer one say what this is about.
    .filter((c) => c.name !== pk || title === pk || keys.length > 1)
    .toSorted(
      (a, b) => place(a, { title, links, personal }) - place(b, { title, links, personal }),
    );
  const listed = ordered.slice(0, MAX_COLUMNS);
  const has = (name: string) => listed.some((c) => c.name === name);
  const large = (table.estimatedRows ?? 0) > MANY_ROWS;

  const created = listed.find((c) => c.kind === "datetime" && CREATED.test(named(c)) && isOpen(c));
  const recent =
    created ??
    listed.find((c) => /^date/.test(c.kind) && !c.nullable && isOpen(c) && !TOUCHED.test(named(c)));
  const sort = large
    ? { column: pk, direction: "desc" as const }
    : recent
      ? { column: recent.name, direction: "desc" as const }
      : { column: title, direction: "asc" as const };

  const findable = listed.filter(
    (c) =>
      isText(c) &&
      isOpen(c) &&
      !Object.hasOwn(links, c.name) &&
      !isLong(c) &&
      (c.name === title || TITLES.some((t) => t.test(named(c)))),
  );
  const draft: Omit<Draft, "write"> = {
    ...{ names, table, title, large, sort },
    columns: listed.map((c) => c.name),
    secrets: secrets.map((c) => c.name),
    binary: binary.map((c) => c.name),
    unlisted: ordered.length - listed.length,
    links: Object.fromEntries(Object.entries(links).filter(([name]) => has(name))),
    search: (large ? findable.filter((c) => c.name === title) : findable)
      .slice(0, MAX_SEARCH)
      .map((c) => c.name),
    personal: personal.filter(has),
    display: findFormats(listed, listed.filter(isOpen)),
  };
  const all = table.columns.filter((c) => has(c.name));
  return { ...draft, write: write ? findWrites(draft, all, source.limits.get(table)) : null };
}
