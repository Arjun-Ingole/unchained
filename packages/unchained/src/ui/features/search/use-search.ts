import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { Found, SearchAnswer } from "../../../core/search.ts";
import { api } from "../../lib/api.ts";
import { go } from "../../lib/router.ts";
import { recordPath } from "../records/cell.tsx";
import { cleanTerm, ownAddress } from "./term.ts";

const PAUSE = 120;
const NOTHING: SearchAnswer = { found: [], failed: [] };

export const openFound = (f: Found) => go(recordPath(f.resource, f.id));

/**
 * Looks for records while someone types. After pasting, or pressing Enter before the answer is
 * there, it opens the record by itself if exactly one matches in full.
 */
export function useSearch(typed: string, onOpen: () => void) {
  const term = cleanTerm(typed);
  const [asked, setAsked] = useState("");
  const query = useQuery({
    queryKey: ["search", asked],
    enabled: asked !== "",
    placeholderData: keepPreviousData,
    queryFn: () => api<SearchAnswer>(`search?q=${encodeURIComponent(asked)}`),
  });
  const waiting = useRef<"paste" | "enter" | null>(null);
  useEffect(() => {
    // What was pasted is complete, so there is nothing to wait for.
    const t = setTimeout(() => setAsked(term), waiting.current ? 0 : PAUSE);
    return () => clearTimeout(t);
  }, [term]);
  const settled = asked === term && !query.isFetching && !query.isPlaceholderData;
  const answer = (term && query.data) || NOTHING;
  const exact = answer.found.filter((f) => f.exact);

  const open = (f: Found) => {
    onOpen();
    // Wait until a dialog is gone, so the page behind it gets the focus.
    setTimeout(() => openFound(f));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the answer arrives
  useEffect(() => {
    if (!settled || !waiting.current || !term) return;
    const why = waiting.current;
    waiting.current = null;
    // With several, only the person can tell which one they meant.
    const only = exact.length === 1 ? exact[0] : undefined;
    const best = why === "enter" && !exact.length ? answer.found[0] : only;
    if (best) open(best);
  }, [settled, term]);

  return {
    term,
    found: answer.found,
    failed: answer.failed,
    error: query.error,
    /** True until the answer belongs to what was typed. */
    busy: term !== "" && !settled,
    open,
    /** Call when something is pasted. Follows links to this app at once. */
    pasted: (text: string, whole: boolean): boolean => {
      const address = ownAddress(text, location.origin);
      if (address) {
        onOpen();
        setTimeout(() => go(address));
        return true;
      }
      if (whole) waiting.current = "paste";
      return false;
    },
    /** Opens the best match as soon as it is known. */
    openWhenReady: () => {
      waiting.current = "enter";
    },
    /** Typing on means they aren't done. */
    typed: () => {
      if (waiting.current === "enter") waiting.current = null;
    },
  };
}
export type Searching = ReturnType<typeof useSearch>;
