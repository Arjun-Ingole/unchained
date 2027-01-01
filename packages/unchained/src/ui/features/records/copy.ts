import { toast } from "../../components/index.ts";

/** Copies text and says so. `what` names it: "Link", "ID". */
export async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast({ title: `${what} copied`, tone: "good" });
  } catch {
    toast({ title: `Couldn't copy the ${what.toLowerCase()}`, description: text, tone: "bad" });
  }
}
