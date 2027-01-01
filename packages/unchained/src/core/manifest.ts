import { human } from "./access.ts";
import type { Resource, Rule } from "./compile.ts";
import type { Actor, Human } from "./define.ts";
import { type Field, fields } from "./fields.ts";
import { OPERATORS_BY_KIND, type Operator } from "./filters.ts";
import { keysOf, rightsOf } from "./import-rules.ts";
import type { Kernel } from "./kernel.ts";
import { relatedLists } from "./related.ts";
import type { Column } from "./schema.ts";
import { fixedValues, limitsOf } from "./scope.ts";
import { titleColumn, titleParts } from "./titles.ts";
import { singularOf } from "./words.ts";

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
