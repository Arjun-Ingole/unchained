import { QueryClient } from "@tanstack/react-query";

export class ApiError extends Error {
  constructor(
    message: string,
    /** The HTTP status, or 0 when the server couldn't be reached. */
    readonly status: number,
    /** The server's reason, e.g. "conflict" or "mfa_required". See core/errors.ts. */
    readonly code = "",
  ) {
    super(message);
  }
}

type Confirm = () => Promise<boolean>;
let confirmIdentity: Confirm | null = null;
let confirming: Promise<boolean> | null = null;

/**
 * Called when the server answers "mfa_required". Resolve to true once the person has confirmed
 * who they are, and the request is sent again. Requests that fail together share one prompt.
 */
export const onMfaRequired = (confirm: Confirm) => {
  confirmIdentity = confirm;
};
const confirmedIdentity = () => {
  confirming ??= (confirmIdentity?.() ?? Promise.resolve(false)).finally(() => {
    confirming = null;
  });
  return confirming;
};

const tooMany = (res: Response) => {
  const seconds = Number(res.headers.get("retry-after"));
  if (!(seconds > 0)) return "Too many requests. Wait a moment and try again.";
  const wait = seconds < 90 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`;
  return `Too many requests. Try again in ${wait}.`;
};

/** Sends a request and returns the response, for answers that aren't JSON. Throws like api(). */
export async function request(path: string, method = "GET", body?: unknown): Promise<Response> {
  const send = () =>
    fetch(`/api/${path}`, {
      method,
      ...(method === "GET"
        ? {}
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }),
    }).catch(() => {
      throw new ApiError("Can't reach the server. Check your connection and try again.", 0);
    });
  const problemOf = (r: Response) => (r.ok ? null : r.json().catch(() => ({})));
  let res = await send();
  let data = await problemOf(res);
  if (data?.code === "mfa_required" && (await confirmedIdentity())) {
    res = await send();
    data = await problemOf(res);
  }
  if (!data) return res;
  // The session ended. Loading "me" again brings up the sign-in page.
  if (res.status === 401 && path !== "me") queryClient.invalidateQueries({ queryKey: ["me"] });
  const message = res.status === 429 ? tooMany(res) : (data.error ?? "Something went wrong.");
  throw new ApiError(message, res.status, data.code);
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  return (await request(path, method, body)).json().catch(() => ({})) as Promise<T>;
}

/** Downloads the file a request answers with, under the name the server gave it. */
export async function download(path: string, method = "GET", body?: unknown): Promise<void> {
  const res = await request(path, method, body);
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1];
  saveFile(await res.blob(), name ?? "download");
}

/** Hands a file to the browser's own downloads. */
export function saveFile(file: Blob, name: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status > 0),
    },
  },
});
