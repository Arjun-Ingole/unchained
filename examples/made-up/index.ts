import type { Db } from "unchained";

/*
 * Made-up data for the examples: the same people every time, with dates that count back from
 * today. You don't need this file for a database of your own.
 */

const FIRST =
  "Amara,Bilal,Chiara,Dario,Elif,Farah,Gustav,Hana,Ibrahim,Jonna,Kenji,Leila,Mateo,Nadia,Oskar,Paloma,Quentin,Rosa,Stefan,Tariq,Uma,Viktor,Wanda,Yusuf,Zofia,Anders,Beatriz,Callum,Dalia,Emeka,Freya,Goran,Ines,Joao,Katya,Linh,Marek,Noor,Priyanka,Rafael,Signe,Tomas".split(
    ",",
  );
const LAST =
  "Abbott,Bakker,Castillo,Dahl,Eriksen,Ferrari,Gupta,Haddad,Ito,Jansen,Kowalski,Laurent,Moreno,Nakamura,Okafor,Petrov,Quinn,Reyes,Silva,Tanaka,Usman,Varga,Walsh,Yilmaz,Zhou,Andersson,Brennan,Costa,Diallo,Evans,Fischer,Greco,Hughes,Ivanov,Kaya,Lindholm,Mbeki,Novak".split(
    ",",
  );

/** Repeatable chance: the same seed gives the same data on every computer. */
export function madeUp(seed: number) {
  let state = seed;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  /** A whole number, both ends included. */
  const number = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  const pick = <T>(list: readonly T[]): T => list[number(0, list.length - 1)] as T;
  const hex = (length: number) => Array.from({ length }, () => number(0, 15).toString(16)).join("");
  const taken = new Set<string>();
  return {
    number,
    pick,
    hex,
    chance: (share: number) => random() < share,
    /** A share between two numbers, such as 0.5 to 1. */
    between: (min: number, max: number) => min + random() * (max - min),
    /** This many ages in days, oldest first. Recent ones are more common, as when something grows. */
    ages: (count: number, max: number) =>
      Array.from({ length: count }, () => random() ** 1.25 * max).sort((a, b) => b - a),
    uuid: () => `${hex(8)}-${hex(4)}-4${hex(3)}-8${hex(3)}-${hex(12)}`,
    person() {
      const first = pick(FIRST);
      const last = pick(LAST);
      let handle = `${first}.${last}`.toLowerCase();
      for (let n = 2; taken.has(handle); n++) handle = `${first}.${last}${n}`.toLowerCase();
      taken.add(handle);
      return { name: `${first} ${last}`, handle };
    },
  };
}

const DAY = 86_400_000;
/** A moment this many days ago. Negative numbers are in the future. */
export const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();
export const dateAgo = (days: number) => daysAgo(days).slice(0, 10);

/** Creates the tables and fills them, unless an earlier start already did. */
export async function createOnce(
  db: Db,
  schema: string,
  data: () => Record<string, Record<string, unknown>[]>,
): Promise<void> {
  if ((await db.read((tx) => tx.dialect.tables(tx))).length) return;
  await db.write(async (tx) => {
    for (const statement of schema.split(";\n")) if (statement.trim()) await tx.query(statement);
    for (const [table, rows] of Object.entries(data())) {
      const columns = Object.keys(rows[0] ?? {});
      for (let at = 0; at < rows.length; at += 500) {
        const values: unknown[] = [];
        const list = rows.slice(at, at + 500).map((row) => {
          const marks = columns.map((c) => tx.dialect.placeholder(values.push(row[c])));
          return `(${marks.join(", ")})`;
        });
        await tx.query(`INSERT INTO ${table} (${columns.join(", ")}) VALUES ${list}`, values);
      }
    }
  });
}
