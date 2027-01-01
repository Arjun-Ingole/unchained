import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { inSentence } from "../../../core/words.ts";
import { Button, Checkbox, Dialog, FormError, TextField } from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { go } from "../../lib/router.ts";
import type { Resource } from "../../lib/types.ts";
import { viewPath } from "./address.ts";
import { reloadViews, type View } from "./use-views.ts";

const FORM = "view-form";

/** Names a new view, or changes the name and sharing of one. */
export function ViewDialog({
  resource: r,
  view,
  views,
  content,
  onClose,
}: {
  resource: Resource;
  /** Left out for a new one. */
  view?: View | undefined;
  /** All views of this resource, in order. */
  views: View[];
  /** What the list shows now, for a new view. */
  content: { query: string; columns: string[] | null };
  onClose: () => void;
}) {
  const [name, setName] = useState(view?.name ?? "");
  const [shared, setShared] = useState(view?.shared ?? false);
  const [first, setFirst] = useState(view?.first ?? false);
  const [problem, setProblem] = useState("");
  const save = useMutation({
    mutationFn: async () => {
      const id = view
        ? view.id
        : (
            await api<{ id: string }>("views", "POST", {
              ...{ resource: r.name, name, shared, ...content },
            })
          ).id;
      if (view) await api(`views/${id}`, "PATCH", { name, shared });
      if (first !== (view?.first ?? false)) {
        const order = views.map((v) => v.id);
        await api("arrange-views", "POST", {
          ...{ resource: r.name, first: first ? id : null },
          order: view ? order : [...order, id],
        });
      }
      await reloadViews();
      return id;
    },
    onSuccess: (id) => {
      onClose();
      if (!view) go(viewPath({ id, resource: r.name, query: content.query }), true);
    },
  });
  const submit = () => {
    if (!name.trim()) setProblem("Give it a name.");
    else if (!save.isPending) save.mutate();
  };
  return (
    <Dialog
      title={view ? "Edit view" : "Save as a view"}
      description={view ? undefined : "Keeps the filters, sorting and columns you see now."}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button tone="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={FORM} tone="primary" loading={save.isPending}>
            {view ? "Save" : "Save view"}
          </Button>
        </>
      }
    >
      <form
        id={FORM}
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <TextField
          id="f-view-name"
          label="Name"
          value={name}
          maxLength={60}
          error={problem || undefined}
          onChange={(v) => {
            setName(v);
            setProblem("");
          }}
        />
        <Checkbox
          label="Share it"
          hint={`Everyone who can see ${inSentence(r.label)} gets this view, with its name and filters. It doesn't give anyone access to more records.`}
          checked={shared}
          onChange={setShared}
        />
        <Checkbox
          label={`Open ${inSentence(r.label)} with this view`}
          hint="Only for you."
          checked={first}
          onChange={setFirst}
        />
        <FormError error={save.error} />
      </form>
    </Dialog>
  );
}
