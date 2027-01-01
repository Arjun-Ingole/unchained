import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";
import { Field, TextField } from "../../components/index.ts";
import { ApiError } from "../../lib/api.ts";

const isAppCode = (code: string) => /^\d{6}$/.test(code);

/** The general message for 429 speaks of requests. Here people typed codes. */
const explain = (e: Error) =>
  e instanceof ApiError && e.status === 429
    ? e.message.replace("Too many requests.", "Too many tries.")
    : e.message;

interface Submit {
  type: "submit";
  form: string;
  disabled: boolean;
  loading: boolean;
}

/**
 * A field for one code, and what its button needs. Sends by itself after the sixth digit.
 * The button is separate because it sits in a dialog's footer or under a page's text.
 */
export function useCodeForm<T>({
  id,
  label = "6-digit code",
  send,
  onDone,
  autoFocus = false,
  recovery = false,
}: {
  id: string;
  label?: string;
  send: (code: string) => Promise<T>;
  onDone: (result: T) => void;
  autoFocus?: boolean;
  /** Lets people use a recovery code when they don't have their app. */
  recovery?: boolean;
}): { body: ReactNode; submit: Submit; recovering: boolean } {
  const [code, setCode] = useState("");
  const [recovering, setRecovering] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const check = useMutation({
    mutationFn: send,
    onSuccess: onDone,
    onError: () => {
      // A wrong code from the app is never worth correcting. A long recovery code is.
      if (!recovering) setCode("");
      input.current?.focus();
    },
  });
  const ready = recovering ? code.replace(/[\s-]/g, "").length === 16 : isAppCode(code);
  const change = (text: string) => {
    if (check.isPending) return;
    const next = recovering ? text : text.replace(/\D/g, "").slice(0, 6);
    setCode(next);
    if (!recovering && isAppCode(next) && next !== code) check.mutate(next);
  };
  const body = (
    <form
      id={id}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !check.isPending) check.mutate(code);
      }}
    >
      <Field
        label={recovering ? "Recovery code" : label}
        error={check.error ? explain(check.error) : undefined}
      >
        <TextField
          key={String(recovering)}
          ref={input}
          autoFocus={autoFocus || recovering}
          value={code}
          onChange={change}
          spellCheck={false}
          {...(recovering
            ? { placeholder: "XXXX-XXXX-XXXX-XXXX", maxLength: 24 }
            : { inputMode: "numeric", autoComplete: "one-time-code" })}
          className={
            recovering
              ? "!h-10 font-mono"
              : "!h-10 text-center !text-title font-medium tabular-nums tracking-[0.3em]"
          }
        />
      </Field>
      {recovery && (
        <button
          type="button"
          className="mt-2 rounded-sm text-ink-2 underline decoration-line-control underline-offset-2 hover:text-ink"
          onClick={() => {
            check.reset();
            setCode("");
            setRecovering(!recovering);
          }}
        >
          {recovering ? "Use your authenticator app" : "Use a recovery code instead"}
        </button>
      )}
    </form>
  );
  const submit: Submit = { type: "submit", form: id, disabled: !ready, loading: check.isPending };
  return { body, submit, recovering };
}
