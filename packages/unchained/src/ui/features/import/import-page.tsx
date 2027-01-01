import { Check, Clock } from "lucide-react";
import { useMemo } from "react";
import { inSentence } from "../../../core/words.ts";
import { Button, Empty, PageBody, PageHeader, useUnsaved } from "../../components/index.ts";
import { count } from "../../lib/format.ts";
import { go } from "../../lib/router.ts";
import type { Me, Resource } from "../../lib/types.ts";
import { prepare } from "../records/prepare.ts";
import { ChooseFile } from "./choose-file.tsx";
import { type ImportInfo, targetsOf } from "./mapping.ts";
import { MatchStep } from "./match-step.tsx";
import { ProblemsButton, ReviewStep } from "./review-step.tsx";
import { type ImportState, useImport } from "./use-import.ts";

/** Adding and changing records from a file, at /import/<resource>. */
export default function ImportPage({ me, rest: [name] }: { me: Me; rest: string[] }) {
  const found = me.resources.find((r) => r.name === name);
  const r = useMemo(() => found && prepare(found), [found]);
  if (!r?.import) {
    return (
      <>
        <PageHeader title="Import" />
        <Empty
          title="You can't import here"
          action={r && <Button onClick={() => go(`/r/${r.name}`)}>Go to {r.label}</Button>}
        >
          Importing isn't set up for this, or your role doesn't include it.
        </Empty>
      </>
    );
  }
  return <Steps key={r.name} resource={r} info={r.import} />;
}

function Steps({ resource: r, info }: { resource: Resource; info: ImportInfo }) {
  const state = useImport(r, info);
  useUnsaved(!!state.file && !state.result);
  return (
    <>
      <PageHeader title="Import" parents={[{ label: r.label, to: `/r/${r.name}` }]} />
      <PageBody>
        {state.result ? (
          <Done state={state} resource={r} info={info} />
        ) : state.checked ? (
          <ReviewStep state={state} resource={r} info={info} />
        ) : state.file ? (
          <MatchStep state={state} resource={r} info={info} />
        ) : (
          <ChooseFile resource={r} info={info} error={state.error} onChoose={state.choose} />
        )}
      </PageBody>
    </>
  );
}

function Done({
  state,
  resource: r,
  info,
}: {
  state: ImportState;
  resource: Resource;
  info: ImportInfo;
}) {
  const { result, checked, setup } = state;
  if (!result) return null;
  const left = checked?.rows.filter((x) => x.kind === "problem").length ?? 0;
  const labels = new Map(targetsOf(r, info, setup?.mode ?? "both").map((t) => [t.name, t.label]));
  const waiting = result.status === "pending";
  const parts = waiting
    ? []
    : [
        result.create && `${count(result.create, "record")} added`,
        result.update && `${count(result.update, "record")} changed`,
      ].filter(Boolean);
  return (
    <div role="status">
      <Empty
        icon={waiting ? Clock : Check}
        title={waiting ? "Sent for approval" : parts.join(", ")}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              tone="primary"
              onClick={() => go(waiting ? `/requests?id=${result.proposal}` : `/r/${r.name}`)}
            >
              {waiting ? "View the request" : `Go to ${inSentence(r.label)}`}
            </Button>
            <Button onClick={state.restart}>Import another file</Button>
            {left > 0 && <ProblemsButton state={state} labels={labels} />}
          </div>
        }
      >
        {waiting && "Nothing changes until someone else approves it. "}
        {left > 0 &&
          `${count(left, "row")} had problems and ${left > 1 ? "were" : "was"} left out.`}
      </Empty>
    </div>
  );
}
