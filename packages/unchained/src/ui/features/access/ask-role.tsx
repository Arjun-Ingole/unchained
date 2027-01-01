import { useState } from "react";
import { Select } from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { words } from "../../lib/format.ts";
import { ReasonDialog } from "../people/reason-dialog.tsx";

const LENGTHS = [
  { value: "1", label: "1 hour" },
  { value: "8", label: "8 hours" },
  { value: "24", label: "1 day" },
  { value: "168", label: "7 days" },
  { value: "720", label: "30 days" },
  { value: "always", label: "Until an admin removes it" },
];

export function AskRole({ roles, onClose }: { roles: string[]; onClose: () => void }) {
  const [role, setRole] = useState<string | null>(null);
  // Short by default: access that ends by itself doesn't have to be cleaned up.
  const [length, setLength] = useState("24");
  return (
    <ReasonDialog
      title="Ask for a role"
      text="An admin decides. Until then, nothing changes."
      confirm="Send request"
      hint="Shown to the admins and saved in the audit log."
      placeholder="Covering for Priya this week"
      done="Request sent"
      ready={role !== null}
      dirty={role !== null}
      send={(reason) =>
        api("access", "POST", {
          role,
          reason,
          ...(length === "always" ? {} : { hours: Number(length) }),
        })
      }
      onClose={onClose}
    >
      <Select
        label="Role"
        value={role}
        onChange={setRole}
        placeholder="Choose a role"
        options={roles.map((r) => ({ value: r, label: words(r) }))}
      />
      <Select
        label="For how long"
        hint="Counted from the moment it's approved."
        value={length}
        onChange={setLength}
        options={LENGTHS}
      />
    </ReasonDialog>
  );
}
