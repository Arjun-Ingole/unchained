import type { ReactNode } from "react";
import type { Column } from "../lib/types.ts";

/** The address if it is one a browser may open. Text from a record can say anything. */
function webAddress(text: string): URL | null {
  const url = URL.canParse(text) ? new URL(text) : null;
  return url && /^https?:$/.test(url.protocol) ? url : null;
}

const Out = ({ to, children }: { to: string; children: ReactNode }) => (
  <a
    href={to}
    target="_blank"
    rel="noopener noreferrer"
    className="rounded-sm underline decoration-line-strong decoration-1 underline-offset-[3px] hover:text-ink hover:decoration-ink-3"
  >
    {children}
  </a>
);

/** A link to another site or an email address, or only its text if it isn't one. */
export function Address({ text, email = false }: { text: string; email?: boolean }) {
  if (email) {
    if (!/^[^\s@]+@[^\s@]+$/.test(text)) return text;
    return <Out to={`mailto:${encodeURIComponent(text).replace("%40", "@")}`}>{text}</Out>;
  }
  const url = webAddress(text);
  return url ? <Out to={url.href}>{text.replace(/^https?:\/\/(www\.)?|\/$/g, "")}</Out> : text;
}

/** A small picture, if the app lists the server it is on. The browser refuses any other. */
export function Picture({ column, text, large }: { column: Column; text: string; large: boolean }) {
  const url = webAddress(text);
  if (url?.protocol !== "https:" || !column.imageHosts?.includes(url.host)) {
    return <Address text={text} />;
  }
  const image = (
    <img
      src={url.href}
      alt={column.label}
      loading="lazy"
      referrerPolicy="no-referrer"
      className={
        large
          ? "max-h-40 max-w-full rounded-md object-contain"
          : "size-6 rounded object-cover align-middle"
      }
    />
  );
  return large ? <Out to={url.href}>{image}</Out> : image;
}
