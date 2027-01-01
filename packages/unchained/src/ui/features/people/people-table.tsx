import { Users } from "lucide-react";
import {
  Avatar,
  Badge,
  Button,
  cx,
  Empty,
  Link,
  Status,
  Table,
  TableHead,
  Td,
  Th,
  Tr,
} from "../../components/index.ts";
import { words } from "../../lib/format.ts";
import { go } from "../../lib/router.ts";
import type { Person } from "./use-people.ts";

const wide = "hidden sm:table-cell";

/** Everyone who matches the search, deactivated people last. */
export function PeopleTable({
  people,
  current,
  address,
  showMfa,
  search,
  onClear,
}: {
  people: Person[];
  current: string | undefined;
  address: (id: string) => string;
  showMfa: boolean;
  search: string;
  onClear: () => void;
}) {
  const term = search.trim().toLowerCase();
  const shown = people.filter((p) =>
    [p.name, p.email, ...p.roles.map(words)].some((text) => text.toLowerCase().includes(term)),
  );
  if (!shown.length) {
    return (
      <Empty
        icon={Users}
        title="Nobody matches"
        action={<Button onClick={onClear}>Clear search</Button>}
      >
        Try part of a name, an email address or a role.
      </Empty>
    );
  }
  return (
    <Table label="People">
      <TableHead>
        <Th>Name</Th>
        <Th className={wide}>Email</Th>
        <Th>Roles</Th>
        {showMfa && <Th className={wide}>Two-factor</Th>}
        <Th className={wide}>Status</Th>
      </TableHead>
      <tbody>
        {shown.map((p) => (
          <Tr key={p.id} current={p.id === current} onOpen={() => go(address(p.id))}>
            <Td className={cx("font-medium", !p.active && "text-ink-3")}>
              <Link
                to={address(p.id)}
                className="inline-flex items-center gap-2 rounded-sm align-bottom"
              >
                <Avatar name={p.name} size="sm" />
                <span className="truncate">{p.name}</span>
              </Link>
            </Td>
            <Td className={cx("text-ink-2", wide)}>{p.email}</Td>
            <Td>
              <Roles person={p} />
            </Td>
            {showMfa && (
              <Td className={cx(p.mfa ? "text-ink-2" : "text-ink-3", wide)}>
                {p.mfa ? "On" : "Not set up"}
              </Td>
            )}
            <Td className={wide}>
              <Status
                value={p.active ? "active" : "deactivated"}
                label={p.active ? "Active" : "Deactivated"}
              />
            </Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}

const Roles = ({ person: p }: { person: Person }) => (
  <span className="inline-flex max-w-full items-center gap-1 align-middle">
    {/* On phones this column has to say that somebody can't sign in. */}
    {!p.active && (
      <span className="sm:hidden">
        <Badge>Deactivated</Badge>
      </span>
    )}
    <span className={cx("inline-flex gap-1", !p.active && "max-sm:hidden")}>
      {p.roles.map((r) => (
        <Badge key={r}>{words(r)}</Badge>
      ))}
      {p.temporary.map((g) => (
        <Badge key={g.id} tone="warn">
          {words(g.role)}, temporary
        </Badge>
      ))}
      {!p.roles.length && !p.temporary.length && <span className="text-ink-3">None</span>}
    </span>
  </span>
);
