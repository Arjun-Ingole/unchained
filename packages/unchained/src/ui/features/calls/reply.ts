import type { Link, Reply } from "../../../core/define.ts";
import { toast } from "../../components/index.ts";
import { go } from "../../lib/router.ts";

/** Opens a link that an action gave. Other sites get a tab of their own. */
export const follow = ({ url }: Link) =>
  url.startsWith("/") ? go(url) : void window.open(url, "_blank", "noopener,noreferrer");

/** Says that something was done, with what the action itself has to tell. */
export const toastDone = (title: string, about: string | undefined, { message, link }: Reply) =>
  toast({
    title,
    tone: "good",
    ...(message || about ? { description: message ?? about ?? "" } : {}),
    ...(link ? { action: { label: link.label, run: () => follow(link) } } : {}),
  });

/** Says that nobody knows how something ended. What to do about it is shown with the record. */
export const toastUnknown = (title: string, message: string) =>
  toast({ title: `${title}: outcome unknown`, description: message, tone: "bad" });
