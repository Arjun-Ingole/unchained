import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { humanize, inSentence, labelsFor, singularOf } from "../src/core/words.ts";
import { createHandler } from "../src/index.ts";
import { Value } from "../src/ui/components/value.tsx";
import { money, optionLabel, percent } from "../src/ui/lib/format.ts";
import type { Column } from "../src/ui/lib/types.ts";
import { ORIGIN, setup } from "./setup.ts";

const column = (c: Partial<Column>): Column => ({
  ...{ name: "x", label: "Website", kind: "text", sensitive: false, primary: false },
  ...{ sortable: true, operators: [] },
  ...c,
});
const show = (c: Partial<Column>, value: unknown, record = {}, exact = false) =>
  renderToStaticMarkup(createElement(Value, { column: column(c), value, record, exact }));
const text = (html: string) => html.replace(/<[^>]+>/g, "");

test("labels are made from names in any style", () => {
  for (const [name, label] of Object.entries({
    created_at: "Created at",
    createdAt: "Created at",
    CREATED_AT: "Created at",
    userId: "User ID",
    user_id: "User ID",
    imageURL: "Image URL",
    HTMLBody: "HTML body",
    last4: "Last4",
    sku: "SKU",
    parentSku: "Parent SKU",
    image_urls: "Image URLs",
    bus_stops: "Bus stops",
    "Größe (cm)": "Größe (cm)",
  })) {
    expect(humanize(name)).toBe(label);
  }
});

test("a column's label leaves out what its values say already", () => {
  const labels = (columns: Record<string, string>) =>
    Object.fromEntries(
      labelsFor(Object.entries(columns).map(([name, kind]) => ({ name, kind }))).entries(),
    );
  expect(
    labels({
      ...{ created_at: "datetime", trialEndsOn: "date", due_date: "date", at: "datetime" },
      ...{ open_reports_count: "number", view_count: "number", address_count: "number" },
      ...{ turned_on: "boolean", looked_at: "text" },
    }),
  ).toEqual({
    ...{ created_at: "Created", trialEndsOn: "Trial ends", due_date: "Due date", at: "At" },
    ...{ open_reports_count: "Open reports", view_count: "View count" },
    ...{ address_count: "Address count", turned_on: "Turned on", looked_at: "Looked at" },
  });
  // Two columns must not get the same one.
  expect(labels({ paid_at: "datetime", paid: "boolean" })).toEqual({
    ...{ paid_at: "Paid at", paid: "Paid" },
  });
});

test("one record is called by the singular of its list", () => {
  for (const [label, one] of Object.entries({
    ...{ Customers: "customer", "Order items": "order item", Categories: "category" },
    ...{ People: "person", Addresses: "address", Boxes: "box", Statuses: "status" },
    ...{ Warehouses: "warehouse", Purchases: "purchase", Movies: "movie", SKUs: "SKU" },
    ...{ "API keys": "API key", Responses: "response", Invoices: "invoice", Days: "day" },
  })) {
    expect(singularOf(label)).toBe(one);
  }
  for (const label of ["News", "Series", "Stock", "Kunden", "Analysis", "Access", "顧客"]) {
    expect(singularOf(label)).toBeNull();
  }
  expect(["Order items", "API keys", "iPhone cases"].map(inSentence)).toEqual([
    ...["order items", "API keys", "iPhone cases"],
  ]);
});

