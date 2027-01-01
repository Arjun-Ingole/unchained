import { useQueries } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";
import { useMe } from "../../lib/hooks.ts";
import type { Links, RecordView } from "../../lib/types.ts";
import type { Titles } from "./filters.ts";

/** Titles already seen on screen, so they can be shown at once while the current ones load. */
const seen = new Map<string, string>();
const keyOf = (resource: string, id: string) => `${resource}/${id}`;

export const rememberTitle = (resource: string, id: string, title: string) => {
  seen.set(keyOf(resource, id), title);
};
export const rememberTitles = (links: Links) => {
  for (const { resource, id, title } of Object.values(links)) rememberTitle(resource, id, title);
};

/** One page of a list. */
const MAX_IDS = 50;

/** The titles behind keys that came without them, such as the ones in an address. */
export function useTitles(keys: Record<string, string[]>): Titles {
  const resources = useMe()?.resources ?? [];
  const wanted = Object.entries(keys).flatMap(([name, ids]) => {
    const r = resources.find((x) => x.name === name);
    return r && ids.length ? [{ r, ids: ids.slice(0, MAX_IDS) }] : [];
  });
  return useQueries({
    queries: wanted.map(({ r, ids }) => ({
      queryKey: ["records", r.name, "titles", ids],
      staleTime: 60_000,
      queryFn: async () => {
        const key = r.columns.find((c) => c.primary)?.name ?? "id";
        const params = new URLSearchParams(ids.map((id) => [`f-in.${key}`, id]));
        const { rows } = await api<{ rows: RecordView[] }>(`r/${r.name}?${params}`);
        for (const row of rows)
          rememberTitle(r.name, row.id, String(row.values[r.title] ?? row.id));
        return Object.fromEntries(
          rows.map((row) => [row.id, seen.get(keyOf(r.name, row.id)) ?? ""]),
        );
      },
      placeholderData: () =>
        Object.fromEntries(
          ids.flatMap((id) => {
            const title = seen.get(keyOf(r.name, id));
            return title === undefined ? [] : [[id, title]];
          }),
        ),
    })),
    combine: (results) =>
      Object.fromEntries(wanted.map(({ r }, i) => [r.name, results[i]?.data ?? {}])),
  });
}

/** Choices for picking a record, for Combobox. */
export const loadChoices = (resource: string) => async (search: string) => {
  const params = new URLSearchParams(search ? { search } : {});
  const found = await api<{ id: string; title: string }[]>(`choices/${resource}?${params}`);
  const titles = Map.groupBy(found, (c) => c.title);
  return found.map(({ id, title }) => {
    rememberTitle(resource, id, title);
    // Two records can share a name. Only then does the key help.
    const detail = (titles.get(title)?.length ?? 0) > 1 ? `ID ${id}` : undefined;
    return { value: id, label: title, detail };
  });
};
