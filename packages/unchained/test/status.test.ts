import { describe, expect, test } from "bun:test";
import { manifest } from "../src/core/manifest.ts";
import { tonesOf } from "../src/core/status.ts";
import type { Display } from "../src/index.ts";
import { setup } from "./setup.ts";

const guess = (name: string, options: string[], optionLabels?: Record<string, string>) =>
  tonesOf({ name, options, ...(optionLabels ? { optionLabels } : {}) });

describe("choices", () => {
  test("that say how it goes are recognised", () => {
    expect(guess("status", ["draft", "sent"])).toEqual({ draft: "waiting", sent: "none" });
    expect(guess("orderStatus", ["new", "paid"])).toEqual({ new: "none", paid: "done" });
    expect(guess("payment", ["pending", "paid", "failed"])).toEqual({
      ...{ pending: "waiting", paid: "done", failed: "bad" },
    });
    // What a code is called decides, not the code.
    expect(guess("status", ["0", "1"], { 0: "On hold", 1: "Active" })).toEqual({
      ...{ 0: "waiting", 1: "good" },
    });
  });

  test("can be called anything, also what every object has", () => {
    const options = ["constructor", "__proto__", "paid", "failed"];
    const tones = Object.entries(guess("status", options) ?? {}).map(([, tone]) => `${tone}`);
    expect(tones).toEqual(["none", "none", "done", "bad"]);
  });

  test("that are only names aren't", () => {
    expect(guess("role", ["owner", "admin", "member"])).toBeNull();
    expect(guess("plan", ["free", "team", "business"])).toBeNull();
    expect(guess("state", ["CA", "NY", "TX"])).toBeNull();
    expect(guess("gender", ["female", "male", "unknown"])).toBeNull();
    expect(guess("status", [])).toBeNull();
  });

  test("follow the definition instead, if it says so", () => {
    const column = { name: "status", options: ["open", "paid", "void"] };
    expect(tonesOf(column, { waiting: ["open"] })).toEqual({
      ...{ open: "waiting", paid: "none", void: "none" },
    });
    expect(tonesOf(column, false)).toBeNull();
  });
});

const start = (display: Record<string, Display>) =>
  setup((def) => ({
    ...def,
    resources: { ...def.resources, invoices: { ...def.resources.invoices, display } as never },
  }));

test("lists, records and forms get what the definition says", async () => {
  const t = await start({ status: { status: { waiting: ["open"], done: ["paid"] } } });
  const invoices = manifest(t.kernel, t.priya).find((r) => r.name === "invoices");
  expect(invoices?.columns.find((c) => c.name === "status")?.tones).toEqual({
    ...{ open: "waiting", on_hold: "none", paid: "done" },
  });
});

test("a status that can't be right stops the app from starting", async () => {
  const refused = (display: Record<string, Display>) => expect(start(display)).rejects;
  await refused({ status: { status: { good: ["opne"] } } }).toThrow(`"opne" isn't one of`);
  await refused({ status: { status: { good: ["open"], bad: ["open"] } } }).toThrow("two statuses");
  await refused({ number: { status: {} } }).toThrow("has no choices");
}, 30_000);
