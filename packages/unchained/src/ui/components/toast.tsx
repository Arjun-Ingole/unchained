import { CircleAlert, CircleCheck, X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Button, IconButton } from "./button.tsx";
import { Icon } from "./icon.tsx";

interface Message {
  title: string;
  description?: string;
  tone?: "good" | "bad";
  /** One follow-up, e.g. "View request". It must also be possible somewhere else. */
  action?: { label: string; run: () => void };
}
type Shown = Message & { id: number };

let messages: Shown[] = [];
let last = 0;
const listeners = new Set<() => void>();
const set = (next: Shown[]) => {
  messages = next;
  for (const l of listeners) l();
};
const dismiss = (id: number) => set(messages.filter((m) => m.id !== id));

/** Confirms something that happened. Errors people must act on belong next to the form instead. */
export const toast = (message: Message) => {
  set([...messages, { ...message, id: ++last }].slice(-3));
};

function Card({ message: m, paused }: { message: Shown; paused: boolean }) {
  const { id } = m;
  // Long enough to read, longer when there is something to press or to fix.
  const stay = m.tone === "bad" || m.action ? 9_000 : 4_500;
  useEffect(() => {
    if (paused) return;
    const t = setTimeout(() => dismiss(id), stay);
    return () => clearTimeout(t);
  }, [paused, stay, id]);
  return (
    <li className="animate-toast pointer-events-auto flex items-start gap-2.5 rounded-lg bg-raised py-2 pl-3 pr-1.5 shadow-popup">
      <Icon
        of={m.tone === "bad" ? CircleAlert : CircleCheck}
        className={m.tone === "bad" ? "mt-1 size-4 text-bad" : "mt-1 size-4 text-good"}
      />
      <div className="min-w-0 flex-1 py-0.5">
        <p className="break-words font-medium">{m.title}</p>
        {m.description && <p className="break-words text-ink-2">{m.description}</p>}
      </div>
      {m.action && (
        <Button
          size="sm"
          onClick={() => {
            m.action?.run();
            dismiss(id);
          }}
        >
          {m.action.label}
        </Button>
      )}
      <IconButton size="sm" label="Dismiss" icon={X} side="top" onClick={() => dismiss(id)} />
    </li>
  );
}

/** Draws toasts above everything, including dialogs. Mounted once, in main.tsx. */
export function Toaster() {
  const shown = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => messages,
  );
  const [paused, setPaused] = useState(false);
  return createPortal(
    // The region is always on the page, because screen readers only announce changes to it.
    <section
      aria-label="Notifications"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="pointer-events-none fixed inset-x-3 bottom-3 z-60 sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-[340px]"
    >
      <ol className="flex flex-col gap-2">
        {shown.map((m) => (
          <Card key={m.id} message={m} paused={paused} />
        ))}
      </ol>
    </section>,
    document.body,
  );
}
