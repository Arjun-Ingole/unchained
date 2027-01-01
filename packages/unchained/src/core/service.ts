import type { z } from "zod";
import { AppError } from "./errors.ts";

/** An error whose message is safe to show, from a call that may or may not have worked. */
export class ServiceError extends Error {}

export interface ServiceOptions {
  /** What people know it as. Used in messages, as in "Payments refused this". */
  name: string;
  /** The address everything is below, such as https://api.example.com/v1/. Nothing else is called. */
  url: string;
  /** Sent every time, such as the access key. A function is asked each time. */
  headers?: Record<string, string> | (() => Record<string, string>);
  /** The header for the key of a change. "Idempotency-Key" by default. */
  keyHeader?: string;
  /**
   * Finds the service's own explanation in the answer when it refuses, such as
   * `(body) => body?.error?.message`. People see it and the audit log keeps it.
   */
  // biome-ignore lint/suspicious/noExplicitAny: it is whatever the service sent
  problem?: (body: any) => unknown;
}
export interface ServiceRequest<T> {
  /** Sent as JSON, or as a form if it is a URLSearchParams. */
  body?: object;
  /** What the answer must look like. Only what this lists is returned. */
  answer: z.ZodType<T>;
  /** Both come from `call.send`. */
  key?: string;
  signal?: AbortSignal;
}
export type Service = <T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  request: ServiceRequest<T>,
) => Promise<T>;

/** What these mean is that no connection was made, so nothing can have been sent. */
const NOT_CONNECTED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);

/**
 * A small fetch() for `call.send`. It tells "certainly not done" (an AppError) from "unknown" (any
 * other error), stays at one address, and keeps keys and answers out of its messages.
 */
export function service(o: ServiceOptions): Service {
  const base = new URL(o.url.endsWith("/") ? o.url : `${o.url}/`);
  if (!["https:", "http:"].includes(base.protocol) || base.search || base.hash || base.username) {
    throw new Error(`${o.name}: its url has to be a plain web address`);
  }
  return async (method, path, { body, answer, key, signal }) => {
    const url = addressOf(o.name, base, path);
    const headers = new Headers(typeof o.headers === "function" ? o.headers() : o.headers);
    const secrets = [...headers.values()].flatMap((v) => [v, v.replace(/^\w+ /, "")]);
    if (key) headers.set(o.keyHeader ?? "Idempotency-Key", key);
    headers.set("Accept", "application/json");
    const form = body instanceof URLSearchParams;
    if (body && !form) headers.set("Content-Type", "application/json");
    let status: number;
    let text: string;
    try {
      const res = await fetch(url, {
        ...{ method, headers, signal: signal ?? AbortSignal.timeout(20_000) },
        ...(body ? { body: form ? body : JSON.stringify(body) } : {}),
        // A redirect could take the key and the data to somewhere nobody configured.
        redirect: "manual",
        // A connection used before can close just as this is sent, and it would be sent twice.
        keepalive: false,
      });
      status = res.status;
      text = await res.text();
    } catch (e) {
      if (NOT_CONNECTED.has((e as { code?: string }).code ?? "")) {
        throw new AppError("unavailable", `Can't reach ${o.name}. Nothing was sent.`);
      }
      throw new ServiceError(`The connection to ${o.name} broke before it answered.`);
    }
    const data = parse(text);
    if (status >= 400 && status < 500 && status !== 408) {
      const why = explanation(o, data, secrets);
      throw new AppError("conflict", `${o.name} refused this (${status})${why ? `: ${why}` : "."}`);
    }
    if (status < 200 || status > 299) {
      throw new ServiceError(`${o.name} answered with status ${status}.`);
    }
    const parsed = answer.safeParse(data);
    if (parsed.success) return parsed.data;
    // Names the place but never the value.
    const where = parsed.error.issues[0]?.path.join(".");
    throw new ServiceError(
      `${o.name} answered something unexpected${where ? ` at ${where}` : ""}.`,
    );
  };
}

/** Refuses a path that leads anywhere but where it says, such as one with a record's "../" in it. */
function addressOf(name: string, base: URL, path: string): string {
  const wanted = base.href + path.replace(/^\//, "");
  if (!URL.canParse(wanted) || new URL(wanted).href !== wanted) {
    throw new AppError("invalid", `This can't be sent to ${name}: a value doesn't fit an address.`);
  }
  return wanted;
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function explanation(o: ServiceOptions, body: unknown, secrets: string[]): string {
  let why: unknown;
  try {
    why = o.problem?.(body);
  } catch {
    return "";
  }
  if (typeof why !== "string") return "";
  const hidden = secrets.filter((s) => s.length > 7);
  return hidden.reduce((all, s) => all.replaceAll(s, "•••"), why).slice(0, 300);
}
