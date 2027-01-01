/*
 * Names from a database, as people read them. The UI shares this file, so it must not import
 * anything that only runs on the server.
 */

/** Left out: those that are also ordinary words, such as "it" or "us". */
const ACRONYMS = new Set(
  `api bic cpu crm csv ean gps gtin html http https iban id ip isbn json kyc mfa pdf qr sku sms
   sql ssn sso uri url usd utc uuid vat vin xml`.split(/\s+/),
);

/** "sku" becomes "SKU" and "urls" becomes "URLs". */
export const withAcronyms = (text: string): string =>
  text.replace(/\b[a-z]{2,6}\b/g, (w) => {
    if (ACRONYMS.has(w)) return w.toUpperCase();
    const one = w.replace(/s$/, "");
    return one !== w && ACRONYMS.has(one) ? `${one.toUpperCase()}s` : w;
  });

/** "on_hold" becomes "On hold". */
export const words = (s: string): string =>
  withAcronyms(s.replace(/_/g, " ")).replace(/^./, (c) => c.toUpperCase());

/** "created_at", "createdAt" and "CREATED_AT" become "Created at". */
export function humanize(name: string): string {
  const words = name
    .replace(/_/g, " ")
    .replace(/(\p{Ll}|\d)(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .split(" ");
  const shouting = !/\p{Ll}/u.test(name);
  const text = words
    .map((w) => (shouting || /^\p{Lu}\p{Ll}+$/u.test(w) ? w.toLowerCase() : w))
    .join(" ");
  return withAcronyms(text).replace(/^./u, (c) => c.toUpperCase());
}

/**
 * What to call a column. Its values already say that they are a date or a number, so "created_at"
 * is "Created" and "open_reports_count" is "Open reports". "view_count" stays "View count".
 */
export function labelFor(name: string, kind: string): string {
  const label = humanize(name);
  if (kind === "date" || kind === "datetime") return label.replace(/(?<=\S) (at|on)$/, "");
  if (kind === "number") return label.replace(/(?<=[^s\W]s) count$/, "");
  return label;
}

/** Labels for the columns of a table. Two never get the same one by leaving something out. */
export function labelsFor(columns: { name: string; kind: string }[]): Map<string, string> {
  const short = columns.map((c) => labelFor(c.name, c.kind));
  return new Map(
    columns.map(({ name }, i) => {
      const label = short[i] as string;
      const taken = short.some((other, at) => at !== i && other === label);
      return [name, taken ? humanize(name) : label];
    }),
  );
}

/** A label in the middle of a sentence: "Order items" is "order items", and "SKU" stays. */
export const inSentence = (label: string): string =>
  label.replace(/(?<![\p{L}\d])\p{Lu}(?=\p{Ll}|(?![\p{L}\d]))/gu, (c) => c.toLowerCase());

/** Goes between the parts of a title that is made from several columns. */
export const BETWEEN = " · ";

const IRREGULAR: Record<string, string> = {
  ...{ people: "person", children: "child", men: "man", women: "woman", staff: "staff member" },
  ...{ movies: "movie", cookies: "cookie", calories: "calorie", ties: "tie", pies: "pie" },
  ...{ criteria: "criterion", analyses: "analysis", indices: "index", matrices: "matrix" },
};
const ONE: [RegExp, string][] = [
  [/([^aeiou])ies$/, "$1y"],
  [/(ss|sh|ch|x|zz)es$/, "$1"],
  [/(stat|vir|bon|camp|cens|foc)uses$/, "$1us"],
  [/([^su])s$/, "$1"],
];

/** "Order items" becomes "order item". Null if the label doesn't look like a plural. */
export function singularOf(label: string): string | null {
  const text = inSentence(label.trim());
  const [, before = "", last = ""] = /^(.*?)([A-Za-z]+)$/.exec(text) ?? [];
  if (Object.hasOwn(IRREGULAR, last)) return before + IRREGULAR[last];
  // "news", "series" and "analysis" end like a plural, and aren't one.
  if (/^(news|series|species|sales|is)$|[^aeiou]is$/.test(last)) return null;
  const rule = ONE.find(([ending]) => ending.test(last));
  return rule ? before + last.replace(...rule) : null;
}
