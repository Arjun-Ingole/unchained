import { useState } from "react";
import { api } from "../../lib/api.ts";
import { words } from "../../lib/format.ts";
import { ReasonDialog } from "./reason-dialog.tsx";
import { RoleBoxes } from "./role-boxes.tsx";
import { type Directory, type Person, personPath } from "./use-people.ts";

interface Props {
  person: Person;
  onClose: () => void;
}
const post = (p: Person, what: string, body: object) =>
  api(`${personPath(p.id)}/${what}`, "POST", body);

export function ChangeRoles({ person: p, directory, onClose }: Props & { directory: Directory }) {
  // What the admin sees now. If it changes meanwhile, the server refuses instead of overwriting.
  const [current] = useState(p.roles);
  const [roles, setRoles] = useState(p.roles);
  const changed = roles.length !== current.length || roles.some((r) => !current.includes(r));
  return (
    <ReasonDialog
      title={`Change ${p.name}'s roles`}
      text="Takes effect at once, for their agents too. Removing a role also ends temporary access to it."
      confirm="Change roles"
      placeholder="Moved to the finance team"
      done="Roles changed"
      ready={changed}
      dirty={changed}
      send={(reason) => post(p, "roles", { roles, current, reason })}
      onClose={onClose}
    >
      <RoleBoxes directory={directory} held={current} value={roles} onChange={setRoles} />
    </ReasonDialog>
  );
}

export const EndTemporary = ({
  person: p,
  grant,
  onClose,
}: Props & { grant: Person["temporary"][number] }) => (
  <ReasonDialog
    title={`End ${p.name}'s ${words(grant.role)} access?`}
    text="They lose this temporary role at once. They can ask for it again."
    confirm="End access"
    danger
    placeholder="The work is finished"
    done="Temporary access ended"
    send={(reason) => post(p, `temporary/${encodeURIComponent(grant.id)}/end`, { reason })}
    onClose={onClose}
  />
);

export const Deactivate = ({ person: p, onClose }: Props) => (
  <ReasonDialog
    title={`Deactivate ${p.name}?`}
    text="They are signed out and can't sign in again. Their agents are revoked, and their temporary roles and access requests end. Their history stays."
    confirm="Deactivate"
    danger
    placeholder="Left the company"
    done={`${p.name} deactivated`}
    send={(reason) => post(p, "deactivate", { reason })}
    onClose={onClose}
  />
);

export const Reactivate = ({ person: p, onClose }: Props) => (
  <ReasonDialog
    title={`Reactivate ${p.name}?`}
    text={
      p.roles.length
        ? `They can sign in again, as ${p.roles.map(words).join(" and ")}. Agents and temporary roles don't come back.`
        : "They can sign in again, without any roles. Agents and temporary roles don't come back."
    }
    confirm="Reactivate"
    placeholder="Back from leave"
    done={`${p.name} reactivated`}
    send={(reason) => post(p, "reactivate", { reason })}
    onClose={onClose}
  />
);

export const ResetMfa = ({ person: p, onClose }: Props) => (
  <ReasonDialog
    title={`Reset two-factor for ${p.name}?`}
    text="First make sure it's really them, for example on a call. Their authenticator app and recovery codes stop working and they are signed out. Until they set it up again, signing in won't ask for a code."
    confirm="Reset two-factor"
    danger
    placeholder="Lost their phone, confirmed on a video call"
    done="Two-factor reset"
    send={(reason) => post(p, "reset-mfa", { reason })}
    onClose={onClose}
  />
);
