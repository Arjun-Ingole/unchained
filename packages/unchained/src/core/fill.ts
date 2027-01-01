import { randomBytes, randomUUID } from "node:crypto";
import type { Row } from "../db/types.ts";
import type { Resource } from "./compile.ts";
import type { ResourceDef } from "./define.ts";
import type { Column } from "./schema.ts";

/** Makes a value when a record is saved. `at` is that moment, the same for every column. */
export type Fill = (at: Date) => unknown;
/** What to fill a column with: always the same value, or one made each time. */
export type Filling = string | number | boolean | null | Fill;

/** The moment a record is saved. */
export const now: Fill = (at) => at;
/** A random UUID. */
export const uuid = (): string => randomUUID();

function random(length: number, alphabet: string): string {
  let text = "";
  // Leaves out the bytes that would make the first letters more likely than the others.
  const fair = 256 - (256 % alphabet.length);
  while (text.length < length) {
    for (const byte of randomBytes(length)) {
      if (byte < fair && text.length < length) text += alphabet[byte % alphabet.length];
    }
  }
  return text;
}

/** A key in the form of cuid(), as Prisma makes them: sorted by time, 25 characters. */
export const cuid = (at: Date = new Date()): string =>
  `c${at.getTime().toString(36)}${random(16, "0123456789abcdefghijklmnopqrstuvwxyz")}`;

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** A ULID: sorted by time, 26 characters. */
export function ulid(at: Date = new Date()): string {
  const time = Array.from({ length: 10 }, (_, i) =>
    CROCKFORD.charAt(Math.floor(at.getTime() / 32 ** (9 - i)) % 32),
  );
  return time.join("") + random(16, CROCKFORD);
}

export const filled = (fillings: Record<string, Filling> = {}, at: Date): Row =>
  Object.fromEntries(
    Object.entries(fillings).map(([col, f]) => [col, typeof f === "function" ? f(at) : f]),
  );

/** What a new record gets besides what was typed. Anything typed or set by a scope comes first. */
export const newValues = (r: Resource, given: Row, at = new Date()): Row => ({
  ...filled(r.defaults, at),
  ...given,
  ...filled(r.touch, at),
});

/** Whether something fills this column when a record is added. */
export const fills = (r: Pick<ResourceDef, "defaults" | "touch">, col: string): boolean =>
  Object.hasOwn(r.defaults ?? {}, col) || Object.hasOwn(r.touch ?? {}, col);

/** Checks `defaults` and `touch` when the app starts. */
export function checkFillings(
  r: ResourceDef,
  keys: Column[],
  need: (col: string) => Column,
  fail: (message: string) => never,
): void {
  for (const [col, f] of [r.defaults, r.touch].flatMap((x) => Object.entries(x ?? {}))) {
    const c = need(col);
    if (c.generated) fail(`column "${col}" is set by the database`);
    if (f === now && c.kind !== "date" && c.kind !== "datetime") {
      fail(`now() can't fill "${col}", which is ${c.type}. Use a function: (at) => at.getTime()`);
    }
    if (c.options && typeof f === "string" && !c.options.includes(f)) {
      fail(`"${f}" isn't one of the choices of "${col}"`);
    }
  }
  for (const col of Object.keys(r.touch ?? {})) {
    if (keys.some((k) => k.name === col)) fail(`touch can't change the key "${col}"`);
    for (const form of ["create", "edit"] as const) {
      if (r[form]?.fields.includes(col))
        fail(`"${col}" is set by touch, so it can't be in ${form}`);
    }
  }
}
