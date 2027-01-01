import { z } from "zod";
import type { Resource, Rule } from "./compile.ts";
import type { Format } from "./display.ts";
import { isHidden } from "./input.ts";
import { inputLinks } from "./links.ts";
import type { Column } from "./schema.ts";
import { type Tone, tonesOf } from "./status.ts";
import { labelFor } from "./words.ts";

export interface Field {
  name: string;
  label: string;
  type: "text" | "longtext" | "number" | "boolean" | "date" | "datetime" | "enum" | "json" | "list";
  /** The input expects a real number rather than numeric text, or a list of them. */
  numeric?: boolean;
  required: boolean;
  nullable: boolean;
  /** A list of numbers. */
  numbers?: boolean;
  /** The choices, or those for each item of a list. */
  options?: string[];
  /** What to call the choices, where that differs. */
  optionLabels?: Record<string, string>;
  /** How good each choice is, if they are a status. */
  tones?: Record<string, Tone>;
  /** What someone needs to know to fill it in. */
  help?: string;
  format?: Format;
  /** The resource to choose a record from. Get the choices from /api/choices/<resource>. */
  link?: string;
  /** A starting value, set when the person's own row scope already decides it. */
  preset?: string;
  /** Never logged, and hidden in requests. */
  hidden?: boolean;
}

interface Json {
  type?: string | string[];
  format?: string;
  enum?: string[];
  items?: Json;
  anyOf?: Json[];
  maxLength?: number;
  description?: string;
  properties?: Record<string, Json>;
  required?: string[];
}

/**
 * An input schema as JSON. Dates and times with an offset have no name in JSON schema, and dates
 * parsed from text no type at all, so both are marked here.
 */
function describe(input: NonNullable<Rule["input"]>): Json {
  return z.toJSONSchema(input, {
    ...{ io: "input", unrepresentable: "any" },
    override: ({ zodSchema, jsonSchema }) => {
      const def = zodSchema._zod.def as { type: string; format?: string };
      if (def.type === "date" || (def.type === "string" && def.format === "datetime")) {
        Object.assign(jsonSchema, { type: "string", format: "date-time" });
      }
    },
  }) as Json;
}

/** Takes "or null" off a schema, however it was written. */
function withoutNull(prop: Json): { s: Json; nullable: boolean } {
  if (Array.isArray(prop.type)) {
    const types = prop.type.filter((t) => t !== "null");
    const s = { ...prop, type: types.length === 1 ? (types[0] as string) : types };
    return { s, nullable: types.length < prop.type.length };
  }
  const others = prop.anyOf?.filter((x) => x.type !== "null") ?? [];
  const nullable = !!prop.anyOf && others.length < prop.anyOf.length;
  return { s: nullable && others.length === 1 ? (others[0] as Json) : prop, nullable };
}

function typeOf(s: Json, c: Column | undefined): Field["type"] {
  const kind = c?.kind;
  if (kind === "json") return "json";
  if (s.type === "array") return isPlain(s.items) ? "list" : "json";
  if (s.enum) return "enum";
  if (s.type === "boolean") return "boolean";
  if (s.type === "number" || s.type === "integer" || kind === "number") return "number";
  if (s.format === "date") return "date";
  if (s.format === "date-time") return "datetime";
  if (c?.format === "multiline") return "longtext";
  return (s.maxLength ?? 0) > 200 && !kind ? "longtext" : "text";
}
/** Whether a list's items can be typed one by one. */
const isPlain = (items?: Json) => /^(string|number|integer)$/.test(String(items?.type));

/** Describes an action's input so the UI can draw a form for it. */
export function fields(r: Resource, a: Rule): Field[] {
  if (!a.input) return [];
  const schema = describe(a.input);
  const linked = inputLinks(r, a);
  return Object.entries(schema.properties ?? {}).map(([name, prop]) => {
    const { s, nullable } = withoutNull(prop);
    const link = linked.get(name)?.name;
    const column = r.all.get(name);
    const options = s.enum ?? s.items?.enum;
    const tones =
      column?.kind === "enum" ? column.tones : tonesOf({ name, options: options ?? [] });
    const numeric = /^(number|integer)$/.test(String(s.items?.type ?? s.type));
    return {
      name,
      label: prop.description ?? column?.label ?? labelFor(name, typeOf(s, column)),
      type: typeOf(s, column),
      numeric,
      nullable,
      required: !!schema.required?.includes(name),
      ...(s.type === "array" && (numeric || column?.items === "number") ? { numbers: true } : {}),
      ...(options ? { options } : {}),
      ...(options && column?.optionLabels ? { optionLabels: column.optionLabels } : {}),
      ...(options && tones ? { tones } : {}),
      ...(column?.help ? { help: column.help } : {}),
      ...(column?.format ? { format: column.format } : {}),
      ...(link ? { link } : {}),
      ...(isHidden(r, a, name) ? { hidden: true } : {}),
    };
  });
}
