import { type ReactNode, useState } from "react";
import { PageBody, PageHeader, Segmented } from "../components/index.ts";
import { ChartExamples } from "./gallery-charts.tsx";
import { ControlExamples } from "./gallery-controls.tsx";
import { DisplayExamples } from "./gallery-display.tsx";
import { PopupExamples } from "./gallery-popups.tsx";

/** One labelled example. Exported for the other gallery files. */
export const Example = ({ name, children }: { name: string; children: ReactNode }) => (
  <section className="grid gap-x-6 gap-y-2 border-b border-line py-5 first:pt-0 last:border-0 sm:grid-cols-[120px_1fr]">
    <h2 className="text-ink-3">{name}</h2>
    <div className="flex min-w-0 flex-wrap items-start gap-3">{children}</div>
  </section>
);

const PARTS = {
  controls: ControlExamples,
  popups: PopupExamples,
  display: DisplayExamples,
  charts: ChartExamples,
};
type Part = keyof typeof PARTS;

/** Every component in every state. Only reachable in development, at /_components. */
export default function Gallery() {
  const [part, setPart] = useState<Part>("controls");
  const Examples = PARTS[part];
  return (
    <>
      <PageHeader
        title="Components"
        actions={
          <Segmented
            label="Kind"
            value={part}
            onChange={setPart}
            options={[
              { value: "controls", label: "Controls" },
              { value: "popups", label: "Popups" },
              { value: "display", label: "Display" },
              { value: "charts", label: "Charts" },
            ]}
          />
        }
      />
      <PageBody width="text">
        <Examples />
      </PageBody>
    </>
  );
}
