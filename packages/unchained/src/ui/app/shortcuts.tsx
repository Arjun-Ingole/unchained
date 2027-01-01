import { Dialog, Kbd } from "../components/index.ts";
import { type Command, useAllCommands } from "../lib/commands.ts";

/** Every shortcut that works on this page, built from what the page registered. */
export function Shortcuts({ onClose }: { onClose: () => void }) {
  const commands = useAllCommands();
  const groups = new Map<string, Command[]>();
  for (const c of commands) {
    if (!c.keys) continue;
    const name = c.group ?? "This page";
    groups.set(name, [...(groups.get(name) ?? []), c]);
  }
  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose}>
      <div className="space-y-5">
        {[...groups].map(([name, inGroup]) => (
          <section key={name}>
            <h3 className="mb-1 text-small text-ink-3">{name}</h3>
            <dl>
              {inGroup.map((c) => (
                <div
                  key={c.keys}
                  className="flex min-h-8 items-center justify-between gap-4 border-b border-line last:border-0"
                >
                  <dt>{c.label}</dt>
                  <dd>
                    <Kbd keys={c.keys as string} always />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
