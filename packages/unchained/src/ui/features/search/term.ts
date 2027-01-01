/**
 * What someone meant to look for. Things copied from an email, a chat or a spreadsheet come with
 * quotes, brackets and invisible characters that no record contains.
 */
export function cleanTerm(text: string): string {
  const plain = text
    .replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const address = /^.*<\s*([^<>\s]+@[^<>\s]+)\s*>[,;]?$/.exec(plain)?.[1];
  if (address) return address;
  const bare = plain
    .replace(/^mailto:/i, "")
    .replace(/^["'“”‘’«<([]+|["'“”‘’»>)\],;]+$/g, "")
    .trim();
  // "#1042" and "Order #1042" both name 1042.
  return /^(?:[\p{L} ]{0,20}\s)?#\s?([\p{L}\p{N}][\p{L}\p{N}_-]*)$/u.exec(bare)?.[1] ?? bare;
}

/** The page behind a link to this app, so a pasted link can be followed. */
export function ownAddress(text: string, origin: string): string | null {
  if (!/^https?:\/\/\S+$/.test(text.trim())) return null;
  try {
    const url = new URL(text.trim());
    // A path with two slashes in front would be read as the name of another site.
    const own = url.origin === origin && !url.pathname.startsWith("//");
    return own ? url.pathname + url.search : null;
  } catch {
    return null;
  }
}
