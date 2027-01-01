import type { Handler } from "../src/server/handler.ts";
import { ORIGIN } from "./setup.ts";

/** A browser for one person: keeps cookies and sends what the real app would send. */
export function browser(handle: Handler, origin = ORIGIN) {
  const jar = new Map<string, string>();
  async function send(path: string, init: RequestInit = {}): Promise<Response> {
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    const headers = { ...(cookie ? { cookie } : {}), ...(init.headers as object) };
    const res = await handle(new Request(new URL(path, origin), { ...init, headers }));
    for (const set of res.headers.getSetCookie()) {
      const [, name = "", value = ""] = /^([^=]+)=([^;]*)/.exec(set) ?? [];
      if (value) jar.set(name, value);
      else jar.delete(name);
    }
    return res;
  }
  const json = async (res: Response) => ({ status: res.status, body: await res.json() });
  const write = async (method: string, path: string, body: unknown) =>
    json(
      await send(`/api${path}`, {
        method,
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  return {
    jar,
    visit: send,
    get: async (path: string) => json(await send(`/api${path}`)),
    post: (path: string, body: unknown = {}) => write("POST", path, body),
    del: (path: string) => write("DELETE", path, {}),
    login: (name: string) => write("POST", "/login", { email: `${name}@acme.test` }),
  };
}
