import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Avatar, Button, FormError, Icon, Problem, Skeleton } from "../../components/index.ts";
import { api, queryClient } from "../../lib/api.ts";
import { words } from "../../lib/format.ts";
import { EntryPage } from "./entry-page.tsx";

const FIRST_PERSON = `await kernel.store.people.upsert({
  email: "you@example.com",
  name: "You",
  roles: ["admin"],
});`;

/** Development only: anyone can be anyone. The server refuses this in production. */
export function DevPicker() {
  const people = useQuery({
    queryKey: ["users"],
    queryFn: () => api<{ email: string; name: string; roles: string[] }[]>("login"),
  });
  const login = useMutation({
    mutationFn: (email: string) => api("login", "POST", { email }),
    onSuccess: () => queryClient.resetQueries(),
  });
  if (people.error) return <Problem error={people.error} retry={() => people.refetch()} />;
  if (people.data && !people.data.length) {
    return (
      <EntryPage
        title="Nobody can sign in yet"
        text="Add the first person in the code that starts your app, then start it again:"
      >
        <pre className="overflow-x-auto rounded-lg bg-panel p-3 font-mono text-small shadow-[0_0_0_1px_var(--line-strong)]">
          {FIRST_PERSON}
        </pre>
        <p className="mt-3 text-ink-2">
          With a role from <code className="font-mono text-small">admins</code> in your definition,
          they can add everyone else here in the app.
        </p>
        <Button className="mt-4" onClick={() => void people.refetch()}>
          Check again
        </Button>
      </EntryPage>
    );
  }
  return (
    <EntryPage title="Sign in" text="Development mode: choose who to be. There are no passwords.">
      <ul className="overflow-hidden rounded-lg bg-panel shadow-[0_0_0_1px_var(--line-strong)]">
        {(people.data ?? [null, null, null]).map((u, i) =>
          u ? (
            <li key={u.email} className="border-b border-line last:border-0">
              <button
                type="button"
                disabled={login.isPending}
                onClick={() => login.mutate(u.email)}
                className="group flex h-12 w-full items-center gap-3 px-3 text-left hover:bg-hover focus-visible:-outline-offset-2"
              >
                <Avatar name={u.name} />
                <span className="font-medium">{u.name}</span>
                <span className="min-w-0 flex-1 truncate text-right text-ink-3">
                  {u.roles.map(words).join(", ") || "No roles"}
                </span>
                <Icon
                  of={ChevronRight}
                  className="size-3.5 text-ink-3 transition-transform group-hover:translate-x-0.5"
                />
              </button>
            </li>
          ) : (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: placeholders never change
              key={i}
              className="flex h-12 items-center gap-3 border-b border-line px-3 last:border-0"
            >
              <Skeleton className="size-6 rounded-full" />
              <Skeleton className="h-3 w-28" />
            </li>
          ),
        )}
      </ul>
      <div className="mt-3">
        <FormError error={login.error} />
      </div>
    </EntryPage>
  );
}
