import { useMutation } from "@tanstack/react-query";
import { Eye } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button, Changes, Data, FormError, Link } from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { words } from "../../lib/format.ts";
import type { ChangeRequest, Column, Me } from "../../lib/types.ts";
import { Cell, recordPath } from "../records/cell.tsx";
import { InputValue } from "../records/given.tsx";
import { ENDPOINT } from "./requests.ts";

const HIDDEN = "Hidden in requests, because it is sensitive";

const Section = ({
  title,
  record,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  /** Adds the way to the record this is about. */
  record?: ChangeRequest | undefined;
  children: ReactNode;
}) => (
  <section>
    <div className="mb-1.5 flex items-center gap-3">
      <h3 className="mr-auto font-medium">{title}</h3>
      {action}
      {record?.record && (
        <Link
          to={recordPath(record.resource, record.record)}
          className="rounded-sm text-ink-2 hover:text-ink hover:underline"
        >
          Open the record
        </Link>
      )}
    </div>
    {children}
  </section>
);

const Line = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex gap-3 py-1">
    <dt className="w-28 shrink-0 break-words text-ink-3">{label}</dt>
    <dd className="min-w-0 flex-1 whitespace-pre-wrap break-words">{children}</dd>
  </div>
);

/** What the request would do, and the record around it. */
export function RequestDetails({ request, me }: { request: ChangeRequest; me: Me }) {
  // Kept here only, so the values are gone as soon as this request is closed.
  const [seen, setSeen] = useState<Record<string, unknown> | null>(null);
  const reveal = useMutation({
    mutationFn: async () =>
      setSeen(await api<Record<string, unknown>>(`requests/${request.id}/reveal`, "POST")),
  });
  const r = seen ? { ...request, input: { ...request.input, ...seen } } : request;
  const show = request.canReveal && !seen && (
    <Button
      size="sm"
      icon={Eye}
      loading={reveal.isPending}
      onClick={() => reveal.mutate()}
      title="Looking is noted in the audit log"
    >
      Show hidden values
    </Button>
  );
  const failed = <FormError error={reveal.error} />;
  if (!r.readable) {
    return (
      <p className="text-ink-2">
        What was asked for can't be read any more, so this can only be rejected.
      </p>
    );
  }
  if (r.resource === ENDPOINT) {
    return Object.keys(r.input).length ? (
      <Section title="Details" action={show}>
        <Data value={r.input} />
        {failed}
      </Section>
    ) : null;
  }
  const resource = me.resources.find((x) => x.name === r.resource);
  const columns: Column[] = resource?.columns ?? [];
  const column = (name: string) => columns.find((c) => c.name === name);
  const fields = r.creates
    ? resource?.create?.fields
    : resource?.actions.find((a) => a.key === r.action)?.fields;
  const label = (name: string) =>
    fields?.find((f) => f.name === name)?.label ?? column(name)?.label ?? words(name);
  const cell = (name: string, value: unknown, side: "from" | "to") => (
    <Cell
      column={column(name)}
      value={value}
      link={(side === "from" ? r.links.current : r.links.input)[name]}
      record={side === "from" ? r.current : { ...r.current, ...r.input }}
      exact
      hidden={HIDDEN}
    />
  );
  // Only an edit or a new record sets columns. Another action may use the same name differently.
  const edits = r.action === "edit";
  const input = Object.entries(r.input);
  const context = columns.filter(
    (c) => !c.primary && c.name !== resource?.title && !(edits && c.name in r.input),
  );
  return (
    <>
      {input.length > 0 && (
        <Section
          title={edits ? "Changes" : r.creates ? "New record" : "Details"}
          record={r.creates ? r : undefined}
          action={show}
        >
          {edits && r.status === "pending" ? (
            <Changes
              changes={Object.fromEntries(
                input.map(([name, to]) => [name, { from: r.current[name], to }]),
              )}
              columns={columns}
              show={cell}
            />
          ) : (
            <dl>
              {input.map(([name, value]) => (
                <Line key={name} label={label(name)}>
                  {edits || r.creates || r.links.input[name] ? (
                    cell(name, value, "to")
                  ) : (
                    <InputValue field={fields?.find((f) => f.name === name)} value={value} />
                  )}
                </Line>
              ))}
            </dl>
          )}
          {failed}
        </Section>
      )}
      {!r.creates && context.length > 0 && (
        <Section title="The record now" record={r}>
          <dl>
            {context.map((c) => (
              <Line key={c.name} label={c.label}>
                {cell(c.name, r.current[c.name], "from")}
              </Line>
            ))}
          </dl>
        </Section>
      )}
    </>
  );
}
