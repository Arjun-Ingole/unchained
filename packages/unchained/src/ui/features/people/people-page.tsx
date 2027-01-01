import { Plus, Users } from "lucide-react";
import { useRef, useState } from "react";
import {
  Button,
  Empty,
  PageBody,
  PageHeader,
  Problem,
  SearchBox,
  SkeletonRows,
  Tabs,
  Toolbar,
} from "../../components/index.ts";
import { useCommands } from "../../lib/commands.ts";
import { useAddress } from "../../lib/hooks.ts";
import { go } from "../../lib/router.ts";
import type { Me } from "../../lib/types.ts";
import { useWaitingForMe } from "../access/use-access.ts";
import { AccessDecisions } from "./access-decisions.tsx";
import { AddPerson } from "./add-person.tsx";
import { PeopleTable } from "./people-table.tsx";
import { PersonSheet } from "./person-sheet.tsx";
import { type Days, UnusedAccess } from "./unused-access.tsx";
import { usePeople } from "./use-people.ts";

type View = "people" | "requests" | "unused";

/** For admins: who can use the app, what they asked for, and access nobody uses. */
export function PeoplePage({ me, rest: [id] }: { me: Me; rest: string[] }) {
  const q = usePeople();
  const [params, set] = useAddress();
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const waiting = useWaitingForMe();
  const field = useRef<HTMLInputElement>(null);
  const asked = params.get("view");
  const view: View = asked === "requests" || asked === "unused" ? asked : "people";
  const days = (["30", "180"].find((d) => d === params.get("days")) ?? "90") as Days;
  const query = params.size ? `?${params}` : "";
  const address = (to: string) => `/people/${encodeURIComponent(to)}${query}`;
  const person = q.data?.people.find((p) => p.id === id);

  useCommands([
    { label: "Add person", group: "People", icon: Plus, run: () => setAdding(true) },
    {
      label: "Search",
      group: "People",
      keys: "/",
      keyOnly: true,
      disabled: view !== "people",
      run: () => field.current?.focus(),
    },
  ]);

  return (
    <>
      <PageHeader
        title="People"
        actions={
          q.data && (
            <Button tone="primary" icon={Plus} onClick={() => setAdding(true)}>
              Add person
            </Button>
          )
        }
      />
      <PageBody>
        <Tabs
          label="People and access"
          className="px-4"
          value={view}
          onChange={(v) => set({ view: v === "people" ? null : v })}
          options={[
            { value: "people", label: "People", count: q.data?.people.length },
            { value: "requests", label: "Requests", count: waiting || undefined },
            { value: "unused", label: "Unused access" },
          ]}
        >
          {view === "requests" ? (
            <AccessDecisions />
          ) : view === "unused" ? (
            <UnusedAccess days={days} onDays={(d) => set({ days: d })} address={address} />
          ) : q.error ? (
            <Problem error={q.error} retry={() => q.refetch()} />
          ) : !q.data ? (
            <SkeletonRows />
          ) : (
            <>
              <Toolbar>
                <SearchBox
                  label="Search people"
                  value={search}
                  onSearch={setSearch}
                  inputRef={field}
                  className="w-full sm:w-64"
                />
              </Toolbar>
              <PeopleTable
                people={q.data.people}
                current={id}
                address={address}
                showMfa={me.mfa.managedHere}
                search={search}
                onClear={() => setSearch("")}
              />
              {q.data.people.length === 1 && (
                <Empty icon={Users} title="It's only you so far">
                  Add the people you work with and choose what each of them may do. They sign in
                  with the email address you give here.
                </Empty>
              )}
            </>
          )}
        </Tabs>
      </PageBody>
      {person && q.data && (
        <PersonSheet
          key={person.id}
          person={person}
          directory={q.data}
          me={me}
          onClose={() => go(`/people${query}`)}
        />
      )}
      {adding && q.data && <AddPerson directory={q.data} onClose={() => setAdding(false)} />}
    </>
  );
}
