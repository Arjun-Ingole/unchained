import { list } from "../../lib/format.ts";
import type { Searching } from "./use-search.ts";

/** What a list of results can't say: that there are none, or that some are missing. */
export function Outcome({ search, none }: { search: Searching; none: boolean }) {
  if (!search.term || search.busy) return null;
  const text = search.error
    ? search.error.message
    : search.failed.length
      ? `${list(search.failed)} didn't answer, so records there may be missing.`
      : none
        ? `No record matches “${search.term}”. Only records you have access to are searched.`
        : null;
  if (!text) return null;
  return (
    <p role="status" className="px-2.5 py-3 text-ink-3">
      {text}
    </p>
  );
}
