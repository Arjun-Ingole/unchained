import { useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import type { UnusedRole } from "../../../store/grants.ts";
import {
  Avatar,
  Badge,
  cx,
  Empty,
  Link,
  Problem,
  Segmented,
  SkeletonRows,
  Table,
  TableHead,
  Td,
  Th,
  Toolbar,
  Tr,
  When,
} from "../../components/index.ts";
import { api } from "../../lib/api.ts";
import { words } from "../../lib/format.ts";
import { go } from "../../lib/router.ts";

export type Days = "30" | "90" | "180";

/** Roles nobody would miss, so access doesn't pile up. */
export function UnusedAccess({
  days,
  onDays,
  address,
}: {
  days: Days;
  onDays: (days: Days) => void;
  address: (id: string) => string;
}) {
  const q = useQuery({
    queryKey: ["people", "unused", days],
    queryFn: () => api<UnusedRole[]>(`people/unused?days=${days}`),
  });
  return (
    <>
      <Toolbar>
        <span className="text-ink-2">Not used for</span>
        <Segmented
          label="Not used for"
          value={days}
          onChange={onDays}
          options={[
            { value: "30", label: "30 days" },
            { value: "90", label: "90 days" },
            { value: "180", label: "180 days" },
          ]}
        />
      </Toolbar>
      {q.error ? (
        <Problem error={q.error} retry={() => q.refetch()} />
      ) : !q.data ? (
        <SkeletonRows rows={4} />
      ) : !q.data.length ? (
        <Empty icon={ShieldCheck} title="No unused access">
          Every role was used or given in the last {days} days.
        </Empty>
      ) : (
        <Table label="Unused access">
          <TableHead>
            <Th>Name</Th>
            <Th>Role</Th>
            <Th>Last used</Th>
            <Th className="hidden sm:table-cell">Had since</Th>
          </TableHead>
          <tbody>
            {q.data.map(({ person, role, since, lastUsed, expiresAt }) => (
              <Tr key={`${person.id} ${role}`} onOpen={() => go(address(person.id))}>
                <Td className="font-medium">
                  <Link
                    to={address(person.id)}
                    className="inline-flex items-center gap-2 rounded-sm align-bottom"
                  >
                    <Avatar name={person.name} size="sm" />
                    <span className="truncate">{person.name}</span>
                  </Link>
                </Td>
                <Td>
                  <Badge tone={expiresAt ? "warn" : "plain"}>{words(role)}</Badge>
                </Td>
                <Td className={cx(!lastUsed && "text-ink-3")}>
                  {lastUsed ? <When at={lastUsed} /> : "Never"}
                </Td>
                <Td className="hidden sm:table-cell">
                  <When at={since} />
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </>
  );
}
