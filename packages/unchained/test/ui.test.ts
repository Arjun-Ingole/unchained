import { afterEach, describe, expect, test } from "bun:test";
import { ApiError, api, onMfaRequired } from "../src/ui/lib/api.ts";
import { compact, count, digits, relative, words } from "../src/ui/lib/format.ts";
import { ticks } from "../src/ui/lib/ticks.ts";

describe("colours", async () => {
  const css = await Bun.file(new URL("../src/ui/styles.css", import.meta.url)).text();
  const tokens = new Map<string, [string, string]>();
  for (const [, name, light, dark] of css.matchAll(
    /--([\w-]+):\s*light-dark\((#\w{6}), (#\w{6})\)/g,
  )) {
    // The first value counts. Later ones are for people who ask for more contrast.
    if (!tokens.has(name as string)) tokens.set(name as string, [light as string, dark as string]);
  }
  tokens.set("on-solid", ["#ffffff", "#ffffff"]);

  const luminance = (hex: string) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string, theme: 0 | 1) => {
    const [x, y] = [a, b].map((n) => {
      const pair = tokens.get(n);
      if (!pair) throw new Error(`No colour called ${n}`);
      return luminance(pair[theme]);
    }) as [number, number];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const check = (minimum: number, pairs: [string, string][]) => {
    const low = pairs.flatMap(([a, b]) =>
      ([0, 1] as const)
        .filter((theme) => contrast(a, b, theme) < minimum)
        .map((theme) => `${a} on ${b}, ${theme ? "dark" : "light"}`),
    );
    expect(low).toEqual([]);
  };
  const surfaces = ["canvas", "panel", "raised", "field", "hover", "active"];

  test("text is readable on every surface, in both themes", () => {
    check(4.5, [
      ...["ink", "ink-2", "ink-3", "accent", "good", "warn", "bad"].flatMap((ink) =>
        surfaces.map((s): [string, string] => [ink, s]),
      ),
      ...["accent", "good", "warn", "bad"].map((c): [string, string] => [c, `${c}-soft`]),
      ["ink-3", "accent-soft"],
      ["ink", "thumb"],
      ["ink-2", "thumb"],
      ["on-solid", "accent-solid"],
      ["on-solid", "accent-solid-hover"],
      ["on-solid", "bad-solid"],
      ["on-solid", "bad-solid-hover"],
      ["tip-ink", "tip"],
      ["tip-ink-2", "tip"],
    ]);
  });
  test("focus rings and the edges of checkboxes stand out", () => {
    check(
      3,
      ["focus", "line-control", "accent-solid"].flatMap((c) =>
        ["canvas", "panel", "raised", "field"].map((s): [string, string] => [c, s]),
      ),
    );
  });
});

describe("format", () => {
  const now = Date.parse("2027-06-15T12:00:00Z");
  const ago = (minutes: number) => relative(new Date(now - minutes * 60_000), now);

  test("recent times are relative, older ones are dates", () => {
    expect([ago(0.5), ago(5), ago(59.9), ago(60), ago(1439)]).toEqual([
      "just now",
      "5m ago",
      "59m ago",
      "1h ago",
      "23h ago",
    ]);
    expect(ago(60 * 24 * 10)).not.toContain("2027");
    expect(ago(60 * 24 * 400)).toContain("2026");
  });
  test("a time in the future is a date, never 'just now'", () => {
    expect(ago(-90)).not.toContain("ago");
    expect(ago(-90)).not.toBe("just now");
  });
  test("large values keep every digit", () => {
    expect(digits("12345678901234567890.10")).toBe("12,345,678,901,234,567,890.10");
    expect(digits("-1234")).toBe("-1,234");
    expect(digits("999")).toBe("999");
  });
  test("words and counts", () => {
    expect(words("on_hold")).toBe("On hold");
    expect(count(1, "entry", "entries")).toBe("1 entry");
    expect(count(2, "day")).toBe("2 days");
    expect(compact(12_900)).toContain("K");
  });
});

describe("chart axis", () => {
  test("uses round steps that cover the values and zero", () => {
    expect(ticks([12, 288])).toEqual([0, 100, 200, 300]);
    expect(ticks([0.1, 0.3])).toEqual([0, 0.1, 0.2, 0.3]);
    expect(ticks([-40, 60])).toEqual([-50, -25, 0, 25, 50, 75]);
  });
  test("has a scale even without values", () => {
    expect(ticks([])).toEqual([0, 1]);
    expect(ticks([0, 0])).toEqual([0, 1]);
  });
});

describe("api errors", () => {
  const real = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = real;
    onMfaRequired(async () => false);
  });
  /** Answers each request with the next response, then repeats the last one. */
  const answer = (...responses: [number, object, Record<string, string>?][]) => {
    let sent = 0;
    globalThis.fetch = (async () => {
      const [status, body, headers] = responses[Math.min(sent++, responses.length - 1)] as [
        number,
        object,
        Record<string, string>?,
      ];
      return Response.json(body, { status, ...(headers ? { headers } : {}) });
    }) as unknown as typeof fetch;
    return () => sent;
  };
  const problem = (p: Promise<unknown>) => p.then(() => null).catch((e) => e as ApiError);
  const mfa: [number, object] = [403, { error: "Enter your code.", code: "mfa_required" }];

  test("says how long to wait after too many requests", async () => {
    answer([429, { error: "Too many" }, { "Retry-After": "20" }]);
    const e = await problem(api("x"));
    expect(e?.status).toBe(429);
    expect(e?.message).toBe("Too many requests. Try again in 20 seconds.");
  });
  test("keeps the server's message and code", async () => {
    answer([409, { error: "It changed.", code: "conflict" }]);
    const e = await problem(api("x", "POST"));
    expect(e).toBeInstanceOf(ApiError);
    expect([e?.message, e?.code]).toEqual(["It changed.", "conflict"]);
  });
  test("sends the request again only after the person confirmed", async () => {
    const sent = answer(mfa, [200, { ok: true }]);
    onMfaRequired(async () => true);
    expect(await api<{ ok: boolean }>("x", "POST")).toEqual({ ok: true });
    expect(sent()).toBe(2);
  });
  test("doesn't send it again when they cancel, or forever when it keeps failing", async () => {
    const cancelled = answer(mfa);
    onMfaRequired(async () => false);
    expect((await problem(api("x", "POST")))?.code).toBe("mfa_required");
    expect(cancelled()).toBe(1);
    const failing = answer(mfa);
    onMfaRequired(async () => true);
    expect((await problem(api("x", "POST")))?.code).toBe("mfa_required");
    expect(failing()).toBe(2);
  });
  test("requests that need confirming together share one prompt", async () => {
    answer(mfa, mfa, [200, {}]);
    let prompts = 0;
    onMfaRequired(async () => {
      prompts++;
      await Bun.sleep(5);
      return true;
    });
    await Promise.all([api("a", "POST"), api("b", "POST")]);
    expect(prompts).toBe(1);
  });
});
