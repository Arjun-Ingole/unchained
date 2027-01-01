import { useSaved } from "../../lib/saved.ts";
import type { Column, Resource } from "../../lib/types.ts";

const DEFAULT = 6;

/** Which columns a list shows, remembered per list in this browser. The title always shows. */
export function useColumns(r: Resource) {
  const [saved, save] = useSaved<string[] | null>(`columns.${r.name}`, null);
  const optional = r.columns
    .filter((c) => c.name !== r.title)
    .toSorted((a, b) => Number(a.primary) - Number(b.primary));
  const usual = optional.filter((c) => !c.primary && c.kind !== "json").slice(0, DEFAULT);
  const isOn = (c: Column) => (saved ? saved.includes(c.name) : usual.includes(c));
  const shown = optional.filter(isOn);
  return {
    optional,
    shown,
    isOn,
    changed: saved !== null,
    toggle: (c: Column, on: boolean) => {
      const names = optional.filter((x) => (x === c ? on : isOn(x))).map((x) => x.name);
      const same = names.join() === usual.map((x) => x.name).join();
      save(same ? null : names);
    },
    reset: () => save(null),
  };
}
export type Columns = ReturnType<typeof useColumns>;
