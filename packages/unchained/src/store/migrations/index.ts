import { first } from "./first.ts";

export interface Migration {
  /** What a database remembers it by. Never change it, or the statements, once it is on main. */
  name: string;
  /** Run once, in one transaction. */
  statements: readonly string[];
}

/**
 * In the order they run. Add yours at the end: its number is its place here, so two people can't
 * choose the same one. If someone else's arrived first, keep theirs and put yours after it.
 */
export const MIGRATIONS: readonly Migration[] = [
  { name: "first", statements: first },
  // One line each, like the one above, so that git notices when two are added at once.
];
