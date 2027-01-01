import type { ColumnInfo } from "../db/inspect.ts";
import { words } from "./names.ts";
import type { Value } from "./print.ts";

const FORMATS: [RegExp, string][] = [
  [/(^| )(avatar|photo|picture|image|thumbnail|logo)( (url|link|src))?$/, "image"],
  [/(^| )(url|website|homepage|link)$/, "url"],
  [/(^| )e ?mail( address)?$/, "email"],
  [/(^| )(description|body|content|notes?|comments?|message|bio|summary|address)$/, "multiline"],
];
const MONEY =
  /(^| )(amount|price|total|subtotal|cost|fee|balance|tax|discount|paid|due|refunded)( cents)?$/;

/** How to show columns, going by their names. `open` are the ones everyone may see. */
export function findFormats(listed: ColumnInfo[], open: ColumnInfo[]): Record<string, Value> {
  const currency = open.find((c) => /(^| )currency( code)?$/.test(words(c.name).join(" ")));
  const found = listed.flatMap((c): [string, Value][] => {
    const name = words(c.name).join(" ");
    if (c.kind === "number" && currency && MONEY.test(name)) {
      const cents = / cents$/.test(name);
      return [[c.name, { format: { currency: currency.name, ...(cents ? { cents } : {}) } }]];
    }
    const format =
      c.kind === "text" && /char|text|clob/.test(c.type)
        ? FORMATS.find(([pattern]) => pattern.test(name))?.[1]
        : undefined;
    return format ? [[c.name, { format }]] : [];
  });
  return Object.fromEntries(found);
}
