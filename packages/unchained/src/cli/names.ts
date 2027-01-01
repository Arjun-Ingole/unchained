/** Splits a name into lower-case words: "OrderItems", "ORDER_ITEMS" and "order-items" alike. */
export function words(name: string): string[] {
  return name
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Words that mean something else in TypeScript or in the files we write, or that Windows keeps. */
const TAKEN = new Set(
  `abstract any app arguments as async await boolean break case catch class const constructor
   continue db debugger declare default define delete do else enum eval export extends false
   finally for from function get if implements import in infer instanceof interface is keyof let
   module namespace never new null number object of package private protected public readonly
   require resource return set static string super switch symbol this throw true try type
   typeof undefined unique unknown var void while with yield action people
   con prn aux nul`.split(/\s+/),
);

export interface Names {
  /** How the app names it, e.g. order_items. */
  key: string;
  /** The constant in the code, e.g. orderItems. */
  variable: string;
  /** e.g. order-items.ts */
  file: string;
  /** What people read, e.g. Order items. */
  label: string;
}

const sentence = (parts: string[]) => parts.join(" ").replace(/^./u, (c) => c.toUpperCase());

/** Names for a table. `used` holds the keys that are taken, and gets this one added. */
export function nameTable(table: { schema: string; name: string }, used: Set<string>): Names {
  const all = words(table.name);
  const parts = all.length > 1 && /^tbl?$/.test(all[0] as string) ? all.slice(1) : all;
  // Names in other alphabets keep their label, but the code needs plain letters.
  const label = parts.length ? sentence(parts) : table.name.trim() || "Table";
  const base = (parts.length ? parts : ["table"])
    .join("_")
    .replace(/^(?=\d)/, "t_")
    .slice(0, 50);
  const schema = table.schema === "public" ? [] : words(table.schema);
  const full = [...schema, base].join("_").replace(/^(?=\d)/, "t_");
  let key = used.has(base) ? full : base;
  for (let n = 2; used.has(key); n++) key = `${full}_${n}`;
  used.add(key);
  const code = TAKEN.has(key) ? `${key}_table` : key;
  return {
    key,
    variable: code.replace(/_+([a-z0-9])/g, (_, c: string) => c.toUpperCase()),
    file: `${code.replaceAll("_", "-")}.ts`,
    // The table's own name, because two lists with the same label can't be told apart.
    label: key === base ? label : [...(schema.length ? [table.schema] : []), table.name].join(" "),
  };
}

/** A folder name as the title of the app: "acme-tools" becomes "Acme tools". */
export const appName = (folder: string): string => sentence(words(folder)) || "Internal tools";
/** A folder name as a package name. */
export const packageName = (folder: string): string => words(folder).join("-") || "internal-tools";
