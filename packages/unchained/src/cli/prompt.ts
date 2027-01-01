import { emitKeypressEvents } from "node:readline";
import { bold, cyan, dim, line, Problem, say, show } from "./terminal.ts";

interface Key {
  name?: string;
  ctrl?: boolean;
  meta?: boolean;
}

const out = process.stdout;

/**
 * Reads keys until `on` returns an answer. Nothing typed is shown unless `on` shows it. The
 * question is only drawn once that is so, or a quickly pasted password would appear.
 */
async function keys<T>(
  draw: () => void,
  on: (text: string, key: Key) => { answer: T } | undefined,
): Promise<T> {
  const { stdin } = process;
  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();
  let listener: ((text: string | undefined, key: Key) => void) | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      listener = (text, key) => {
        if (key.ctrl && (key.name === "c" || key.name === "d")) {
          out.write("\n");
          return reject(new Problem("Stopped. Nothing was created."));
        }
        const done = on(key.ctrl || key.meta ? "" : (text ?? ""), key);
        if (done) resolve(done.answer);
      };
      stdin.on("keypress", listener);
      draw();
    });
  } finally {
    if (listener) stdin.off("keypress", listener);
    stdin.setRawMode(false);
    stdin.pause();
  }
}

const printable = (text: string) => !!text && !/\p{Cc}/u.test(text);

/** Asks for a line of text. With `secret`, only dots are shown. */
export async function ask(
  question: string,
  options: { fallback?: string; hint?: string; secret?: boolean } = {},
): Promise<string> {
  const { fallback = "", hint = fallback, secret } = options;
  let typed = "";
  const draw = () => {
    // Long addresses would wrap, and a wrapped line can't be redrawn in place.
    const room = Math.max(10, (out.columns || 80) - question.length - 6);
    const visible = secret ? "•".repeat(Math.min(typed.length, 24)) : typed.slice(-room);
    const shown = typed ? line`${visible}` : line`${dim(hint.slice(0, room))}`;
    out.write(`\r\x1b[K${show(line`${cyan("?")} ${bold(question)} ${shown}`)}`);
  };
  const answer = await keys<string>(draw, (text, key) => {
    if (key.name === "return" || key.name === "enter") return { answer: typed.trim() || fallback };
    if (key.name === "backspace") typed = [...typed].slice(0, -1).join("");
    else if (key.ctrl && key.name === "u") typed = "";
    else if (printable(text)) typed += text;
    draw();
  });
  if (!typed && !secret) typed = answer;
  draw();
  out.write("\n");
  return answer;
}

export async function confirm(question: string, fallback: boolean): Promise<boolean> {
  const hint = fallback ? "Y/n" : "y/N";
  const draw = () => out.write(show(line`${cyan("?")} ${bold(question)} ${dim(hint)} `));
  const answer = await keys<boolean>(draw, (text, key) => {
    if (key.name === "return" || key.name === "enter") return { answer: fallback };
    const letter = text.toLowerCase();
    return letter === "y" || letter === "n" ? { answer: letter === "y" } : undefined;
  });
  out.write(answer ? "Yes\n" : "No\n");
  return answer;
}

export interface Choice {
  label: string;
  note: string;
  on: boolean;
  disabled: boolean;
}

/** A list to tick things in. Typing filters it, so it also works for hundreds of choices. */
export async function pick(question: string, choices: Choice[]): Promise<boolean[]> {
  const on = choices.map((c) => c.on);
  const height = Math.max(4, Math.min(14, (out.rows || 24) - 6));
  let filter = "";
  let at = 0;
  let drawn = 0;

  const visible = () =>
    choices.flatMap((c, i) => (c.label.toLowerCase().includes(filter.toLowerCase()) ? [i] : []));
  const erase = () => {
    if (drawn) out.write(`\x1b[${drawn}A\r\x1b[J`);
  };
  const draw = () => {
    const shown = visible();
    at = Math.max(0, Math.min(at, shown.length - 1));
    const from = Math.max(0, Math.min(at - Math.floor(height / 2), shown.length - height));
    const width = (out.columns || 80) - 6;
    const count = on.filter(Boolean).length;
    const lines = [
      line`${cyan("?")} ${bold(question)} ${dim(`${count} of ${choices.length}`)}`,
      filter
        ? line`  ${dim("Showing:")} ${filter}`
        : line`  ${dim("Space to tick, type to search, Enter to go on")}`,
      ...shown.slice(from, from + height).map((i, n) => {
        const c = choices[i] as Choice;
        const box = c.disabled ? dim("-") : on[i] ? cyan("◼") : "◻";
        const label = c.label.slice(0, width);
        const note = c.note.slice(0, Math.max(0, width - label.length - 1));
        const name = from + n === at ? bold(label) : c.disabled ? dim(label) : label;
        return line`${from + n === at ? cyan("›") : " "} ${box} ${name} ${dim(note)}`;
      }),
      ...(shown.length > height ? [line`  ${dim(`${shown.length - height} more`)}`] : []),
    ];
    erase();
    out.write(`${lines.map(show).join("\n")}\n`);
    drawn = lines.length;
  };
  await keys<true>(draw, (text, key) => {
    const current = visible()[at];
    if (key.name === "return" || key.name === "enter") {
      if (on.some(Boolean)) return { answer: true };
    } else if (key.name === "up") at--;
    else if (key.name === "down") at++;
    else if (key.name === "pageup") at -= height;
    else if (key.name === "pagedown") at += height;
    else if (key.name === "escape") filter = "";
    else if (key.name === "backspace") filter = filter.slice(0, -1);
    else if (text === " ") {
      if (current !== undefined && !choices[current]?.disabled) on[current] = !on[current];
    } else if (printable(text)) {
      filter += text;
      at = 0;
    }
    draw();
  });
  erase();
  say`${cyan("?")} ${bold(question)} ${on.filter(Boolean).length} chosen`;
  return on;
}
