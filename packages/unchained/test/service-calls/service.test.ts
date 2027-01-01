import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { z } from "zod";
import { AppError, ServiceError, service } from "../../src/index.ts";
import { ACCESS_KEY, type Payments, paymentService } from "./payments.ts";

const Refund = z.object({ id: z.string() });

describe("service()", () => {
  let pay: Payments;
  beforeAll(async () => {
    pay = await paymentService();
  });
  afterAll(() => pay.stop());
  beforeEach(() => {
    pay.mood = "fine";
    pay.seen.length = 0;
  });
  const client = (over: Partial<Parameters<typeof service>[0]> = {}) =>
    service({
      ...{ name: "Payments", url: pay.url, headers: { Authorization: `Bearer ${ACCESS_KEY}` } },
      ...over,
    });
  const refund = (send = client(), path = "/refunds") =>
    send("POST", path, { body: { cents: 5 }, answer: Refund, key: crypto.randomUUID() });
  const problem = async (work: Promise<unknown>) =>
    work.then(
      () => null,
      (e) => e as Error,
    );

  test("returns only what the answer lists", async () => {
    expect(await refund()).toEqual({ id: `re_${pay.refunds.length}` });
    expect(pay.seen[0]).toMatchObject({ path: "/v1/refunds", body: '{"cents":5}' });
    expect(pay.seen[0]?.key).toHaveLength(36);
  });

  test("sends a form when asked to", async () => {
    pay.mood = "refuses";
    const body = new URLSearchParams({ cents: "5", note: "a&b" });
    await problem(client()("POST", "refunds", { body, answer: Refund }));
    expect(pay.seen[0]?.body).toBe("cents=5&note=a%26b");
  });

  test("tells a refusal from an unknown outcome", async () => {
    pay.mood = "refuses";
    expect(await problem(refund())).toBeInstanceOf(AppError);
    for (const mood of ["breaks", "drops", "deaf", "redirects", "babbles"] as const) {
      pay.mood = mood;
      const e = await problem(refund());
      expect(e).toBeInstanceOf(ServiceError);
      expect(e).not.toBeInstanceOf(AppError);
    }
  });

  test("knows that nothing was sent if there was no connection", async () => {
    const gone = await paymentService();
    gone.stop();
    for (const url of [gone.url, "http://nobody.invalid/"]) {
      const e = await problem(refund(client({ url })));
      expect(e).toBeInstanceOf(AppError);
      expect(e?.message).toBe("Payments can't be reached. Nothing was sent.");
    }
  });

  test("follows no redirect, so the access key goes nowhere else", async () => {
    pay.mood = "redirects";
    expect((await problem(refund()))?.message).toBe("Payments answered with status 307.");
    expect(pay.seen).toHaveLength(1);
  });

  test("refuses a path that leads somewhere else", async () => {
    for (const path of ["../admin", "/charges/../../admin", "a b", "x/%2e%2e/%2e%2e/y", "a\\b"]) {
      expect((await problem(refund(client(), path)))?.message).toContain("doesn't fit an address");
    }
    // These stay below the address, whatever they look like.
    await refund(client(), "//other.example/refunds");
    expect(pay.seen.map((s) => s.path)).toEqual(["/v1//other.example/refunds"]);
  });

  test("refuses a path that a value cuts short, and takes what comes after ? on its own", async () => {
    for (const id of ["cus_1#", "cus_1?x="]) {
      const e = await problem(refund(client(), `customers/${id}/cards`));
      expect(e).toBeInstanceOf(AppError);
      expect(e?.message).toContain("doesn't fit an address");
    }
    expect(pay.seen).toEqual([]);
    const send = (query: Record<string, string> | URLSearchParams) =>
      client()("POST", "refunds", { query, body: {}, answer: Refund });
    await send({ note: "a&b#c ?", to: "é" });
    await send(
      new URLSearchParams([
        ["id", "1"],
        ["id", "2"],
      ]),
    );
    await send({});
    expect(pay.seen.map((s) => s.path)).toEqual([
      "/v1/refunds?note=a%26b%23c+%3F&to=%C3%A9",
      "/v1/refunds?id=1&id=2",
      "/v1/refunds",
    ]);
  });

  test("keeps its access key out of what people see", async () => {
    pay.mood = "refuses";
    const e = await problem(refund(client({ problem: (b) => b?.error?.message })));
    expect(e?.message).toBe("Payments refused this (402): Card 4242 expired, asked with •••");
    // Also as it would be in an address.
    const headers = { Authorization: "Bearer sk/live+1234=" };
    const echo = () => "Bad key Bearer%20sk%2Flive%2B1234%3D, or sk%2Flive%2B1234%3D";
    expect((await problem(refund(client({ headers, problem: echo }))))?.message).toEndWith(
      "Bad key •••, or •••",
    );
    // Without `problem`, nothing of the answer is shown.
    expect((await problem(refund()))?.message).toBe("Payments refused this (402).");
    for (const broken of [() => 5, (b: { no: { such: string } }) => b.no.such]) {
      expect((await problem(refund(client({ problem: broken }))))?.message).toEndWith("(402).");
    }
  });

  test("needs a plain web address", () => {
    for (const url of ["ftp://x.test", "https://a:b@x.test", "https://x.test/?a=1"]) {
      expect(() => client({ url })).toThrow("plain web address");
    }
  });
});
