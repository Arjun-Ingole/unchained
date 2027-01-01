import { clean } from "./terminal.ts";

/*
 * Turns values into TypeScript, laid out the way a formatter would. Names and values come from
 * someone's database, so they only ever become string literals, never code.
 */

const WIDTH = 100;
const UNSAFE = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;

/** A string literal. Characters that could hide or reorder code in an editor are escaped. */
export const text = (s: string): string =>
  JSON.stringify(s).replace(UNSAFE, (c) =>
    Array.from({ length: c.length }, (_, i) => c.charCodeAt(i).toString(16).padStart(4, "0"))
      .map((hex) => `\\u${hex}`)
      .join(""),
  );

/** A property name, quoted only where it has to be. */
export const property = (name: string): string => {
  // As a plain property this one would set the object's prototype instead.
  if (name === "__proto__") return '["__proto__"]';
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : text(name);
};

/** Code we wrote ourselves, such as the name of a function. Never anything from a database. */
export class Code {
  constructor(readonly code: string) {}
}

export type Value = string | boolean | Code | Value[] | { [name: string]: Value };

/** `used` is how much of the line is taken: the property name before it, the comma after it. */
export function print(value: Value, indent = "", used = 0): string {
  if (typeof value === "string") return text(value);
  if (typeof value === "boolean") return String(value);
  if (value instanceof Code) return value.code;
  const isList = Array.isArray(value);
  const [open, close] = isList ? ["[", "]"] : ["{", "}"];
  const inner = `${indent}  `;
  const items = (nested: boolean) =>
    isList
      ? value.map((v) => print(v, nested ? inner : "", nested ? 1 : Number.NEGATIVE_INFINITY))
      : Object.entries(value).map(([name, v]) => {
          const key = `${property(name)}: `;
          return (
            key + print(v, nested ? inner : "", nested ? key.length + 1 : Number.NEGATIVE_INFINITY)
          );
        });
  const short = items(false);
  const pad = isList || !short.length ? "" : " ";
  const flat = `${open}${pad}${short.join(", ")}${pad}${close}`;
  if (indent.length + used + flat.length <= WIDTH) return flat;
  return `${open}\n${items(true)
    .map((i) => `${inner}${i},\n`)
    .join("")}${indent}${close}`;
}

/** `name: value,` on a line of its own, inside a definition. */
export function entry(name: string, value: Value, indent = "  "): string {
  const key = `${indent}${property(name)}: `;
  return `${key}${print(value, indent, key.length - indent.length + 1)},`;
}

/** A comment wrapped to the width of the page. Nothing in it can end the comment. */
export function comment(content: string, indent = "  "): string {
  const lines: string[] = [];
  let current = `${indent}//`;
  for (const word of clean(content, 2000).split(/\s+/)) {
    if (current.length + word.length + 1 > WIDTH && current !== `${indent}//`) {
      lines.push(current);
      current = `${indent}//`;
    }
    current += ` ${word}`;
  }
  return [...lines, current].join("\n");
}
