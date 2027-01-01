export interface Part {
  text: string;
  /** In the old text only, in the new one only, or in both. */
  in: "old" | "new" | "both";
}

/** Above this the comparison would be slow, and too scattered to read anyway. */
const MAX_WORDS = 400;

const split = (text: string) => text.match(/\s+|[^\s]+/g) ?? [];

/** Compares two texts word by word. Null if they are too long or have too little in common. */
export function textDiff(from: string, to: string): Part[] | null {
  const a = split(from);
  const b = split(to);
  if (a.length > MAX_WORDS || b.length > MAX_WORDS) return null;
  // The longest run of shared words, filled in from the end so it can be read from the start.
  const width = b.length + 1;
  const best = new Uint16Array((a.length + 1) * width);
  const at = (i: number, j: number) => best[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      best[i * width + j] =
        a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  if (at(0, 0) * 3 < Math.max(a.length, b.length)) return null;
  const parts: Part[] = [];
  const add = (text: string, where: Part["in"]) => {
    const last = parts.at(-1);
    if (last?.in === where) last.text += text;
    else parts.push({ text, in: where });
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const [x, y] = [a[i], b[j]];
    if (x !== undefined && x === y) {
      add(x, "both");
      i++;
      j++;
    } else if (x !== undefined && (y === undefined || at(i + 1, j) >= at(i, j + 1))) {
      add(x, "old");
      i++;
    } else {
      add(y as string, "new");
      j++;
    }
  }
  return parts;
}
