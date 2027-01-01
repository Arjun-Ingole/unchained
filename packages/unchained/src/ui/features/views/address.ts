import type { View } from "../../../core/views.ts";

/** In the address: the view a list is shown in, or that it is shown without one. */
export const VIEW = "v";
export const ALL = "all";

export const viewPath = (v: Pick<View, "id" | "resource" | "query">) =>
  `/r/${v.resource}?${v.query}${v.query && "&"}${VIEW}=${v.id}`;
export const allPath = (resource: string) => `/r/${resource}?${VIEW}=${ALL}`;

const parts = (query: string) =>
  [...new URLSearchParams(query)].map(([k, v]) => `${k}=${v}`).sort();
/** Whether two lists show the same records in the same order. */
export const sameQuery = (a: string, b: string) =>
  JSON.stringify(parts(a)) === JSON.stringify(parts(b));
