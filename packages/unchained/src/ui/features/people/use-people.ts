import { useQuery } from "@tanstack/react-query";
import type { Person } from "../../../store/people.ts";
import { api } from "../../lib/api.ts";

export type { Person };
export interface Directory {
  people: Person[];
  /** Every role the app knows. */
  roles: string[];
  /** The roles that may manage people. */
  admins: string[];
}
export const usePeople = () =>
  useQuery({ queryKey: ["people"], queryFn: () => api<Directory>("people") });

export const personPath = (id: string) => `people/${encodeURIComponent(id)}`;
