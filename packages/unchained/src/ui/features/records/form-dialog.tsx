import { KeyRound, type LucideIcon, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import {
  Button,
  cx,
  Dialog,
  FormError,
  Icon,
  TextareaField,
  useUnsaved,
} from "../../components/index.ts";
import { useCommands } from "../../lib/commands.ts";
import type { Action, Field, Links } from "../../lib/types.ts";
import { FieldInput, isLong } from "./field-input.tsx";
import { useTitles } from "./titles.ts";
import type { Form } from "./use-form.ts";

const FORM = "record-form";

/** Sends the form with Mod+Enter, wherever the focus is in the dialog. */
function SubmitKey({ run }: { run: () => void }) {
  useCommands([{ label: "Send", keys: "mod+Enter", run }]);
  return null;
}

const Notice = ({ icon, children }: { icon: LucideIcon; children: ReactNode }) => (
  <p className="flex items-start gap-2 text-ink-2">
    <Icon of={icon} className="mt-0.5 size-4 text-ink-3" />
    {children}
  </p>
);

/** What to expect after pressing the button. */
export const Notices = ({ approval, mfa }: { approval: Action["approval"]; mfa: boolean }) => (
  <>
    {approval !== "never" && (
      <Notice icon={ShieldCheck}>
        {approval === "always"
          ? "Someone else has to approve this before it happens."
          : "Depending on the details, someone else may have to approve this first."}
      </Notice>
    )}
    {mfa && <Notice icon={KeyRound}>You may be asked to confirm it's you.</Notice>}
  </>
);

/** Why it is done. Every change asks for this, and it ends up in the audit log. */
export const ReasonField = ({
  form,
}: {
  form: { reason: string; setReason: (v: string) => void; problems: Record<string, string> };
}) => (
  <TextareaField
    id="f-reason"
    label="Reason"
    hint="Kept in the audit log."
    error={form.problems.reason}
    value={form.reason}
    onChange={form.setReason}
    maxLength={2000}
    rows={2}
    placeholder="Why are you doing this?"
  />
);

const linked = (fields: Field[], values: Record<string, string>) => {
  const keys: Record<string, string[]> = {};
  for (const f of fields) {
    const value = values[f.name];
    if (f.link && value) keys[f.link] = [...(keys[f.link] ?? []), value];
  }
  return keys;
};

/** The dialog around every form that changes records. */
export function FormDialog({
  title,
  description,
  form,
  submit,
  danger = false,
  blocked = false,
  approval,
  mfa,
  hints = {},
  links = {},
  titleField,
  extra,
  children,
  onClose,
}: {
  title: string;
  description?: ReactNode;
  form: Omit<Form, "submit"> & { submit: () => void };
  /** What the button says. */
  submit: string;
  danger?: boolean;
  /** Nothing to send, or sending it can't work. */
  blocked?: boolean;
  approval: Action["approval"];
  mfa: boolean;
  /** Help per field. */
  hints?: Record<string, string>;
  links?: Links;
  /** The field that names the record gets a line of its own. */
  titleField?: string | undefined;
  /** On the left of the buttons. */
  extra?: ReactNode;
  /** Above the fields. */
  children?: ReactNode;
  onClose: () => void;
}) {
  const close = useUnsaved(form.dirty && !form.done)(onClose);
  const titles = useTitles(linked(form.fields, form.values));
  const titleOf = (f: Field) => {
    const value = form.values[f.name] ?? "";
    if (!f.link || !value) return undefined;
    return links[f.name]?.id === value ? links[f.name]?.title : titles[f.link]?.[value];
  };
  return (
    <Dialog
      title={title}
      description={description}
      onClose={close}
      footer={
        <>
          {extra && <div className="mr-auto">{extra}</div>}
          <Button tone="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={FORM}
            tone={danger ? "danger" : "primary"}
            loading={form.pending}
            disabled={blocked}
          >
            {submit}
          </Button>
        </>
      }
    >
      <SubmitKey run={() => !blocked && form.submit()} />
      <form
        id={FORM}
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked) form.submit();
        }}
      >
        {children}
        {form.fields.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2">
            {form.fields.map((f) => {
              const long = isLong(f, form.start[f.name] ?? "");
              const wide = long || f.name === titleField || form.fields.length < 3;
              return (
                <div key={f.name} className={cx("min-w-0", wide && "sm:col-span-2")}>
                  <FieldInput
                    long={long}
                    field={f}
                    value={form.values[f.name] ?? ""}
                    title={titleOf(f)}
                    onChange={(v) => form.set(f.name, v)}
                    problem={form.problems[f.name]}
                    hint={f.preset === undefined ? hints[f.name] : "Set by your own access."}
                    disabled={f.preset !== undefined}
                    // An edit only sends what changed, so nothing in it is marked optional.
                    required={
                      form.mode === "create" || form.mode === "run" ? f.required : undefined
                    }
                    placeholder={form.mode === "bulk" ? "Leave as it is" : undefined}
                  />
                </div>
              );
            })}
          </div>
        )}
        <ReasonField form={form} />
        <Notices approval={approval} mfa={mfa} />
        <FormError error={form.error} />
      </form>
    </Dialog>
  );
}
