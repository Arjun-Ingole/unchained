import { useState } from "react";
import { TextField } from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { ReasonDialog } from "./reason-dialog.tsx";
import { RoleBoxes } from "./role-boxes.tsx";
import type { Directory } from "./use-people.ts";

export function AddPerson({ directory, onClose }: { directory: Directory; onClose: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<string[]>([]);
  return (
    <ReasonDialog
      title="Add person"
      text="They can sign in with this email address from now on. No message is sent, so let them know yourself."
      confirm="Add person"
      placeholder="Joined the finance team"
      done={`${name.trim()} added`}
      ready={name.trim() !== "" && /^\S+@\S+\.\S+$/.test(email.trim())}
      dirty={name !== "" || email !== "" || roles.length > 0}
      send={(reason) =>
        api("people", "POST", { name: name.trim(), email: email.trim(), roles, reason })
      }
      onClose={onClose}
    >
      <TextField label="Name" required maxLength={120} value={name} onChange={setName} />
      <TextField
        label="Email"
        type="email"
        required
        maxLength={254}
        value={email}
        onChange={setEmail}
        hint="Exactly as their sign-in account has it."
      />
      <RoleBoxes directory={directory} value={roles} onChange={setRoles} />
    </ReasonDialog>
  );
}
