import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A made-up payment provider that goes wrong the way real ones do. Like them, it remembers each
 * key with its answer, and keeps a list of what it really did.
 */
export type Mood =
  | "fine"
  /** Does the work, then closes the connection without an answer. */
  | "drops"
  /** Does the work, then answers after `delay`. */
  | "slow"
  /** Does the work, then answers with an error. */
  | "breaks"
  /** Closes the connection before doing anything. */
  | "deaf"
  | "refuses"
  | "redirects"
  /** Does the work, then answers something that isn't a refund. */
  | "babbles";

export const ACCESS_KEY = "sk_test_do_not_show_this";

export async function paymentService() {
  const refunds: { id: string; key: string; body: Record<string, string> }[] = [];
  const seen: { path: string; key: string; body: string }[] = [];
  const answers = new Map<string, string>();
  const state = {
    ...{ mood: "fine" as Mood, delay: 3500, refunds, seen },
    /** Called once the request arrived, before anything is done. */
    arrived: async () => {},
  };
  const server = createServer(async (req, res) => {
    const body = await read(req);
    const key = String(req.headers["idempotency-key"] ?? "");
    seen.push({ path: req.url ?? "", key, body });
    const { mood, delay } = state;
    await state.arrived();
    const answer = (status: number, data: unknown, headers = {}) =>
      res.writeHead(status, headers).end(typeof data === "string" ? data : JSON.stringify(data));
    if (req.headers.authorization !== `Bearer ${ACCESS_KEY}`) return answer(401, {});
    if (mood === "deaf") return req.socket.destroy();
    if (mood === "redirects") return answer(307, "", { Location: "/elsewhere" });
    if (mood === "refuses") {
      const message = `Card 4242 expired, asked with ${ACCESS_KEY}`;
      return answer(402, { error: { message } });
    }
    if (!answers.has(key) || !key) {
      const id = `re_${refunds.length + 1}`;
      refunds.push({ id, key, body: JSON.parse(body) });
      answers.set(key, JSON.stringify({ id, card: "4242 4242", secret: "cs_private" }));
    }
    if (mood === "drops") return req.socket.destroy();
    if (mood === "breaks") return answer(500, { error: { message: "database is down" } });
    if (mood === "babbles") return answer(200, "<html>Welcome</html>");
    if (mood === "slow") await Bun.sleep(delay);
    return answer(200, answers.get(key));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  const stop = () => {
    server.closeAllConnections();
    server.close();
  };
  return Object.assign(state, { url: `http://127.0.0.1:${port}/v1`, stop });
}
export type Payments = Awaited<ReturnType<typeof paymentService>>;

async function read(req: IncomingMessage): Promise<string> {
  let text = "";
  for await (const part of req) text += part;
  return text;
}
