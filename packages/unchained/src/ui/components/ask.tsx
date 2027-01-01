import { useEffect, useRef, useSyncExternalStore } from "react";
import { guardLeaving } from "../lib/router.ts";
import { Button } from "./button.tsx";
import { Dialog } from "./dialog.tsx";

interface Question {
  title: string;
  /** What will happen, in one sentence. */
  text: string;
  /** Says what the button does, e.g. "Revoke access". Never "OK" or "Yes". */
  confirm: string;
  cancel?: string;
  danger?: boolean;
}

let asked: (Question & { answer: (ok: boolean) => void }) | null = null;
const listeners = new Set<() => void>();
const show = (next: typeof asked) => {
  asked = next;
  for (const l of listeners) l();
};

/** Asks a yes-or-no question and waits for the answer: `if (await ask({ … })) remove()`. */
export const ask = (question: Question): Promise<boolean> =>
  new Promise((resolve) => {
    asked?.answer(false);
    const answer = (ok: boolean) => {
      show(null);
      resolve(ok);
    };
    show({ ...question, answer });
  });

/** Draws the question. Mounted once, in main.tsx. */
export function Asker() {
  const q = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => asked,
  );
  const first = useRef<HTMLButtonElement>(null);
  if (!q) return null;
  return (
    <Dialog
      size="sm"
      title={q.title}
      onClose={() => q.answer(false)}
      initialFocus={first}
      footer={
        <>
          {/* Enter should never destroy anything by accident. */}
          <Button ref={q.danger ? first : null} tone="ghost" onClick={() => q.answer(false)}>
            {q.cancel ?? "Cancel"}
          </Button>
          <Button
            ref={q.danger ? null : first}
            tone={q.danger ? "danger" : "primary"}
            onClick={() => q.answer(true)}
          >
            {q.confirm}
          </Button>
        </>
      }
    >
      <p className="text-ink-2">{q.text}</p>
    </Dialog>
  );
}

const discard = () =>
  ask({
    title: "Discard your changes?",
    text: "What you entered hasn't been saved.",
    confirm: "Discard",
    cancel: "Keep editing",
    danger: true,
  });

/**
 * Protects a half-finished form. While "dirty" is true, links, Back and closing the tab ask first.
 * For a dialog, wrap its onClose: `<Dialog onClose={guard(onClose)}>`.
 */
export function useUnsaved(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    const release = guardLeaving(discard);
    return () => {
      window.removeEventListener("beforeunload", warn);
      release();
    };
  }, [dirty]);
  return (leave: () => void) => async () => {
    if (!dirty || (await discard())) leave();
  };
}
