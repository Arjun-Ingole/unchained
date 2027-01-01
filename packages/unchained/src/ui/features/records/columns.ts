import { useSaved } from "../../lib/saved.ts";
import type { Column, Resource } from "../../lib/types.ts";

const DEFAULT = 6;

/**
 * Which columns a list shows. Changes are remembered per list, and per view, in this browser. The
 * title always shows, so what it is made from does not have to.
 */
export function useColumns(r: Resource, view?: { id: string; columns: string[] | null }) {
  const key = view ? `columns.${r.name}.${view.id}` : `columns.${r.name}`;
  const [saved, save] = useSaved<string[] | null>(key, null);
  const optional = r.columns
    .filter((c) => c.name !== r.title)
    .toSorted((a, b) => Number(a.primary) - Number(b.primary));
  const usual = optional
    .filter((c) =>
      view?.columns
        ? view.columns.includes(c.name)
        : !c.primary && c.kind !== "json" && !r.titleFrom.includes(c.name),
    )
    .slice(0, view?.columns ? undefined : DEFAULT);
  const isOn = (c: Column) => (saved ? saved.includes(c.name) : usual.includes(c));
  const shown = optional.filter(isOn);
  return {
    optional,
    shown,
    isOn,
    changed: saved !== null && saved.join() !== usual.map((c) => c.name).join(),
    /** What a view has to remember. Null while nobody chose any. */
    chosen: saved ?? view?.columns ?? null,
    toggle: (c: Column, on: boolean) => {
      const names = optional.filter((x) => (x === c ? on : isOn(x))).map((x) => x.name);
      const same = names.join() === usual.map((x) => x.name).join();
      save(same ? null : names);
    },
    reset: () => save(null),
  };
}
export type Columns = ReturnType<typeof useColumns>;
