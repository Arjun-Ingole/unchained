import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { type Filters, filterParams, parseFilters } from "../../../core/filters.ts";
import { api } from "../../lib/api.ts";
import { go, useUrl } from "../../lib/router.ts";
import type { RecordView, Resource } from "../../lib/types.ts";
import { ALL, VIEW } from "../views/use-views.ts";
import { type FilterItem, filtersOf, itemsOf } from "./filters.ts";
import { rememberTitles } from "./titles.ts";

export const PAGE = 50;

const isFilter = (key: string) => /^f(-\w+)?\./.test(key);

/** Null if someone edited the address into something that isn't a filter. */
function readFilters(params: URLSearchParams): Filters | null {
  try {
    return parseFilters(params);
  } catch {
    return null;
  }
}

/** The list as the address describes it, so that sharing the address shares the view. */
export function useList(r: Resource, { opensWithView = false } = {}) {
  const { search: address } = useUrl();
  const client = useQueryClient();
  const state = useMemo(() => {
    const params = new URLSearchParams(address);
    const full = params.get("view") === "full";
    params.delete("view");
    const at = params.toString();
    const view = params.get(VIEW);
    params.delete(VIEW);
    const filters = readFilters(params);
    const selection = new URLSearchParams(params);
    for (const key of ["offset", "sort", "dir"]) selection.delete(key);
    const dir = params.get("sort") ? params.get("dir") : r.sort.direction;
    return {
      full,
      broken: !filters,
      items: itemsOf(filters ?? {}),
      search: params.get("search") ?? "",
      sort: params.get("sort") ?? r.sort.column,
      dir: dir === "desc" ? ("desc" as const) : ("asc" as const),
      offset: Math.max(0, Math.trunc(Number(params.get("offset"))) || 0),
      query: params.toString(),
      /** The query with the view it belongs to, for a way back to this list. */
      address: at,
      /** The id of the view in the address. */
      view,
      selection: selection.toString(),
    };
  }, [address, r]);

  const read = (query: string) =>
    api<{ rows: RecordView[]; more: boolean }>(`r/${r.name}?${query}`);
  const key = (query: string) => ["records", r.name, "list", query];
  const page = useQuery({
    queryKey: key(state.query),
    queryFn: () => read(state.query),
    placeholderData: keepPreviousData,
  });
  const total = useQuery({
    queryKey: ["records", r.name, "count", state.selection],
    queryFn: () => api<{ count: number; more: boolean }>(`count/${r.name}?${state.selection}`),
    placeholderData: keepPreviousData,
  });
  useEffect(() => {
    for (const row of page.data?.rows ?? []) rememberTitles(row.links);
  }, [page.data]);

  /** Changes the address. Going back to the first page is right for anything but paging. */
  const change = (
    edit: (params: URLSearchParams) => void,
    { replace = false, keepPage = false } = {},
  ) => {
    const params = new URLSearchParams(location.search);
    if (!keepPage) params.delete("offset");
    edit(params);
    // An address without anything in it opens with their first view, which may have filters.
    if (!params.size && opensWithView) params.set(VIEW, ALL);
    const next = params.size ? `?${params}` : "";
    if (next !== location.search) go(location.pathname + next, replace);
  };
  const setItems = (items: FilterItem[]) =>
    change((params) => {
      for (const name of new Set(params.keys())) if (isFilter(name)) params.delete(name);
      for (const [name, value] of filterParams(filtersOf(items))) params.append(name, value);
    });
  const queryAt = (offset: number) => {
    const params = new URLSearchParams(state.query);
    offset > 0 ? params.set("offset", String(offset)) : params.delete("offset");
    return params.toString();
  };
  return {
    ...state,
    page,
    rows: page.data?.rows ?? [],
    total: total.data,
    filtered: state.items.length > 0 || state.search !== "" || state.broken,
    setItems,
    setSearch: (term: string) =>
      change((p) => (term ? p.set("search", term) : p.delete("search")), { replace: true }),
    setSort: (column: string, dir: "asc" | "desc") =>
      change(
        (p) => {
          p.set("sort", column);
          p.set("dir", dir);
        },
        { replace: true },
      ),
    clear: () =>
      change((p) => {
        for (const name of new Set(p.keys())) {
          if (isFilter(name) || name === "search") p.delete(name);
        }
      }),
    setOffset: (offset: number) =>
      change((p) => (offset > 0 ? p.set("offset", String(offset)) : p.delete("offset")), {
        keepPage: true,
      }),
    setFull: (full: boolean) =>
      change((p) => (full ? p.set("view", "full") : p.delete("view")), {
        replace: true,
        keepPage: true,
      }),
    /** Reads another page of the same list without showing it yet. */
    rowsAt: (offset: number) =>
      client.fetchQuery({ queryKey: key(queryAt(offset)), queryFn: () => read(queryAt(offset)) }),
  };
}
export type List = ReturnType<typeof useList>;
