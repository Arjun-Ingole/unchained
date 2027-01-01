import { Data, Link, Value } from "../../components/index.ts";
import { words } from "../../lib/format.ts";
import { useMe } from "../../lib/hooks.ts";
import type { Column, Field, Resource } from "../../lib/types.ts";
import { recordPath } from "./cell.tsx";
import type { Titles } from "./filters.ts";

const fieldsOf = (r: Resource, action: string | undefined): Field[] =>
  (action === "create" ? r.create?.fields : r.actions.find((a) => a.key === action)?.fields) ?? [];

/** A field of a form as the column its value would be in. */
const asColumn = (f: Field): Column => ({
  ...{ name: f.name, label: f.label, kind: f.type === "longtext" ? "text" : f.type },
  ...{ sensitive: !!f.hidden, primary: false, operators: [], sortable: false },
  ...(f.options ? { options: f.options } : {}),
  ...(f.optionLabels ? { optionLabels: f.optionLabels } : {}),
  ...(f.tones ? { tones: f.tones } : {}),
  ...(f.format ? { format: f.format } : {}),
});

/** What was filled in, as its field would show it. `title` is that of a linked record. */
export function InputValue({
  field: f,
  column = f && asColumn(f),
  value,
  title,
}: {
  /** Left out for people who can't run the action, who don't get its form. */
  field?: Field | undefined;
  column?: Column | undefined;
  value: unknown;
  title?: string | undefined;
}) {
  if (String(value).startsWith("••")) return <span className="text-ink-3">Hidden</span>;
  if (title) return title;
  // An action can take any shape, such as a list of things.
  if (typeof value === "object" && f?.type !== "list") return <Data value={value} />;
  return <Value column={column} value={value} exact={column?.kind === "datetime"} />;
}

/** The linked records that an action was given, as pairs of their resource and key. */
export const linkedInput = (
  r: Resource,
  action: string | undefined,
  given: Record<string, unknown>,
): [string, unknown][] =>
  fieldsOf(r, action).flatMap((f) => (f.link && f.name in given ? [[f.link, given[f.name]]] : []));

/** What someone filled in when they ran an action. */
export function Given({
  resource: r,
  action,
  given,
  titles,
}: {
  resource: Resource;
  action: string | undefined;
  given: Record<string, unknown>;
  titles: Titles;
}) {
  const names = Object.keys(given);
  if (!names.length) return null;
  const fields = fieldsOf(r, action);
  return (
    <dl className="mt-1.5 space-y-1">
      {names.map((name) => {
        // Someone who may not run the action doesn't get its form. Its columns help a bit.
        const f = fields.find((x) => x.name === name);
        const column = f ? asColumn(f) : r.columns.find((c) => c.name === name);
        const value = given[name];
        const title = f?.link ? titles[f.link]?.[String(value)] : undefined;
        return (
          <div key={name} className="flex gap-3">
            <dt className="w-28 shrink-0 break-words text-ink-3">{column?.label ?? words(name)}</dt>
            <dd className="min-w-0 flex-1 whitespace-pre-wrap break-words">
              <InputValue field={f} column={column} value={value} title={title} />
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** The records of other resources that a change added, as links to them. */
export function Added({
  records,
  titles,
}: {
  records: { resource: string; record: string }[];
  titles: Titles;
}) {
  const resources = useMe()?.resources;
  return records.map(({ resource, record }) => {
    const label = resources?.find((x) => x.name === resource)?.label;
    const title = titles[resource]?.[record];
    return (
      <p key={`${resource} ${record}`} className="mt-1 text-ink-2">
        Added to {label ?? resource}
        {title && (
          <>
            {": "}
            <Link
              to={recordPath(resource, record)}
              className="rounded-sm text-ink underline decoration-line-strong decoration-1 underline-offset-[3px] hover:decoration-ink-3"
            >
              {title}
            </Link>
          </>
        )}
      </p>
    );
  });
}
