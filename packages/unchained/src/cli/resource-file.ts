import type { Archive, Draft } from "./describe.ts";
import { words } from "./names.ts";
import { comment, entry, print, property, text, type Value } from "./print.ts";
import { keyOf, tableName } from "./tables.ts";

/** Who may do what in a new project. Everyone reads; only these may change things. */
export const READERS = ["staff", "admin"];
export const WRITERS = ["editor", "admin"];
const PRIVATE = ["admin"];

const some = (names: string[]) => names.slice(0, 12).join(", ") + (names.length > 12 ? "…" : "");

function leftOut(d: Draft): string[] {
  const secrets = d.secrets.length === 1 ? "it looks like a secret" : "they look like secrets";
  const notes = [
    ...(d.secrets.length ? [`Left out because ${secrets}: ${some(d.secrets)}.`] : []),
    ...(d.binary.length ? [`Left out because it isn't text or a number: ${some(d.binary)}.`] : []),
    ...(d.unlisted ? [`The table has ${d.unlisted} more columns. Add the ones you need.`] : []),
  ];
  return notes.map((n) => comment(n));
}

/** Setting a date needs the time of the change, which archive's fixed values can't hold. */
function archiveByDate(column: string, access: string[]): string {
  const name = property(column);
  const value = name === column ? `record.${column}` : `record[${text(column)}]`;
  return `  actions: {
    archive_record: action({
      label: "Archive",
      description: "Mark this record as deleted. Nothing is really deleted.",
      access: ${print(access)},
      danger: true,
      available: (record) => ${value} === null,
      run: ({ update }) => update({ ${name}: new Date().toISOString() }),
    }),
    restore: action({
      label: "Restore",
      description: "Bring this record back.",
      access: ${print(access)},
      available: (record) => ${value} !== null,
      run: ({ update }) => update({ ${name}: null }),
    }),
  },`;
}

const archive = (a: Archive, access: string[]) =>
  a.how === "date"
    ? archiveByDate(a.column, access)
    : entry("archive", { set: { [a.column]: a.value }, access });

/** The definition of one table, as a file someone will want to keep. */
export function resourceFile(d: Draft, framework: string, readers: string[]): string {
  const byDate = d.write?.archive?.how === "date";
  const has = (x: object) => Object.keys(x).length > 0;
  const fills = d.write?.fills;
  const defaults = (d.write?.create && fills?.defaults) || {};
  const changes = d.write?.create || d.write?.edit.length || d.write?.archive;
  const touch = (changes && fills?.touch) || {};
  const code = print({ defaults, touch });
  const names = [
    ...(byDate ? ["action"] : []),
    "resource",
    ...(fills?.uses ?? []).filter((name) => new RegExp(`\\b${name}\\b`).test(code)),
  ];
  const out = [
    `import { ${names.toSorted().join(", ")} } from ${text(framework)};`,
    "",
    `export const ${d.names.variable} = resource({`,
    entry("label", d.names.label),
    entry("table", tableName(d.table)),
    ...(d.table.view
      ? [
          comment("A view has no key of its own. Check that this differs in every row."),
          entry("primaryKey", keyOf(d.table)[0] as string),
        ]
      : []),
    entry("title", d.title),
    ...leftOut(d),
    entry("columns", d.columns),
  ];
  const add = (name: string, value: Value, when: boolean) => {
    if (when) out.push(entry(name, value));
  };
  add("display", d.display, has(d.display));
  const fixed = d.table.columns
    .filter((c) => d.columns.includes(c.name) && c.kind === "text" && /char|text/.test(c.type))
    .find((c) =>
      /(^| )(status|state|type|kind|role|priority|level)$/.test(words(c.name).join(" ")),
    );
  if (fixed) {
    const column = print({ [fixed.name]: ["…"] });
    out.push(comment(`If only some values are allowed, offer them: choices: ${column}`));
  }
  add("links", d.links, has(d.links));
  add("search", d.search, d.search.length > 0);
  if (d.large) out.push(comment("This table is large, so it is sorted by its key to stay fast."));
  out.push(entry("sort", d.sort), entry("read", readers));
  if (d.personal.length) {
    out.push(comment("Looks like personal data, so only admins can see it."));
    out.push(entry("sensitive", Object.fromEntries(d.personal.map((c) => [c, PRIVATE]))));
  }
  if (d.write) {
    const { refused, create, notCreated, blocked, edit, archive: gone } = d.write;
    if (refused) out.push(comment(`Records can't be changed here: ${refused}.`));
    if (has(defaults)) {
      const check = fills?.guessedKey ? " Check that it makes keys in the same way." : "";
      out.push(comment(`Your app fills these in, not the database.${check}`));
      out.push(entry("defaults", defaults));
    }
    add("touch", touch, has(touch));
    if (create) out.push(entry("create", { fields: create, access: WRITERS }));
    else if (blocked.length) {
      out.push(comment(`Records can't be added here: nothing fills in ${some(blocked)}.`));
    } else if (notCreated) out.push(comment(`Records can't be added here: ${notCreated}.`));
    add("edit", { fields: edit, access: WRITERS }, edit.length > 0);
    if (gone) out.push(archive(gone, WRITERS));
  }
  return `${[...out, "});"].join("\n")}\n`;
}
