import { Checkbox } from "../../components/index.ts";
import { words } from "../../lib/format.ts";
import type { Directory } from "./use-people.ts";

/** One box per role the app knows, and per role the person still has from before. */
export function RoleBoxes({
  directory: { roles, admins },
  held = [],
  value,
  onChange,
}: {
  directory: Directory;
  held?: string[];
  value: string[];
  onChange: (roles: string[]) => void;
}) {
  const all = [...roles, ...held.filter((r) => !roles.includes(r))];
  return (
    <fieldset>
      <legend className="mb-1.5 font-medium text-ink-2">Roles</legend>
      <div className="space-y-2">
        {all.map((role) => (
          <Checkbox
            key={role}
            label={words(role)}
            hint={
              admins.includes(role)
                ? "Can manage people, their roles and access requests"
                : !roles.includes(role) &&
                  "No longer part of this app. Once removed, it can't be given again."
            }
            checked={value.includes(role)}
            onChange={(on) => onChange(on ? [...value, role] : value.filter((r) => r !== role))}
          />
        ))}
      </div>
    </fieldset>
  );
}
