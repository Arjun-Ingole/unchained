import { z } from "zod";
import type { Resource } from "./compile.ts";

interface Json {
  type?: string;
  $ref?: string;
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, Json>;
  additionalProperties?: boolean | Json;
  items?: Json | boolean;
  prefixItems?: Json[];
  anyOf?: Json[];
  oneOf?: Json[];
  allOf?: Json[];
  $defs?: Record<string, Json>;
}

/** Every field name in a schema. Throws where a value could hold anything at all. */
function namesIn(s: Json, names: Set<string>, path: string): void {
  const open = () => {
    throw new Error(`output has to list every field agents get, and "${path}" can hold anything`);
  };
  for (const [name, d] of Object.entries(s.$defs ?? {})) namesIn(d, names, name);
  if (s.$ref || s.enum || s.const !== undefined) return;
  const options = s.anyOf ?? s.oneOf ?? s.allOf;
  if (options) {
    for (const o of options) namesIn(o, names, path);
  } else if (s.type === "object") {
    if (s.additionalProperties !== false) open();
    for (const [name, p] of Object.entries(s.properties ?? {})) {
      names.add(name);
      namesIn(p, names, `${path}.${name}`);
    }
  } else if (s.type === "array") {
    // A tuple can have both: its fixed places, and a type for everything after them.
    const items = [...(s.prefixItems ?? []), ...(typeof s.items === "object" ? [s.items] : [])];
    if (!items.length || s.items === true) open();
    for (const i of items) namesIn(i, names, `${path}[]`);
  } else if (!s.type) open();
}

/** Checks at startup that what agents get is fully described, and names no sensitive column. */
export function checkOutput(output: z.ZodType, uses: Resource[]): void {
  const names = new Set<string>();
  namesIn(
    z.toJSONSchema(output, { io: "output", unrepresentable: "any" }) as Json,
    names,
    "output",
  );
  for (const r of uses) {
    for (const column of Object.keys(r.sensitive ?? {})) {
      if (names.has(column)) {
        throw new Error(`output has "${column}", which is sensitive in "${r.name}"`);
      }
    }
  }
}

/** What an agent gets: only the fields that `output` lists, whatever the code returned. */
export function forAgent(name: string, output: z.ZodType, result: unknown): unknown {
  const parsed = output.safeParse(result);
  if (parsed.success) return parsed.data;
  // Names the place but never the value, because this ends up in the server's log.
  const where = parsed.error.issues[0]?.path.join(".") || "the result";
  throw new Error(`Endpoint "${name}" returned something its output doesn't allow, at ${where}`);
}
