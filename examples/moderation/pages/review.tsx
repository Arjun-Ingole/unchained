import { ChevronDown, ChevronUp, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Button,
  count,
  cx,
  Empty,
  IconButton,
  PageActions,
  PageBody,
  Problem,
  type RecordView,
  relative,
  SkeletonRows,
  toast,
  useAction,
  useCommands,
  useRecord,
  useRecords,
} from "unchained/ui";
import type { Rule } from "../rules.ts";
import { PostToReview } from "./post-to-review.tsx";
import { RuleDialog } from "./rule-dialog.tsx";
import { Suggestion, useSuggestion } from "./suggestion.tsx";

/** The posts most people reported come first. */
const WAITING = {
  filters: { open_reports_count: { gt: "0" } },
  sort: "open_reports_count",
  dir: "desc",
} as const;

export default function Review() {
  const queue = useRecords("posts", WAITING);
  const posts = queue.data?.rows ?? [];
  const [at, show] = useCurrent(posts);
  const post = posts[at];
  const next = posts[at + 1];
  const previous = posts[at - 1];

  const leaveUp = useAction("posts", "leave_up");
  const remove = useAction("posts", "remove");
  const [choosing, setChoosing] = useState(false);
  const undo = useUndo(show);
  const suggestion = useSuggestion(post, undo.remember);
  const busy = leaveUp.isPending || remove.isPending || suggestion.busy || undo.busy;

  const decide = (rule?: Rule) => {
    if (!post || busy) return;
    setChoosing(false);
    const { id, version } = post;
    const done = {
      onSuccess: () => {
        undo.remember(id);
        toast({ title: rule ? "Removed" : "Left up", tone: "good" });
      },
      // Someone else was faster, for example. The queue has been read again by now.
      onError: (e: Error) => toast({ title: e.message, tone: "bad" }),
    };
    if (rule) {
      remove.mutate({ id, version, input: { rule }, reason: `Breaks the rule: ${rule}` }, done);
    } else {
      leaveUp.mutate({ id, version, reason: "Breaks no rule" }, done);
    }
  };

  const nothing = !post || busy;
  const keys = [
    { label: "Leave up", keys: "l", disabled: nothing, run: () => decide() },
    { label: "Remove", keys: "r", disabled: nothing, run: () => setChoosing(true) },
    {
      label: "Agree with the suggestion",
      keys: "a",
      disabled: nothing || !suggestion.request,
      run: () => suggestion.answer(true),
    },
    { label: "Undo", keys: "u", disabled: !undo.possible, run: undo.run },
    { label: "Next post", keys: "j", disabled: !next, run: () => next && show(next.id) },
    {
      label: "Previous post",
      keys: "k",
      disabled: !previous,
      run: () => previous && show(previous.id),
    },
  ];
  useCommands(keys.map((key) => ({ ...key, group: "Review" })));

  if (queue.error) return <Problem error={queue.error} retry={() => queue.refetch()} />;
  if (!queue.data) return <SkeletonRows />;
  return (
    <>
      <PageActions>
        <IconButton
          className="max-sm:hidden"
          label="Previous post"
          keys="k"
          icon={ChevronUp}
          disabled={!previous}
          onClick={() => previous && show(previous.id)}
        />
        <IconButton
          label="Next post"
          keys="j"
          icon={ChevronDown}
          disabled={!next}
          onClick={() => next && show(next.id)}
        />
        <IconButton
          label="Undo"
          keys="u"
          icon={Undo2}
          disabled={!undo.possible}
          onClick={undo.run}
        />
        <Button keys="l" disabled={!post} loading={leaveUp.isPending} onClick={() => decide()}>
          Leave up
        </Button>
        <Button
          tone="plain-danger"
          keys="r"
          disabled={!post}
          loading={remove.isPending}
          onClick={() => setChoosing(true)}
        >
          Remove
        </Button>
      </PageActions>
      {post ? (
        <div className="flex min-h-0 flex-1">
          <ol
            aria-label="Waiting"
            className="w-72 shrink-0 overflow-y-auto border-r border-line p-2 max-lg:hidden"
          >
            {posts.map((p, i) => (
              <li key={p.id}>
                <Waiting post={p} current={i === at} onOpen={() => show(p.id)} />
              </li>
            ))}
          </ol>
          <PageBody width="text">
            <PostToReview key={post.id} post={post}>
              <Suggestion {...suggestion} />
            </PostToReview>
          </PageBody>
        </div>
      ) : (
        <Empty title="All done">Posts appear here when someone reports them.</Empty>
      )}
      {choosing && post && (
        <RuleDialog
          title={String(post.values.title)}
          onChoose={decide}
          onClose={() => setChoosing(false)}
        />
      )}
    </>
  );
}

function Waiting({
  post,
  current,
  onOpen,
}: {
  post: RecordView;
  current: boolean;
  onOpen: () => void;
}) {
  const { title, open_reports_count: reports, created_at: written } = post.values;
  return (
    <button
      type="button"
      aria-current={current}
      onClick={onOpen}
      className={cx(
        "w-full rounded-md px-2.5 py-1.5 text-left",
        current ? "bg-active" : "hover:bg-hover",
      )}
    >
      <span className="block truncate font-medium">{String(title)}</span>
      <span className="text-small text-ink-3">
        {count(Number(reports), "report")} · {relative(String(written))}
      </span>
    </button>
  );
}

/** Which post is on screen. It stays when the list changes, and the next follows when it is gone. */
function useCurrent(posts: RecordView[]): [number, (id: string) => void] {
  const [current, setCurrent] = useState({ id: "", at: 0 });
  const found = posts.findIndex((p) => p.id === current.id);
  const at = found >= 0 ? found : Math.max(0, Math.min(current.at, posts.length - 1));
  const id = posts[at]?.id ?? "";
  useEffect(() => setCurrent({ id, at }), [id, at]);
  return [at, (next) => setCurrent({ id: next, at })];
}

/** Takes back the last decision made here, and shows that post again. */
function useUndo(show: (id: string) => void) {
  const [last, setLast] = useState<string>();
  // Its newest version, to be sure nobody changed the decision in the meantime.
  const post = useRecord("posts", last);
  const reopen = useAction("posts", "reopen");
  const possible = !!last && !!post.data && !post.isFetching && !reopen.isPending;
  return {
    possible,
    busy: reopen.isPending,
    remember: setLast,
    run: () => {
      if (!possible) return;
      reopen.mutate(
        { id: post.data.id, version: post.data.version, reason: "Decided too quickly" },
        {
          onSuccess: () => {
            setLast(undefined);
            show(post.data.id);
            toast({ title: "Back in the queue", description: String(post.data.values.title) });
          },
          onError: (e) => toast({ title: e.message, tone: "bad" }),
        },
      );
    },
  };
}
