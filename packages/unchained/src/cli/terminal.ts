/*
 * Everything the command prints goes through here. Names in a database can hold anything, also
 * sequences that move the cursor, rewrite earlier lines or hide text, so a value put into say``
 * loses its control characters unless this file made it.
 */

/** Control, bidirectional and zero-width characters, and line separators. */
const UNSAFE = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;

/** Makes text from elsewhere safe to show on one line. */
export const clean = (text: string, max = 300): string => {
  const plain = text.replace(UNSAFE, "\uFFFD");
  return plain.length > max ? `${plain.slice(0, max)}…` : plain;
};

class Styled {
  constructor(readonly text: string) {}
}
type Part = string | number | Styled;

const plain = (part: Part) => (part instanceof Styled ? part.text : clean(String(part)));
const style = (on: number, off: number) => (part: Part) =>
  new Styled(
    process.env.NO_COLOR || !process.stdout.isTTY
      ? plain(part)
      : `\x1b[${on}m${plain(part)}\x1b[${off}m`,
  );

export const bold = style(1, 22);
export const dim = style(2, 22);
export const red = style(31, 39);
export const green = style(32, 39);
export const yellow = style(33, 39);
export const cyan = style(36, 39);

/** Builds a line. The text written in the code is trusted, the values put into it are not. */
export const line = (text: TemplateStringsArray, ...values: Part[]): Styled =>
  new Styled(
    text.reduce((all, part, i) => all + (i ? plain(values[i - 1] as Part) : "") + part, ""),
  );

export const say = (text: TemplateStringsArray, ...values: Part[]): void =>
  console.log(line(text, ...values).text);

export const show = (styled: Styled): string => styled.text;

/** Something the person can fix. Shown without a stack trace. */
export class Problem extends Error {
  constructor(
    message: string,
    /** What to try next, one line each. */
    readonly help: string[] = [],
  ) {
    super(message);
  }
}
