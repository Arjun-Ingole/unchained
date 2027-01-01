import { CircleAlert, Download } from "lucide-react";
import { useState } from "react";
import {
  Button,
  Empty,
  FormError,
  Icon,
  Table,
  TableHead,
  Tabs,
  Td,
  Th,
  Tr,
} from "../../components/index.ts";
import { saveFile } from "../../lib/api.ts";
import { useCommands } from "../../lib/commands.ts";
import { count } from "../../lib/format.ts";
import type { Resource } from "../../lib/types.ts";
import { reasonProblem } from "../records/form.ts";
import { Notices, ReasonField } from "../records/form-dialog.tsx";
import { type ImportInfo, targetsOf } from "./mapping.ts";
import { columnsOf, isReady, problemFile, type Reviewed } from "./rows.ts";
import { More, Name, RowsTable } from "./rows-table.tsx";
import type { ImportState } from "./use-import.ts";

const KINDS = [
  { value: "problem", label: "Problems" },
  { value: "create", label: "New" },
  { value: "update", label: "Changed" },
  { value: "same", label: "Already up to date" },
] as const;
type Kind = Reviewed["kind"];
const STEP = 100;

const say = (n: number) => count(n, "record");

/** The last step: everything that will happen and everything that is wrong. */
export function ReviewStep({
  state,
  resource: r,
  info,
}: {
  state: ImportState;
  resource: Resource;
  info: ImportInfo;
}) {
  const { checked, setup, saving } = state;
  const rows = checked?.rows ?? [];
  const byKind = Map.groupBy(rows, (x) => x.kind);
  const total = (kind: Kind) => byKind.get(kind)?.length ?? 0;
  const present = KINDS.filter((k) => total(k.value));
  const [picked, setPicked] = useState<Kind | null>(null);
  const [reason, setReason] = useState("");
  const [why, setWhy] = useState("");
  if (!setup || !checked) return null;
  const shown = present.find((k) => k.value === picked)?.value ?? present[0]?.value ?? "same";
  const ready = rows.filter(isReady).length;
  const bad = total("problem");
  const labels = new Map(targetsOf(r, info, setup.mode).map((t) => [t.name, t.label]));
  const fields = columnsOf(setup.mapping).map((name) => ({
    name,
    label: labels.get(name) ?? name,
  }));
  const submit = () => {
    const problem = reasonProblem(reason);
    setWhy(problem ?? "");
    if (problem) document.getElementById("f-reason")?.focus();
    else if (ready) void state.save(reason);
  };
  return (
    <div className="flex min-h-full flex-col">
      <Submit run={submit} />
      <div className="space-y-3 px-4 pb-1 pt-5">
        <h2 className="text-display font-semibold">{headline(rows, ready)}</h2>
        {state.refused > 0 && (
          <div role="alert" className="flex items-start gap-2 rounded-lg bg-bad-soft px-3 py-2">
            <Icon of={CircleAlert} className="mt-0.5 size-4 text-bad" />
            <p>
              <span className="font-medium">Nothing was saved.</span> {count(state.refused, "row")}{" "}
              couldn't be saved, so the others weren't either. They are under Problems now. Fix them
              in the file, or leave them out.
            </p>
          </div>
        )}
        {bad > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-ink-2">
            <p>
              {ready > 0
                ? `${count(bad, "row")} with problems will be left out.`
                : "No row can be imported as it is."}{" "}
              Get them as a file, fix them there and import that one.
            </p>
            <ProblemsButton state={state} labels={labels} />
          </div>
        )}
      </div>
      <Tabs
        label="Rows of the file"
        className="px-4"
        value={shown}
        onChange={setPicked}
        options={present.map((k) => ({ ...k, count: total(k.value) }))}
      >
        {shown === "problem" ? (
          <Problems rows={byKind.get("problem") ?? []} resource={r} labels={labels} />
        ) : (
          <RowsTable key={shown} resource={r} fields={fields} rows={byKind.get(shown) ?? []} />
        )}
      </Tabs>
      <div className="sticky bottom-0 mt-auto border-t border-line bg-panel px-4 py-4">
        <div className="max-w-xl space-y-3">
          {ready > 0 && (
            <>
              <ReasonField
                form={{
                  reason,
                  setReason: (v) => {
                    setReason(v);
                    setWhy("");
                  },
                  problems: why ? { reason: why } : {},
                }}
              />
              <Notices approval={checked.approval ? "always" : "never"} mfa={info.mfa} />
            </>
          )}
          <FormError error={state.error} />
          <div className="flex flex-wrap items-center gap-2">
            <Button tone="primary" loading={saving} disabled={!ready} onClick={submit}>
              {checked.approval ? `Send ${say(ready)} for approval` : `Import ${say(ready)}`}
            </Button>
            <Button tone="ghost" disabled={saving} onClick={state.back}>
              Back
            </Button>
            {ready > 1 && (
              <p className="text-ink-3">
                {saving ? "Saving. Keep this page open." : "Either all of them are saved, or none."}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function headline(rows: Reviewed[], ready: number): string {
  const make = rows.filter((x) => x.kind === "create").length;
  const change = ready - make;
  if (make && change) return `${say(make)} to add, ${change.toLocaleString()} to change`;
  if (make) return `${say(make)} to add`;
  if (change) return `${say(change)} to change`;
  return "Nothing to import yet";
}

/** Saves the rows with problems, with a last column that says what is wrong. */
export const ProblemsButton = ({
  state: { file, checked, name },
  labels,
}: {
  state: ImportState;
  labels: Map<string, string>;
}) => (
  <Button
    size="sm"
    icon={Download}
    onClick={() => {
      if (!file || !checked) return;
      const text = problemFile(file, checked.rows, labels);
      const base = name.replace(/\.\w+$/, "") || "import";
      saveFile(new Blob([text], { type: "text/csv" }), `${base}-problems.csv`);
    }}
  >
    Download rows with problems
  </Button>
);

function Problems({
  rows,
  resource: r,
  labels,
}: {
  rows: Reviewed[];
  resource: Resource;
  labels: Map<string, string>;
}) {
  const [limit, setLimit] = useState(STEP);
  if (!rows.length) return <Empty title="No problems" />;
  return (
    <>
      <div className="overflow-x-auto overscroll-x-contain">
        <Table label="Rows with problems">
          <TableHead>
            <Th align="right" className="w-14">
              Row
            </Th>
            <Th>Column</Th>
            <Th>Problem</Th>
            <Th>Record</Th>
          </TableHead>
          <tbody>
            {rows.slice(0, limit).flatMap((x) =>
              x.problems.map((p, i) => (
                <Tr key={`${x.row} ${p.column ?? ""} ${p.message}`}>
                  <Td align="right" className="text-ink-3">
                    {i ? "" : x.row}
                  </Td>
                  <Td className="font-medium">
                    {p.column ? (labels.get(p.column) ?? p.column) : "Whole row"}
                  </Td>
                  <Td className="!whitespace-normal">{p.message}</Td>
                  <Td>{i ? "" : x.title ? <Name row={x} resource={r} /> : ""}</Td>
                </Tr>
              )),
            )}
          </tbody>
        </Table>
      </div>
      <More shown={limit} of={rows.length} onMore={() => setLimit(limit + STEP)} />
    </>
  );
}

function Submit({ run }: { run: () => void }) {
  useCommands([{ label: "Import", keys: "mod+Enter", keyOnly: true, run }]);
  return null;
}
