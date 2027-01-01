import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { ApiError } from "../lib/api.ts";
import { Button } from "./button.tsx";
import { Icon } from "./icon.tsx";

const Notice = ({
  icon,
  title,
  children,
  action,
}: {
  icon?: LucideIcon | undefined;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) => (
  <div className="mx-auto flex max-w-[340px] flex-col items-center px-6 py-[max(48px,14vh)] text-center">
    {icon && <Icon of={icon} className="mb-3 size-6 text-ink-3" />}
    <p className="text-balance font-medium">{title}</p>
    {children && <p className="mt-1 text-pretty text-ink-3">{children}</p>}
    {action && <div className="mt-4 flex gap-2">{action}</div>}
  </div>
);

/** Nothing to show. Say what will appear here, and offer the next step if there is one. */
export const Empty = Notice;

const TITLES: Record<number, string> = {
  0: "You're offline, or the server is",
  401: "You've been signed out",
  404: "This isn't here",
  429: "Too many requests",
};

/** Something failed to load. The server's messages are written for people, so they are shown. */
export const Problem = ({ error, retry }: { error: Error; retry?: () => void }) => {
  const title =
    error instanceof ApiError &&
    (error.code === "mfa_required" ? "Confirm it's you to see this" : TITLES[error.status]);
  return (
    <div role="alert">
      <Notice
        title={title || error.message}
        action={retry && <Button onClick={retry}>Try again</Button>}
      >
        {title && error.message}
      </Notice>
    </div>
  );
};

/** Why a form or action failed, shown next to its buttons. */
export const FormError = ({ error }: { error: Error | null }) =>
  error && (
    <p role="alert" className="rounded-md bg-bad-soft px-3 py-2 text-bad">
      {error.message}
    </p>
  );
