import { Button } from "../../components/index.ts";
import { type List, PAGE } from "./use-list.ts";

/** Which part of the list this is. Only shown when there is more than one page. */
export function Pager({ list, total }: { list: List; total: string | undefined }) {
  const { offset, rows, page } = list;
  const more = !!page.data?.more;
  if (!offset && !more) return null;
  return (
    <footer className="flex h-[calc(var(--control)+13px)] shrink-0 items-center justify-end gap-1 border-t border-line pl-4 pr-2 text-ink-3">
      <span className="mr-auto tabular-nums">
        {rows.length > 0 && `${offset + 1}–${offset + rows.length}`}
        {total && ` of ${total}`}
      </span>
      <Button tone="ghost" disabled={!offset} onClick={() => list.setOffset(offset - PAGE)}>
        Previous
      </Button>
      <Button
        tone="ghost"
        disabled={!more || page.isPlaceholderData}
        onClick={() => list.setOffset(offset + PAGE)}
      >
        Next
      </Button>
    </footer>
  );
}
