import { ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Operator } from "../../../core/filters.ts";
import { Button, IconButton, Select } from "../../components/index.ts";
import type { Column } from "../../lib/types.ts";
import { FilterValue, Options } from "./filter-value.tsx";
import { type FilterItem, needsNoValue, operatorsOf, type Titles } from "./filters.ts";

const valuesOf = (item?: FilterItem) =>
  item && item.value !== true ? [item.value].flat() : ([] as string[]);

/** The operator and value of one condition. */
export function FilterEditor({
  column: c,
  item,
  titles,
  onApply,
  onDone,
  onBack,
}: {
  column: Column;
  item?: FilterItem | undefined;
  titles: Titles;
  /** Null takes the condition away. */
  onApply: (item: FilterItem | null) => void;
  onDone: () => void;
  onBack?: (() => void) | undefined;
}) {
  const choosing = c.kind === "enum" || c.kind === "boolean";
  // Ticking several options says "is one of" by itself, so it isn't offered as well.
  const operators = operatorsOf(c).filter((o) => !(choosing && o.op === "in"));
  const first = operators[0]?.op ?? "is";
  const [op, setOp] = useState<Operator>(
    choosing && item?.op === "in" ? "is" : (item?.op ?? first),
  );
  const [values, setValues] = useState(valuesOf(item));
  const [touched, setTouched] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const at = "input:not([type=hidden]), button";
    (
      box.current?.querySelector<HTMLElement>(at) ?? document.getElementById("filter-operator")
    )?.focus();
  }, []);

  const filled = values.map((v) => v.trim()).filter(Boolean);
  const choose = (next: string[], as: Operator = op) => {
    setValues(next);
    const [only] = next;
    if (only === undefined) onApply(null);
    else if (next.length > 1) onApply({ column: c.name, op: "in", value: next });
    else onApply({ column: c.name, op: as, value: only });
  };
  const changeOperator = (next: Operator) => {
    setOp(next);
    if (needsNoValue(next)) {
      onApply({ column: c.name, op: next, value: true });
      onDone();
    } else if (choosing && filled.length) choose(next === "is" ? filled : filled.slice(0, 1), next);
  };
  return (
    <form
      noValidate
      className="w-64 space-y-2.5 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (choosing || needsNoValue(op)) return onDone();
        const [only] = filled;
        if (only === undefined) return;
        onApply({ column: c.name, op, value: op === "in" ? [...new Set(filled)] : only });
        onDone();
      }}
    >
      <div className="flex items-center gap-1">
        {onBack && (
          <IconButton
            label="Choose another column"
            icon={ChevronLeft}
            size="sm"
            onClick={onBack}
            className="-ml-1.5"
          />
        )}
        <p className="min-w-0 truncate font-medium">{c.label}</p>
      </div>
      {operators.length > 1 && (
        <Select
          id="filter-operator"
          aria-label="Condition"
          value={op}
          onChange={changeOperator}
          options={operators.map((o) => ({ value: o.op, label: o.label }))}
        />
      )}
      {!needsNoValue(op) && (
        <div ref={box}>
          {choosing ? (
            <Options
              column={c}
              chosen={values}
              many={op === "is" && c.kind === "enum"}
              onChange={(next) => choose(next)}
            />
          ) : (
            <FilterValue column={c} op={op} values={values} titles={titles} onChange={setValues} />
          )}
        </div>
      )}
      {touched && !choosing && !filled.length && (
        <p role="alert" className="text-small text-bad">
          Fill in a value.
        </p>
      )}
      {!choosing && !needsNoValue(op) && (
        <div className="flex justify-end pt-0.5">
          <Button type="submit" size="sm" tone="primary">
            Apply
          </Button>
        </div>
      )}
    </form>
  );
}
