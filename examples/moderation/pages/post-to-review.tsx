import type { ReactNode } from "react";
import {
  Badge,
  count,
  FormError,
  Link,
  type RecordView,
  Skeleton,
  useAggregate,
  useRecords,
  When,
  words,
} from "unchained/ui";

/** A reported post with what helps to decide: who wrote it, and what others said about it. */
export function PostToReview({ post, children }: { post: RecordView; children: ReactNode }) {
  const author = post.links.user_id;
  const reports = useRecords("reports", { filters: { post_id: post.id, status: "open" } });
  return (
    <article>
      <h2 className="text-balance break-words text-display font-semibold">
        {String(post.values.title)}
      </h2>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-2">
        {author && (
          <Link to={`/r/users/${author.id}`} className="font-medium hover:underline">
            {author.title}
          </Link>
        )}
        <When at={String(post.values.created_at)} />
        {author && <History author={author.id} />}
      </p>
      <p className="mt-5 whitespace-pre-wrap break-words text-title leading-relaxed">
        {String(post.values.body)}
      </p>

      {children}

      <h3 className="mt-8 border-t border-line pt-5 font-medium">
        {count(Number(post.values.open_reports_count), "report")}
      </h3>
      {reports.error ? (
        <FormError error={reports.error} />
      ) : !reports.data ? (
        <Skeleton className="mt-3 h-3 w-56" />
      ) : (
        <ul className="mt-2 space-y-2">
          {reports.data.rows.map((report) => (
            <li key={report.id} className="flex flex-wrap items-baseline gap-x-2">
              <span className="w-24 shrink-0 font-medium">
                {words(String(report.values.reason))}
              </span>
              <span className="min-w-0 flex-1 break-words text-ink-2">
                {report.values.note ? String(report.values.note) : ""}
              </span>
              <span className="text-ink-3">{report.links.reporter_id?.title}</span>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

/** What this person's other posts were like. */
function History({ author }: { author: string }) {
  const removed = useAggregate("posts", {
    measure: "count",
    filters: { user_id: author, status: "removed" },
  });
  const n = Number(removed.data?.rows[0]?.value ?? 0);
  return n > 0 && <Badge tone="warn">{count(n, "post")} removed before</Badge>;
}