describe("numbers", () => {
  test("amounts have the decimals of their currency and lose no digit", () => {
    expect(money("1234567890123456.50", "USD")).toBe("$1,234,567,890,123,456.50");
    expect(money("1250", "EUR", true)).toBe("€12.50");
    expect(money("-5", "EUR", true)).toBe("-€0.05");
    expect(money("1250", "JPY", true)).toBe("¥1,250");
    expect(money("0.1234", "USD")).toBe("$0.1234");
    expect(money("12.5000", "USD")).toBe("$12.50");
    expect(money("3", "usd")).toBe("$3.00");
    expect(money("1250", "gold coins")).toBe("1,250 gold coins");
  });
  test("percentages", () => {
    expect(percent("12.5")).toBe("12.5%");
    expect(percent("0.125", true)).toBe("12.5%");
    expect(percent("-1", true)).toBe("-100%");
    expect(percent("0.005", true)).toBe("0.5%");
  });
  test("the currency can be in another column", () => {
    const c = { kind: "number", format: { currency: "code" } } as const;
    expect(text(show(c, "3.5", { code: "GBP" }))).toBe("£3.50");
    expect(text(show(c, "3.5", { code: null }))).toBe("3.5");
  });
});

describe("links and pictures", () => {
  test("only open addresses that are safe to open", () => {
    const url = show({ format: "url" }, "https://www.example.com/a?b=1&c=2");
    expect(url).toContain('href="https://www.example.com/a?b=1&amp;c=2"');
    expect(url).toContain('rel="noopener noreferrer"');
    for (const bad of [
      "javascript:alert(1)",
      " java\nscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "example.com",
      "https://",
    ]) {
      for (const format of ["url", "image", "email"] as const) {
        expect(show({ format }, bad)).not.toContain("<a");
        expect(show({ format }, bad)).not.toContain("<img");
      }
    }
    expect(show({ format: "email" }, "a@example.com?bcc=b")).toContain("a@example.com%3Fbcc%3Db");
    expect(show({ format: "email" }, "a@example.com?bcc=b@example.com")).not.toContain("<a");
    expect(show({ format: "email" }, "a+b@example.com")).toContain("mailto:a%2Bb@example.com");
  });
  test("a picture is only loaded from a listed server, over HTTPS", () => {
    const from = (value: string) =>
      show({ format: "image", imageHosts: ["images.example.com"] }, value);
    expect(from("https://images.example.com/1.png")).toContain("<img");
    for (const other of [
      "http://images.example.com/1.png",
      "https://images.example.com.evil.test/1.png",
      "https://images.example.com:8443/1.png",
      "https://images.example.com@evil.test/1.png",
    ]) {
      expect(from(other)).not.toContain("<img");
      expect(from(other)).toContain("<a");
    }
  });
});

test("choices and lists are shown by what they are called", () => {
  const optionLabels = { 0: "Open", 1: "Closed" };
  expect(text(show({ kind: "enum", options: ["0", "1"], optionLabels }, 1))).toBe("Closed");
  expect(optionLabel({ optionLabels }, "constructor")).toBe("Constructor");
  expect(text(show({ kind: "list" }, ["a", "b c"]))).toBe("a, b c");
  expect(text(show({ kind: "list" }, [], {}, true))).toContain("Empty");
  expect(text(show({ kind: "datetime" }, "infinity"))).toBe("infinity");
});

describe("the content security policy", () => {
  const policy = async (imageHosts?: string[]) => {
    const { kernel } = await setup((def) => (imageHosts ? { ...def, imageHosts } : def));
    const handle = createHandler(kernel, {
      auth: { mode: "dev" },
      origin: ORIGIN,
      assets: new Map(),
    });
    return (await handle(new Request(ORIGIN))).headers.get("content-security-policy") ?? "";
  };
  test("lets in pictures from listed servers and nothing else", async () => {
    expect(await policy()).toContain("img-src 'self' data:;");
    const open = await policy(["images.example.com", "cdn.example.net:8443"]);
    expect(open).toContain(
      "img-src 'self' data: https://images.example.com https://cdn.example.net:8443;",
    );
    expect(open.replace(/img-src[^;]+/, "")).toBe((await policy()).replace(/img-src[^;]+/, ""));
  });
  test("can't be opened by a pattern or anything after a host", async () => {
    for (const host of [
      "*",
      "*.example.com",
      "https://example.com",
      "a.com; script-src *",
      "x.com/",
      "localhost",
    ]) {
      await expect(policy([host])).rejects.toThrow("the full name of one server");
    }
  });
});
