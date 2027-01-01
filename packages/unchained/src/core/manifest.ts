import { z } from "zod";
import { human } from "./access.ts";
import type { Resource, Rule } from "./compile.ts";
import type { Actor, Human } from "./define.ts";
import type { Format } from "./display.ts";
import { OPERATORS_BY_KIND, type Operator } from "./filters.ts";
import { keysOf, rightsOf } from "./import-rules.ts";
import { isHidden } from "./input.ts";
import type { Kernel } from "./kernel.ts";
import { inputLinks } from "./links.ts";
import { relatedLists } from "./related.ts";
import type { Column } from "./schema.ts";
import { fixedValues, limitsOf } from "./scope.ts";
import { type Tone, tonesOf } from "./status.ts";
import { titleColumn, titleParts } from "./titles.ts";
import { labelFor, singularOf } from "./words.ts";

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

function operators(c: Column) {
  if (c.sensitive || c.compute) return [];
  const all = Object.entries(OPERATORS_BY_KIND[c.kind]) as [Operator, string][];
  return all.map(([op, label]) => ({ op, label }));
}

const approval = (a: Rule) => (a.approval ? (a.approval.when ? "sometimes" : "always") : "never");

/** A mistake in one scope must not take the whole app away. Its own list says what is wrong. */
function presets(r: Resource, h: Human) {
  try {
    return fixedValues(limitsOf(r, h));
  } catch {
    return {};
  }
}

/** What the UI needs to draw itself, limited to what this person may see and do. */
export const manifest = (kernel: Kernel, actor: Actor) => {
  const readable = kernel.access.readable(actor);
  const canOpen = (name?: string) => readable.some((r) => r.name === name);
  /**
   * Leaves out links to records this person can't choose from, because saving would fail. Null
   * if nothing useful is left of the form.
   */
  const form = (r: Resource, a: Rule): Field[] | null => {
    const all = fields(r, a);
    const usable = all.filter(
      (f) => (!f.link || canOpen(f.link)) && kernel.access.canFill(actor, r, a, f.name),
    );
    const broken = all.some((f) => f.required && !usable.includes(f));
    return broken || (all.length && !usable.length) ? null : usable;
  };

  const creating = (r: Resource) => {
    const a = r.creation;
    if (!a || !kernel.access.canAct(actor, r, a)) return null;
    const open = form(r, a);
    if (!open) return null;
    const scope = presets(r, human(actor));
    return {
      label: a.label,
      description: a.description,
      approval: approval(a),
      mfa: !!a.mfa,
      fields: open.map((f) =>
        Object.hasOwn(scope, f.name) ? { ...f, preset: String(scope[f.name]) } : f,
      ),
    };
  };

  const importing = (r: Resource) => {
    const h = human(actor);
    const rights = actor.kind === "human" ? rightsOf(kernel.access, h, r) : null;
    const create = rights?.create ? creating(r) : null;
    const changing = (rights?.edit && form(r, rights.edit)) ?? [];
    if (!rights || (!create && !changing.length)) return null;
    const both = Map.groupBy([...(create?.fields ?? []), ...changing], (f) => f.name);
    const rules = [r.import, rights.create, rights.edit].filter((x) => !!x);
    return {
      mfa: rules.some((x) => x.mfa),
      approval: rules.some((x) => x.approval && !x.approval.when)
        ? ("always" as const)
        : rules.some((x) => x.approval)
          ? ("sometimes" as const)
          : ("never" as const),
      creates: !!create,
      changes: changing.length > 0,
      /** What a file can fill in. `required` is about new records. */
      fields: [...both.values()].flatMap(([f]) => {
        if (!f) return [];
        const made = create?.fields.find((x) => x.name === f.name);
        return {
          ...f,
          required: !!made?.required && !made.nullable && made.preset === undefined,
          creates: !!made,
          changes: changing.some((x) => x.name === f.name),
        };
      }),
      /** Columns that can tell which record a row is about. */
      keys: keysOf(r),
      /** What WHOLE_KEY stands for, if that is one of them. */
      wholeKey: r.keys.map((k) => k.name),
    };
  };

  return readable.map((r) => ({
    name: r.name,
    label: r.label,
    /** One of them, in the middle of a sentence: "order item". */
    singular: r.singular ?? singularOf(r.label) ?? "record",
    ...(r.group ? { group: r.group } : {}),
    description: r.description ?? "",
    /** Null if it is made from more than one column. */
    title: titleColumn(r),
    titleFrom: titleParts(r),
    searchable: !!r.search?.length,
    sort: r.sort ?? { column: r.keys[0].name, direction: "asc" as const },
    columns: r.cols.map((c) => ({
      name: c.name,
      label: c.label,
      kind: c.kind,
      sensitive: c.sensitive,
      // The parts of a longer key are what the record is about, such as who is in which team.
      primary: r.keys.length === 1 && c === r.keys[0],
      operators: operators(c),
      sortable: !c.sensitive && !c.compute,
      ...(c.options ? { options: c.options } : {}),
      ...(c.optionLabels ? { optionLabels: c.optionLabels } : {}),
      ...(c.tones ? { tones: c.tones } : {}),
      ...(c.help ? { help: c.help } : {}),
      ...(c.format ? { format: c.format } : {}),
      ...(c.format === "image" ? { imageHosts: kernel.app.imageHosts ?? [] } : {}),
      ...(canOpen(r.linked.get(c.name)?.name) ? { link: r.linked.get(c.name)?.name } : {}),
    })),
    actions: Object.entries(r.allActions).flatMap(([key, a]) => {
      const fields = kernel.access.canAct(actor, r, a) ? form(r, a) : null;
      if (!fields) return [];
      return {
        key,
        label: a.label,
        description: a.description,
        danger: !!a.danger,
        mfa: !!a.mfa,
        bulk: !!a.bulk,
        approval: approval(a),
        fields,
      };
    }),
    create: creating(r),
    export: kernel.access.canExport(actor, r) ? { mfa: !!r.export?.mfa } : null,
    import: importing(r),
    related: relatedLists(kernel.access, actor, r, readable),
  }));
};
export type Manifest = ReturnType<typeof manifest>;
