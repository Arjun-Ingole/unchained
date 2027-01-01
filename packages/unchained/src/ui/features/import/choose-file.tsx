import { FileUp } from "lucide-react";
import { useRef, useState } from "react";
import { csvLine } from "../../../core/export.ts";
import { MAX_IMPORT } from "../../../core/import-file.ts";
import { inSentence } from "../../../core/words.ts";
import { Button, cx, FormError, Icon } from "../../components/index.ts";
import { saveFile } from "../../lib/api.ts";
import { list } from "../../lib/format.ts";
import type { Resource } from "../../lib/types.ts";
import type { ImportInfo } from "./mapping.ts";

/** The first step: a file dropped here or picked, and what should be in it. */
export function ChooseFile({
  resource: r,
  info,
  error,
  onChoose,
}: {
  resource: Resource;
  info: ImportInfo;
  error: Error | null;
  onChoose: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const required = info.fields.filter((f) => f.required).map((f) => f.label);
  const does =
    info.creates && info.changes
      ? "Add new records, change existing ones, or both."
      : info.creates
        ? "Add new records."
        : "Change existing records.";
  return (
    <div className="mx-auto max-w-xl space-y-4 px-4 py-6 sm:py-10">
      <div>
        <h2 className="text-display font-semibold">Import {inSentence(r.label)}</h2>
        <p className="mt-1 text-ink-2">
          {does} You see everything that will happen before anything is saved.
        </p>
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: dropping is extra; the button does the same */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const [file] = e.dataTransfer.files;
          if (file) onChoose(file);
        }}
        className={cx(
          "flex flex-col items-center rounded-lg border border-dashed px-6 py-10 text-center transition-colors",
          over ? "border-focus bg-accent-soft" : "border-line-control bg-canvas",
        )}
      >
        <Icon of={FileUp} className="size-6 text-ink-3" />
        <p className="mt-3 font-medium">
          <span className="pointer-coarse:hidden">Drop a CSV file here, or</span>
          <span className="hidden pointer-coarse:inline">Choose a CSV file</span>
        </p>
        <Button tone="primary" className="mt-3" onClick={() => input.current?.click()}>
          Choose a file
        </Button>
        <p className="mt-3 text-ink-3">Up to {MAX_IMPORT.toLocaleString()} rows at a time</p>
        <input
          ref={input}
          type="file"
          accept=".csv,.tsv,.txt,text/csv,text/plain"
          aria-label="CSV file"
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            const file = e.target.files?.[0];
            // Choosing the same file again after fixing it has to count too.
            e.target.value = "";
            if (file) onChoose(file);
          }}
        />
      </div>
      <FormError error={error} />
      <div className="text-ink-2">
        <p>
          The first row holds the names of the columns.
          {required.length > 0 && ` New records need ${list(required)}.`}
        </p>
        <Button
          tone="ghost"
          size="sm"
          className="-ml-2 mt-1"
          onClick={() => {
            const names = info.fields.filter((f) => f.creates || !info.creates).map((f) => f.label);
            saveFile(
              new Blob([`\uFEFF${csvLine(names)}`], { type: "text/csv" }),
              `${r.name}-template.csv`,
            );
          }}
        >
          Download an empty file with these columns
        </Button>
      </div>
    </div>
  );
}
