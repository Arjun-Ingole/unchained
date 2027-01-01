import { REFUSED } from "./errors.ts";

/** A name as the statement has it. Servers may put a schema in front. Any other text is left out. */
function known(name: string, statement: string): string {
  if (statement.includes(name)) return name;
  const last = name.slice(name.lastIndexOf(".") + 1);
  return last && statement.includes(last) ? last : "…";
}

/**
 * A server's message, if it is one of these patterns. Triggers and functions can put any text in an
 * error, also words that look like the server's own. So what stands in the groups is only repeated
 * if the statement has it too: values never are in there, because they are bound apart from it.
 */
export function recognised(message: string, statement: string, patterns: RegExp[]): string {
  for (const pattern of patterns) {
    const found = new RegExp(pattern, "ds").exec(message);
    if (!found) continue;
    let text = "";
    let end = 0;
    for (const group of (found.indices ?? []).slice(1)) {
      if (!group) continue;
      const [from, to] = group;
      text += message.slice(end, from) + known(message.slice(from, to), statement);
      end = to;
    }
    return text + message.slice(end);
  }
  return REFUSED;
}
