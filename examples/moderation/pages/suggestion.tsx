import { Bot } from "lucide-react";
import { Button, Icon, type RecordView, toast, useDecision, useWaiting, words } from "unchained/ui";

/** What an agent, or someone else, asks to do with this post, and how to answer. */
export function useSuggestion(post: RecordView | undefined, onDone: (post: string) => void) {
  const waiting = useWaiting("posts", post?.id ?? "");
  const decision = useDecision();
  // If the post changed since, it was about something else.
  const request = waiting.data?.find((r) => r.canDecide && !r.stale);
  const answer = (approve: boolean) => {
    if (!request || !post || decision.isPending) return;
    const { id } = request;
    const note = "A moderator saw it differently";
    decision.mutate(approve ? { id, approve } : { id, approve, note }, {
      onSuccess: () => {
        if (approve) onDone(post.id);
        toast({ title: approve ? "Agreed and done" : "Turned down", tone: "good" });
      },
      onError: (e) => toast({ title: e.message, tone: "bad" }),
    });
  };
  return { request, answer, busy: decision.isPending };
}

export function Suggestion({ request, answer, busy }: ReturnType<typeof useSuggestion>) {
  if (!request) return null;
  const { actionLabel, agent, requester, reason, input } = request;
  return (
    <section
      aria-label="Suggestion"
      className="mt-5 flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg bg-accent-soft px-3.5 py-3"
    >
      <Icon of={Bot} className="mt-0.5 size-4 text-accent" />
      <div className="min-w-0 flex-1 basis-56">
        <p>
          {agent?.name ?? requester.name} suggests{" "}
          <span className="font-medium">
            {actionLabel}
            {input.rule ? `: ${words(String(input.rule))}` : ""}
          </span>
        </p>
        <p className="break-words text-ink-2">{reason}</p>
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={busy} onClick={() => answer(false)}>
          Disagree
        </Button>
        <Button size="sm" keys="a" loading={busy} onClick={() => answer(true)}>
          Agree
        </Button>
      </div>
    </section>
  );
}
