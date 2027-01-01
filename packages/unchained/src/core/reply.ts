import type { Link, Reply } from "./define.ts";

const MAX_MESSAGE = 500;

/**
 * Takes what an action returned. The change is already made by then, so anything that can't be
 * shown is left out instead of failing.
 */
export function replyOf(returned: unknown): Reply | undefined {
  if (!returned || typeof returned !== "object") return undefined;
  const { message, link } = returned as Reply;
  const shown = linkOf(link);
  const reply: Reply = {
    ...(typeof message === "string" && message ? { message: message.slice(0, MAX_MESSAGE) } : {}),
    ...(shown ? { link: shown } : {}),
  };
  return Object.keys(reply).length ? reply : undefined;
}

/** Only web addresses and paths inside the app, so a link can't run code in the page. */
function linkOf(link: unknown): Link | undefined {
  if (!link || typeof link !== "object") return undefined;
  const { label, url } = link as Link;
  if (typeof label !== "string" || !label || typeof url !== "string") return undefined;
  const inside = /^\/(?![/\\])/.test(url);
  const web = URL.canParse(url) && ["https:", "http:"].includes(new URL(url).protocol);
  return inside || web ? { label: label.slice(0, 60), url } : undefined;
}
