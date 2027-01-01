import type { ReactNode } from "react";
import { useSignInInfo } from "./use-sign-in-info.ts";

/** The page around signing in. One narrow column, with the app's name so people know where they are. */
export function EntryPage({
  title,
  text,
  children,
}: {
  title: string;
  text?: ReactNode;
  children?: ReactNode;
}) {
  const app = useSignInInfo().data?.app ?? "";
  return (
    <main className="mx-auto flex min-h-full max-w-[380px] flex-col justify-center px-5 py-12">
      <p className="mb-5 flex h-5 items-center gap-2 font-semibold">
        {app && (
          <>
            <span
              aria-hidden="true"
              className="grid size-5 place-items-center rounded-[5px] bg-ink text-tiny text-canvas"
            >
              {app[0]?.toUpperCase()}
            </span>
            {app}
          </>
        )}
      </p>
      <h1 className="text-display font-semibold">{title}</h1>
      {text && <div className="mt-1 text-pretty text-ink-2">{text}</div>}
      <div className="mt-5">{children}</div>
    </main>
  );
}
