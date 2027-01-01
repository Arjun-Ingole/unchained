import { Dialog, Kbd, useCommands, words } from "unchained/ui";
import { RULES, type Rule, ruleNames } from "../rules.ts";

/** Asks which rule a post breaks. One key is enough. */
export const RuleDialog = ({
  title,
  onChoose,
  onClose,
}: {
  title: string;
  onChoose: (rule: Rule) => void;
  onClose: () => void;
}) => (
  <Dialog title="Which rule does it break?" description={title} onClose={onClose}>
    <Choices onChoose={onChoose} />
  </Dialog>
);

function Choices({ onChoose }: { onChoose: (rule: Rule) => void }) {
  useCommands(
    ruleNames.map((rule, i) => ({
      label: words(rule),
      keys: String(i + 1),
      run: () => onChoose(rule),
    })),
  );
  return (
    <ul className="-mx-2 space-y-px">
      {ruleNames.map((rule, i) => (
        <li key={rule}>
          <button
            type="button"
            onClick={() => onChoose(rule)}
            className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-hover"
          >
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{words(rule)}</span>
              <span className="text-ink-2">{RULES[rule]}</span>
            </span>
            <Kbd keys={String(i + 1)} />
          </button>
        </li>
      ))}
    </ul>
  );
}
