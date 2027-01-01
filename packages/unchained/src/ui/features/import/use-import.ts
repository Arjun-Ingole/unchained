import { useEffect, useRef, useState } from "react";
import type { ImportResult } from "../../../core/imports.ts";
import { api } from "../../lib/api.ts";
import type { Resource } from "../../lib/types.ts";
import { plain } from "../records/form.ts";
import { refresh } from "../records/use-form.ts";
import { type CsvFile, decode, FileProblem, MAX_FILE, parseCsv } from "./csv.ts";
import {
  guessFormats,
  guessKey,
  guessMapping,
  type ImportInfo,
  keyOptions,
  targetsOf,
} from "./mapping.ts";
import {
  columnsOf,
  isReady,
  markCopies,
  merge,
  partsOf,
  type Reviewed,
  readRows,
  type Setup,
  toFile,
  withProblems,
} from "./rows.ts";

type Checked = { rows: Reviewed[]; approval: boolean };
type Result = Exclude<ImportResult, { status: "refused" }>;

/** The server's words are for programs. These are the same ones forms use. */
const worded = (rows: Reviewed[]) =>
  rows.map((x) => ({
    ...x,
    problems: x.problems.map((p) => ({ ...p, message: plain(p.message) })),
  }));

/** One file on its way in: reading it, saying what goes where, checking it and saving it. */
export function useImport(r: Resource, info: ImportInfo) {
  const [name, setName] = useState("");
  const [file, setFile] = useState<CsvFile | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [unsure, setUnsure] = useState({ decimal: false, dates: false });
  const [progress, setProgress] = useState<number | null>(null);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<Error | null>(null);
  /** Going back or leaving stops a check that is still running. */
  const run = useRef(0);
  useEffect(
    () => () => {
      run.current++;
    },
    [],
  );

  /** Guesses again whatever depends on where the columns go. */
  const withGuesses = (from: CsvFile, next: Omit<Setup, "formats">): Setup => {
    const found = guessFormats(from, next.mapping, targetsOf(r, info, next.mode));
    setUnsure({
      decimal: !!found.decimal && !found.decimal.sure,
      dates: !!found.dates && !found.dates.sure,
    });
    const formats = { decimal: found.decimal?.value ?? ".", dates: found.dates?.value ?? "dmy" };
    return { ...next, formats };
  };
  const start = (from: CsvFile, mode: Setup["mode"]): Setup => {
    const mapping = guessMapping(from.headers, targetsOf(r, info, mode));
    return withGuesses(from, { mode, mapping, key: guessKey(r, info, columnsOf(mapping)) });
  };

  const choose = async (given: File) => {
    setError(null);
    try {
      if (given.size > MAX_FILE) throw new FileProblem("This file is over 20 MB. Split it first.");
      const read = parseCsv(decode(new Uint8Array(await given.arrayBuffer())));
      setName(given.name);
      setFile(read);
      const mode = info.creates && info.changes ? "both" : info.creates ? "create" : "update";
      const first = start(read, mode);
      // Without anything to match by, every row can only be a new record.
      setSetup(mode === "both" && !first.key ? start(read, "create") : first);
    } catch (e) {
      setError(e instanceof FileProblem ? e : new FileProblem("This file couldn't be read."));
    }
  };

  const check = async () => {
    if (!file || !setup) return;
    const mine = ++run.current;
    setError(null);
    setRefused(0);
    setProgress(0);
    const read = readRows(file, setup, targetsOf(r, info, setup.mode));
    const answers: Checked = { rows: [], approval: false };
    try {
      for (const part of partsOf(read)) {
        const answer = await api<Checked>(`import/${r.name}/check`, "POST", toFile(setup, part));
        if (mine !== run.current) return;
        answers.rows.push(...answer.rows);
        answers.approval ||= answer.approval;
        setProgress(answers.rows.length / read.length);
      }
      const rows = worded(markCopies(merge(read, answers.rows), setup, info.wholeKey));
      setChecked({ ...answers, rows });
    } catch (e) {
      if (mine === run.current) setError(e as Error);
    } finally {
      if (mine === run.current) setProgress(null);
    }
  };

  const save = async (reason: string) => {
    if (!setup || !checked || saving) return;
    setError(null);
    setRefused(0);
    setSaving(true);
    try {
      const body = { file: toFile(setup, checked.rows.filter(isReady)), reason, source: name };
      const answer = await api<ImportResult>(`import/${r.name}`, "POST", body);
      if (answer.status === "refused") {
        setRefused(new Set(answer.problems.map((p) => p.row)).size);
        setChecked({ ...checked, rows: worded(withProblems(checked.rows, answer.problems)) });
      } else setResult(answer);
    } catch (e) {
      setError(e as Error);
    } finally {
      setSaving(false);
      refresh();
    }
  };

  return {
    ...{ name, file, setup, unsure, progress, checked, saving, refused, result, error },
    choose,
    check,
    save,
    setMode: (mode: Setup["mode"]) => file && setSetup(start(file, mode)),
    setKey: (key: string | null) => setup && setSetup({ ...setup, key }),
    setFormats: (formats: Setup["formats"]) => {
      if (setup) setSetup({ ...setup, formats });
      setUnsure({ decimal: false, dates: false });
    },
    /** A field can be filled in by one column only, so it is taken from the one that had it. */
    setTarget: (at: number, name: string | null) => {
      if (!file || !setup) return;
      const mapping = setup.mapping.map((x, i) => (i === at ? name : x === name ? null : x));
      const fits = keyOptions(r, info, columnsOf(mapping)).some((x) => x.value === setup.key);
      const key = fits ? setup.key : null;
      setSetup(
        withGuesses(file, { ...setup, mapping, key: key ?? guessKey(r, info, columnsOf(mapping)) }),
      );
    },
    /** Back to an earlier step. */
    back: () => {
      run.current++;
      setError(null);
      setProgress(null);
      setRefused(0);
      if (checked) setChecked(null);
      else setFile(null);
    },
    restart: () => {
      run.current++;
      setFile(null);
      setSetup(null);
      setChecked(null);
      setResult(null);
      setRefused(0);
      setError(null);
    },
  };
}
export type ImportState = ReturnType<typeof useImport>;
