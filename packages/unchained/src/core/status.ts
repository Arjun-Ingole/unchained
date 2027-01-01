/*
 * Which choices say how something is going. The UI shares this file, so it must not import
 * anything that only runs on the server.
 */

/** "waiting" is also for what needs attention. "none" is a status that is neither good nor bad. */
export type Tone = "good" | "done" | "waiting" | "bad" | "none";

/** The stored values that are good, finished, waiting or bad. The others are neither. */
export type Statuses = Partial<Record<Exclude<Tone, "none">, string[]>>;

const WORDS: [Tone, RegExp][] = [
  ["good", /^(active|open|approved|succeeded|enabled|published|delivered)$/i],
  ["done", /^(paid|done|complete|completed|closed)$/i],
  [
    "waiting",
    /^(on_hold|pending|executing|started|proposed|paused|unknown|invited|trialing|draft)$/i,
  ],
  ["bad", /^(failed|rejected|denied|overdue|past_due|blocked|suspended|banned|removed)$/i],
];

/** What a word usually means. */
export const toneOf = (value: string): Tone => {
  const word = value.trim().replace(/ /g, "_");
  return WORDS.find(([, words]) => words.test(word))?.[0] ?? "none";
};

/** A record can hold a value that isn't one of the choices, or any word at all. */
export const toneIn = (tones: Record<string, Tone>, value: string): Tone =>
  (Object.hasOwn(tones, value) && tones[value]) || "none";

const NAMED = /(^|_|\p{Ll})(status|state|stage)$/iu;

/**
 * The tone of each choice of a column, or null if they aren't a status, such as roles and plans.
 * Without a definition, a column is one if it is called that and has a word we know, or has two:
 * a "state" can also be part of a country, and "unknown" can be anything.
 */
export function tonesOf(
  column: { name: string; options?: string[]; optionLabels?: Record<string, string> },
  given?: false | Statuses,
): Record<string, Tone> | null {
  const { name, options = [], optionLabels: labels = {} } = column;
  if (given === false) return null;
  if (given) {
    const tones = Object.entries(given) as [Tone, string[]][];
    const tone = (o: string) => tones.find(([, values]) => values.includes(o))?.[0] ?? "none";
    return Object.fromEntries(options.map((o) => [o, tone(o)]));
  }
  // A code such as 0 or 1 says nothing. What it is called does.
  const called = (o: string) => (Object.hasOwn(labels, o) ? labels[o] : undefined) ?? o;
  const guessed = options.map((o) => [o, toneOf(called(o))] as const);
  const known = guessed.filter(([, tone]) => tone !== "none").length;
  return known > 1 || (known === 1 && NAMED.test(name)) ? Object.fromEntries(guessed) : null;
}
