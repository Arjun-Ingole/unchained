import { useMutation, useQuery } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import {
  Avatar,
  Button,
  Empty,
  FormError,
  Icon,
  Problem,
  Skeleton,
  TextField,
} from "../../components/index.ts";
import { ApiError, api } from "../../lib/api.ts";
import { go } from "../../lib/router.ts";
import type { Me } from "../../lib/types.ts";
import { LimitFields, type Limits } from "../agents/limits.tsx";

interface Asked {
  client: { name: string; site: string | null; redirectHost: string; local: boolean };
  wantsToPropose: boolean;
  resources: { name: string; label: string }[];
}

/** Who is really asking. The name is the program's own claim; the host is what we can check. */
const Origin = ({ client }: { client: Asked["client"] }) => (
  <div className="rounded-lg border border-line px-3.5 py-3">
    <p className="text-ink-2">
      Access goes to <span className="break-words font-medium text-ink">{client.redirectHost}</span>
      {client.local && ", a program on this computer"}
    </p>
    {client.site && client.site !== client.redirectHost && (
      <p className="mt-0.5 text-ink-3">
        Described by <span className="break-all">{client.site}</span>
      </p>
    )}
    <p className="mt-2 flex gap-2 text-warn">
      <Icon of={TriangleAlert} className="mt-0.5 size-4" />
      <span>
        {client.local
          ? "Any program on this computer could be asking. Only continue if you just started connecting one yourself."
          : client.site
            ? "Only continue if you started this and know this address."
            : "The program chose its own name, and nobody checked it. Only continue if you started this and know this address."}
      </span>
    </p>
  </div>
);

function Form({ me, asked }: { me: Me; asked: Asked }) {
  const { client } = asked;
  const [name, setName] = useState(client.name);
  const [limits, setLimits] = useState<Limits>({
    resources: [],
    canPropose: asked.wantsToPropose,
    days: "30",
  });
  const decide = useMutation({
    mutationFn: (approve: boolean) =>
      api<{ redirect: string }>("oauth/decision", "POST", {
        request: Object.fromEntries(new URLSearchParams(location.search)),
        ...(approve ? { approve, name, ...limits, days: Number(limits.days) } : { approve }),
      }),
    onSuccess: ({ redirect }) => location.assign(redirect),
  });
  const busy = (approve: boolean) =>
    (decide.isPending || decide.isSuccess) && decide.variables === approve;
  const waiting = decide.isPending || decide.isSuccess;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!waiting) decide.mutate(true);
      }}
    >
      <div className="flex items-center gap-3">
        <Avatar name={client.name} agent />
        <h1 className="min-w-0 break-words text-display font-semibold">Connect {client.name}?</h1>
      </div>
      <p className="mb-5 mt-2 text-ink-2">
        It will act for you in {me.app}. It can never do more than you can, or see sensitive fields.
      </p>
      <div className="space-y-5">
        <Origin client={client} />
        <LimitFields value={limits} onChange={setLimits} resources={asked.resources} />
        <TextField
          label="Name"
          hint="How it appears to you, and in the audit log."
          required
          maxLength={80}
          value={name}
          onChange={setName}
        />
        <FormError error={decide.error} />
      </div>
      <div className="mt-6 grid grid-cols-2 gap-2">
        <Button loading={busy(false)} disabled={busy(true)} onClick={() => decide.mutate(false)}>
          Don't connect
        </Button>
        <Button
          type="submit"
          tone="primary"
          loading={busy(true)}
          disabled={busy(false) || !limits.resources.length || !name.trim()}
        >
          Connect
        </Button>
      </div>
      <p className="mt-3 text-center text-small text-ink-3">
        {limits.resources.length
          ? `You return to ${client.redirectHost}.`
          : "Choose at least one thing it can read."}
      </p>
    </form>
  );
}

/** Where someone decides about a program that wants to connect. Opened by that program. */
export function ConsentPage({ me }: { me: Me }) {
  const q = useQuery({
    queryKey: ["oauth", location.search],
    queryFn: () => api<Asked>(`oauth/request${location.search}`),
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto flex min-h-full max-w-[440px] flex-col justify-center px-5 py-10">
        {q.data?.resources.length === 0 ? (
          <Empty title="There is nothing you could share">
            You don't have access to any data in {me.app} yet, so a program can't get any from you.
          </Empty>
        ) : q.data ? (
          <Form me={me} asked={q.data} />
        ) : q.error instanceof ApiError && q.error.status === 422 ? (
          <Empty
            icon={TriangleAlert}
            title="This program can't be connected"
            action={<Button onClick={() => go("/")}>Go to {me.app}</Button>}
          >
            {q.error.message} It got no access.
          </Empty>
        ) : q.error ? (
          <Problem error={q.error} retry={() => q.refetch()} />
        ) : (
          <div role="status" className="space-y-4">
            <span className="sr-only">Loading</span>
            <Skeleton className="h-6 w-56" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-28 w-full" />
          </div>
        )}
        <p className="mt-8 border-t border-line pt-3 text-center text-small text-ink-3">
          Signed in as {me.user.name}, {me.user.email}
        </p>
      </div>
    </main>
  );
}
