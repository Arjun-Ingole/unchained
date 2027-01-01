import { type ReactNode, useState } from "react";
import { Avatar, Badge, Button, Sheet, Status } from "../../components/index.ts";
import { time, words } from "../../lib/format.ts";
import type { Me } from "../../lib/types.ts";
import { ChangeRoles, Deactivate, EndTemporary, Reactivate, ResetMfa } from "./person-dialogs.tsx";
import type { Directory, Person } from "./use-people.ts";

const Row = ({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) => (
  <section className="border-t border-line py-4">
    <div className="flex min-h-control items-center justify-between gap-3">
      <h3 className="font-medium">{title}</h3>
      {action}
    </div>
    <div className="mt-1 text-ink-2">{children}</div>
  </section>
);

export function PersonSheet({
  person: p,
  directory,
  me,
  onClose,
}: {
  person: Person;
  directory: Directory;
  me: Me;
  onClose: () => void;
}) {
  const [open, setOpen] = useState<"roles" | "status" | "mfa" | Person["temporary"][number] | null>(
    null,
  );
  const close = () => setOpen(null);
  const self = p.id === me.user.id;
  const temporary = open !== null && typeof open === "object" ? open : null;
  return (
    <>
      <Sheet title="Person" onClose={onClose}>
        <div className="flex items-center gap-3 pb-5">
          <Avatar name={p.name} size="lg" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-title font-semibold">{p.name}</p>
            <p className="truncate text-ink-3">{p.email}</p>
          </div>
          <Status
            value={p.active ? "active" : "deactivated"}
            label={p.active ? "Active" : "Deactivated"}
          />
        </div>
        {self && (
          <p className="mb-4 rounded-md bg-active px-3 py-2 text-ink-2">
            This is you. Another admin has to change your access.
          </p>
        )}
        <Row
          title="Roles"
          action={!self && <Button onClick={() => setOpen("roles")}>Change roles</Button>}
        >
          {p.roles.length ? (
            <span className="flex flex-wrap gap-1.5">
              {p.roles.map((r) => (
                <Badge key={r}>{words(r)}</Badge>
              ))}
            </span>
          ) : (
            "None. They can sign in, but see nothing until they get a role."
          )}
        </Row>
        {p.temporary.length > 0 && (
          <Row title="Temporary roles">
            <ul className="space-y-2">
              {p.temporary.map((g) => (
                <li key={g.id} className="flex items-center gap-3">
                  <Badge tone="warn">{words(g.role)}</Badge>
                  <span className="min-w-0 flex-1">until {time.format(new Date(g.expiresAt))}</span>
                  {!self && (
                    <Button size="sm" tone="plain-danger" onClick={() => setOpen(g)}>
                      End
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Row>
        )}
        {me.mfa.managedHere && (
          <Row
            title="Two-factor authentication"
            action={
              p.mfa &&
              !self && (
                <Button tone="plain-danger" onClick={() => setOpen("mfa")}>
                  Reset
                </Button>
              )
            }
          >
            {p.mfa ? "On" : "Not set up"}
          </Row>
        )}
        {!self && (
          <Row
            title="Account"
            action={
              <Button tone={p.active ? "plain-danger" : "plain"} onClick={() => setOpen("status")}>
                {p.active ? "Deactivate" : "Reactivate"}
              </Button>
            }
          >
            {p.active
              ? "Signs them out and ends all their access. You can undo it later."
              : "Lets them sign in again with the roles above."}
          </Row>
        )}
      </Sheet>
      {open === "roles" && <ChangeRoles person={p} directory={directory} onClose={close} />}
      {open === "mfa" && <ResetMfa person={p} onClose={close} />}
      {open === "status" && p.active && <Deactivate person={p} onClose={close} />}
      {open === "status" && !p.active && <Reactivate person={p} onClose={close} />}
      {temporary && <EndTemporary person={p} grant={temporary} onClose={close} />}
    </>
  );
}
