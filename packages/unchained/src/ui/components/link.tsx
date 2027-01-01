import type { ComponentProps, MouseEvent } from "react";
import { go } from "../lib/router.ts";

export function Link({ to, onClick, ...props }: ComponentProps<"a"> & { to: string }) {
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    if (props.target === "_blank") return;
    e.preventDefault();
    go(to);
  };
  return <a href={to} onClick={click} {...props} />;
}
