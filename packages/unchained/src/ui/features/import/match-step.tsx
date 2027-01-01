import { ArrowRight, TriangleAlert } from "lucide-react";
import { Button, FormError, Icon, Segmented, Select } from "../../components/index.ts";
import { count, list } from "../../lib/format.ts";
import type { Resource } from "../../lib/types.ts";
import { type ImportInfo, type Target, targetsOf } from "./mapping.ts";
import { columnsOf } from "./rows.ts";
import type { ImportState } from "./use-import.ts";

const MODES = [
  { value: "both", label: "Add and change" },
  { value: "create", label: "Only add" },
  { value: "update", label: "Only change" },
] as const;
const SAMPLES = 3;

/** What stops the check from starting, in words. */
function missing(state: ImportState, info: ImportInfo): string | null {
  const { setup } = state;
  if (!setup) return null;
  const columns = columnsOf(setup.mapping);
  if (!columns.length) return "Choose where at least one column goes.";
  const needed = info.fields.filter((f) => f.required && !columns.includes(f.name));
  if (setup.mode === "create" && needed.length) {
    return `New records need ${list(needed.map((f) => f.label))}. Choose the column for ${needed.length > 1 ? "each" : "it"}.`;
  }
  if (setup.mode !== "create" && !setup.key) {
    return "Choose what to match by, so the right records are changed.";
  }
  return null;
}

/** The second step: what the file is for, and where each of its columns goes. */
export function MatchStep({
  state,
  resource: r,
  info,
}: {
  state: ImportState;
  resource: Resource;
  info: ImportInfo;
}) {
  const { file, setup, unsure, progress } = state;
  if (!file || !setup) return null;
  const targets = targetsOf(r, info, setup.mode);
  const columns = columnsOf(setup.mapping);
  const has = (...types: string[]) =>
    targets.some((t) => columns.includes(t.name) && types.includes(t.field.type));
  const keys = targets.filter((t) => info.keys.includes(t.name) && columns.includes(t.name));
  const problem = missing(state, info);
  const needed = info.fields.filter((f) => f.required && !columns.includes(f.name));
  const ignored = setup.mapping.filter((x) => x === null).length;
  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6">
      <div>
        <h2 className="text-display font-semibold">What goes where</h2>
        <p className="mt-1 text-ink-2">
          {state.name}, {count(file.lines.length, "row")}
        </p>
      </div>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
        {info.creates && info.changes && (
          <div>
            <p className="mb-1 font-medium text-ink-2">What should this file do?</p>
            <Segmented
              label="What should this file do?"
              value={setup.mode}
              onChange={state.setMode}
              options={[...MODES]}
            />
          </div>
        )}
        <Select
          label="Match by"
          className="w-full sm:w-56"
          value={setup.key}
          clearable
          placeholder={setup.mode === "create" ? "Don't look for copies" : "Choose a column"}
          onChange={state.setKey}
          options={keys.map((t) => ({ value: t.name, label: t.label }))}
          hint={
            setup.mode === "create"
              ? "Rows that exist already are then left out."
              : "How a row finds its record."
          }
        />
      </div>
      <section aria-label="Columns">
        <div className="hidden gap-3 border-b border-line pb-1.5 text-ink-3 sm:grid sm:grid-cols-[1fr_16px_224px]">
          <span>In the file</span>
          <span />
          <span>Goes into</span>
        </div>
        <ul>
          {file.headers.map((h, i) => (
            <li
              key={h}
              className="grid items-center gap-x-3 gap-y-1.5 border-b border-line/60 py-2.5 sm:grid-cols-[1fr_16px_224px]"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">{h}</p>
                <p className="truncate text-ink-3">{samplesOf(file.lines, i) || "Empty"}</p>
              </div>
              <Icon of={ArrowRight} className="size-3.5 text-ink-3 max-sm:hidden" />
              <Select
                aria-label={`${h} goes into`}
                value={setup.mapping[i] ?? null}
                clearable
                placeholder="Leave out"
                onChange={(name) => state.setTarget(i, name)}
                options={targets.map(optionOf)}
              />
            </li>
          ))}
        </ul>
      </section>
      {(has("number") || has("date", "datetime")) && (
        <div className="flex flex-wrap gap-4">
          {has("number") && (
            <Select
              label="Numbers look like"
              className="w-full sm:w-56"
              value={setup.formats.decimal}
              onChange={(decimal) => state.setFormats({ ...setup.formats, decimal })}
              options={[
                { value: ".", label: "1,234.50" },
                { value: ",", label: "1.234,50" },
              ]}
              hint={unsure.decimal ? <Look /> : undefined}
            />
          )}
          {has("date", "datetime") && (
            <Select
              label="Dates like 03/04 are"
              className="w-full sm:w-56"
              value={setup.formats.dates}
              onChange={(dates) => state.setFormats({ ...setup.formats, dates })}
              options={[
                { value: "dmy", label: "3 April (day first)" },
                { value: "mdy", label: "March 4 (month first)" },
              ]}
              hint={unsure.dates ? <Look /> : undefined}
            />
          )}
        </div>
      )}
      <div className="space-y-3">
        <ul className="space-y-1 text-ink-2">
          {setup.mode !== "create" && <li>An empty cell leaves the value of a record as it is.</li>}
          {setup.mode === "both" && needed.length > 0 && (
            <li>
              Rows for new records will have a problem, because {list(needed.map((f) => f.label))}{" "}
              {needed.length > 1 ? "aren't" : "isn't"} in the file.
            </li>
          )}
          {ignored > 0 && <li>{count(ignored, "column")} of the file will be left out.</li>}
        </ul>
        <FormError error={state.error} />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            tone="primary"
            loading={progress !== null}
            disabled={!!problem}
            onClick={() => void state.check()}
          >
            Check the file
          </Button>
          <Button tone="ghost" onClick={state.back}>
            {progress === null ? "Choose another file" : "Stop"}
          </Button>
          {progress !== null && <Progress value={progress} />}
          {problem && <p className="text-ink-3">{problem}</p>}
        </div>
      </div>
    </div>
  );
}

const optionOf = (t: Target) => ({ value: t.name, label: t.label });

const samplesOf = (lines: { cells: string[] }[], i: number) => {
  const found = new Set<string>();
  for (const { cells } of lines) {
    const text = cells[i]?.trim();
    if (text) found.add(text.length > 40 ? `${text.slice(0, 40)}…` : text);
    if (found.size === SAMPLES) break;
  }
  return [...found].join(" · ");
};

const Look = () => (
  <span className="flex items-center gap-1.5 text-warn">
    <Icon of={TriangleAlert} className="size-3" /> The file fits both. Please check this.
  </span>
);

const Progress = ({ value }: { value: number }) => (
  <div className="flex items-center gap-2.5 text-ink-2">
    <div
      role="progressbar"
      aria-label="Checking the file"
      aria-valuenow={Math.round(value * 100)}
      className="h-1.5 w-32 overflow-hidden rounded-full bg-active"
    >
      <div
        className="h-full rounded-full bg-accent-solid transition-[width]"
        style={{ width: `${value * 100}%` }}
      />
    </div>
    <span className="tabular-nums">{Math.round(value * 100)}%</span>
  </div>
);
