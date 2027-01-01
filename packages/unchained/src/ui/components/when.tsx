import { useSyncExternalStore } from "react";
import { relative, time } from "../lib/format.ts";

// One clock for the whole page keeps "5m ago" true while a page stays open.
let now = Date.now();
const listeners = new Set<() => void>();
setInterval(() => {
  now = Date.now();
  for (const l of listeners) l();
}, 30_000);
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** How long ago something happened, with the exact time on hover. */
export function When({ at }: { at: string }) {
  useSyncExternalStore(subscribe, () => now);
  return (
    <time
      dateTime={at}
      title={time.format(new Date(at))}
      className="whitespace-nowrap tabular-nums text-ink-3"
    >
      {relative(at)}
    </time>
  );
}
