/*
 * A FAKE payment service. It runs on this computer, moves no money and forgets everything when it
 * stops. It is only here so that the example works without an account anywhere. In your own app,
 * leave this file out and give `service()` in main.ts your provider's address and key.
 *
 * Like most real ones, it remembers the key of each refund, and answers the same again instead of
 * paying twice.
 */

/** Refund exactly this much to see what happens when an answer gets lost. */
export const LOSES_ANSWER = 4.04;

export function startFakePayments() {
  const done = new Map<string, { id: string; amount: number }>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const key = request.headers.get("Idempotency-Key");
      if (request.method !== "POST" || new URL(request.url).pathname !== "/v1/refunds" || !key) {
        return Response.json({ error: "Not a refund" }, { status: 400 });
      }
      const before = done.get(key);
      if (before) return Response.json(before);
      const { payment, amount } = (await request.json()) as { payment: string; amount: number };
      if (!payment.startsWith("pay_")) {
        return Response.json({ error: "There is no such payment" }, { status: 404 });
      }
      const refund = { id: `re_${crypto.randomUUID().slice(0, 8)}`, amount };
      done.set(key, refund);
      if (amount === LOSES_ANSWER) return new Response("Lost", { status: 502 });
      return Response.json(refund);
    },
  });
  return { url: `http://127.0.0.1:${server.port}/v1/`, done, stop: () => server.stop(true) };
}
