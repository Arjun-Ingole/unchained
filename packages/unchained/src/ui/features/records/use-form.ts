import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, queryClient } from "../../lib/api.ts";
import type { Field } from "../../lib/types.ts";
import {
  edited,
  fieldProblem,
  type Mode,
  type Problems,
  problemsIn,
  reasonProblem,
  toInput,
  type Values,
} from "./form.ts";

/** Everything on screen may be out of date after a change, so all of it is read again. */
export const refresh = () =>
  queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "me" });

const focusField = (name: string | undefined) => {
  // After the message has been drawn, so a screen reader reads both.
  if (name) setTimeout(() => document.getElementById(`f-${name}`)?.focus());
};

/** The state of a form that asks for fields and a reason, and sends them. */
export function useForm<T>({
  fields,
  initial,
  mode,
  send,
  onDone,
  onRefused,
}: {
  fields: Field[];
  initial: Values;
  mode: Mode;
  send: (input: Record<string, unknown>, reason: string) => Promise<T>;
  onDone: (result: T) => void;
  onRefused?: (error: ApiError) => void;
}) {
  const [start, setStart] = useState(initial);
  const [values, setValues] = useState(initial);
  const [reason, setReason] = useState("");
  const [problems, setProblems] = useState<Problems>({});
  const sending = useMutation({
    mutationFn: () => send(toInput(fields, values, start, mode), reason.trim()),
    onSuccess: onDone,
    onError: (e) => {
      const found = fieldProblem(fields, e);
      if (found) {
        setProblems(found);
        focusField(Object.keys(found)[0]);
      } else if (e instanceof ApiError) onRefused?.(e);
    },
    onSettled: refresh,
  });
  const forget = (name: string) => {
    const { [name]: _, ...rest } = problems;
    setProblems(rest);
  };
  const changed = edited(values, start);
  return {
    ...{ fields, values, start, mode, reason, problems, changed },
    pending: sending.isPending,
    done: sending.isSuccess,
    error: fieldProblem(fields, sending.error) ? null : sending.error,
    dirty: changed.length > 0 || reason !== "",
    set: (name: string, value: string) => {
      setValues((all) => ({ ...all, [name]: value }));
      forget(name);
    },
    setReason: (text: string) => {
      setReason(text);
      forget("reason");
    },
    /** Starts over from these values, e.g. after someone else changed the record. */
    restart: (from: Values, now = from) => {
      setStart(from);
      setValues(now);
      setProblems({});
      sending.reset();
    },
    submit: () => {
      if (sending.isPending) return;
      const why = reasonProblem(reason);
      const found = { ...problemsIn(fields, values, start, mode), ...(why && { reason: why }) };
      setProblems(found);
      const [first] = Object.keys(found);
      if (first) focusField(first);
      else sending.mutate();
    },
  };
}
export type Form = ReturnType<typeof useForm>;
