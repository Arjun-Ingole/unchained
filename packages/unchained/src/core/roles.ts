import type { AppDef, Role } from "./define.ts";

/** The settings in a definition whose value is a list of roles. */
const ROLE_LISTS = new Set(["read", "access", "by"]);

/** Settings that name roles for each column. A resource could have the same name. */
const isByColumn = (key: string, value: unknown) =>
  (key === "sensitive" || key === "only") &&
  Object.values(value ?? {}).every((roles) => Array.isArray(roles));

function collect(node: unknown, into: Set<Role>): void {
  // Only plain objects are part of a definition. Skips input schemas, databases and the like.
  if (typeof node !== "object" || node === null) return;
  if (Object.getPrototypeOf(node) !== Object.prototype) return;
  for (const [key, value] of Object.entries(node)) {
    if (ROLE_LISTS.has(key) && Array.isArray(value)) for (const role of value) into.add(role);
    else if (isByColumn(key, value)) {
      for (const role of Object.values(value as Record<string, Role[]>).flat()) into.add(role);
    } else collect(value, into);
  }
}

/** Every role the definition gives some access to. Only these can be given to people. */
export function knownRoles({ databases: _, ...def }: AppDef): Set<Role> {
  const roles = new Set<Role>([...def.auditors, ...(def.admins ?? [])]);
  collect(def, roles);
  for (const role of def.requireMfa ?? []) {
    // A misspelled role here would quietly leave people without two-factor.
    if (!roles.has(role)) throw new Error(`requireMfa: no part of the app uses role "${role}"`);
  }
  return new Set([...roles].sort());
}
