/*
 * Drives the tables teams really have in a real browser: times without a time zone seen from
 * several places, lists, choices, amounts, links, pictures, keys of two columns and a view.
 *
 *   bun e2e/tables.ts
 *
 * Works like records.ts: its own server and data, and a screenshot of a step that fails.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer, { type ElementHandle, type Page } from "puppeteer-core";
import { pglite } from "../packages/unchained/src/db/pglite.ts";
import { cuid, defineApp, now, resource, serve } from "../packages/unchained/src/index.ts";

const PORT = Number(process.env.PORT ?? 3191);
const CHROME =
  process.env.CHROME ??
  (process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "/usr/bin/google-chrome");

const shop = pglite();
await shop.write(async (tx) => {
  for (const sql of [
    `CREATE TABLE products (id text PRIMARY KEY, name text NOT NULL, state integer NOT NULL,
       tags text[] NOT NULL, price_cents integer, currency char(3), site text, photo text,
       size text CHECK (size IN ('small', 'large')), "launchesAt" timestamp(3),
       "updatedAt" timestamp(3) NOT NULL)`,
    `CREATE TABLE stock (shelf text, product text REFERENCES products(id), pieces integer NOT NULL,
       PRIMARY KEY (shelf, product))`,
    "CREATE VIEW scarce AS SELECT p.id, p.name, s.pieces FROM products p JOIN stock s ON s.product = p.id",
    `INSERT INTO products VALUES ('p1', 'Lamp', 1, '{new,"a, b"}', 1250, 'EUR', 'https://example.com/lamp',
       'https://elsewhere.example/lamp.png', 'small', '2026-07-01 00:01', '2026-01-01')`,
    "INSERT INTO stock VALUES ('A, 1', 'p1', 3)",
  ]) {
    await tx.query(sql);
  }
});
const staff = { access: ["staff"] };
const fields = ["name", "state", "tags", "price_cents", "currency", "size", "launchesAt"];
const app = defineApp({
  name: "Shop",
  databases: { main: shop },
  auditors: ["staff"],
  resources: {
    products: resource({
      ...{ label: "Products", table: "products", title: "name", read: ["staff"] },
      columns: [...fields, "site", "photo", "shout"],
      choices: { state: { 0: "Draft", 1: "For sale" } },
      display: {
        name: { help: "As printed on the box." },
        price_cents: { label: "Price", format: { currency: "currency", cents: true } },
        site: { format: "url" },
        photo: { format: "image" },
      },
      computed: { shout: { value: (r) => String(r.name).toUpperCase() } },
      defaults: { id: cuid },
      touch: { updatedAt: now },
      create: { fields, ...staff },
      edit: { fields, ...staff },
    }),
    stock: resource({
      ...{ label: "Stock", table: "stock", title: "product", read: ["staff"] },
      columns: ["product", "shelf", "pieces"],
      links: { product: "products" },
      edit: { fields: ["pieces"], ...staff },
    }),
    scarce: resource({
      ...{ label: "Scarce", table: "scarce", title: "name", read: ["staff"] },
      ...{ columns: ["name", "pieces"], primaryKey: "id" },
    }),
  },
});
const server = await serve(app, {
  system: pglite(),
  secret: "only-for-this-test-only-for-this-test",
  auth: { mode: "dev" },
  port: PORT,
});
const { origin } = server;
await server.kernel.store.people.upsert({
  ...{ email: "kim@shop.test", name: "Kim", roles: ["staff"] },
});

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
const problems: string[] = [];
async function signIn(zone: string) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.setViewport({ width: 1440, height: 900 });
  await page.emulateTimezone(zone);
  page.on("pageerror", (e) => problems.push(`${zone}: ${String(e)}`));
  await page.goto(origin);
  await page.evaluate(() =>
    fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "kim@shop.test" }),
    }),
  );
  return page;
}
const sees = (page: Page, text: string) =>
  page.waitForFunction((t) => document.body.textContent.includes(t), {}, text);
async function press(page: Page, text: string) {
  const button = (await page.waitForFunction(
    (t) =>
      [...document.querySelectorAll<HTMLElement>("button, a")]
        .filter((e) => e.offsetParent && !(e as HTMLButtonElement).disabled)
        .filter((e) => e.textContent?.trim().startsWith(t) || e.ariaLabel === t)
        .at(-1),
    {},
    text,
  )) as ElementHandle<HTMLElement>;
  await button.click();
}
const fill = async (page: Page, field: string, text: string) => {
  const box = await page.waitForSelector(`#f-${field}`);
  await box?.click({ count: 3 });
  await box?.type(text);
};
const value = (page: Page, selector: string) =>
  page.$eval(selector, (e) => (e as HTMLInputElement).value);
const same = (found: unknown, wanted: unknown) => {
  if (JSON.stringify(found) !== JSON.stringify(wanted)) {
    throw new Error(`Expected ${JSON.stringify(wanted)}, got ${JSON.stringify(found)}`);
  }
};
const stored = async (sql: string) => (await shop.read((tx) => tx.query(sql)))[0];

let failed = 0;
async function step(name: string, page: Page, run: () => Promise<unknown>) {
  try {
    await run();
    console.log(`ok    ${name}`);
  } catch (e) {
    failed++;
    const shot = join(tmpdir(), `unchained-${name.replace(/\W+/g, "-")}.png`);
    await page.screenshot({ path: shot as `${string}.png` });
    console.log(`FAIL  ${name}: ${(e as Error).message}\n      ${shot}`);
  }
}

try {
  // The same moment, on the clock of each place, before and after moving it by eight minutes.
  for (const [zone, shown, before, after] of [
    ["America/New_York", "Jun 30, 2026, 8:01", "2026-06-30T20:01", "2026-06-30T20:09"],
    ["Asia/Kolkata", "Jul 1, 2026, 5:31", "2026-07-01T05:31", "2026-07-01T05:39"],
    ["Pacific/Chatham", "Jul 1, 2026, 12:46", "2026-07-01T12:46", "2026-07-01T12:54"],
  ] as const) {
    const page = await signIn(zone);
    await step(`a time without a zone, seen from ${zone}`, page, async () => {
      const at = `UPDATE products SET "launchesAt" = '2026-07-01 00:01' WHERE id = 'p1'`;
      await shop.write((tx) => tx.query(at));
      await page.goto(`${origin}/r/products/p1`);
      await sees(page, shown);
      await press(page, "Edit");
      await page.waitForSelector("#f-launchesAt");
      same(await value(page, "#f-launchesAt"), before);
      await page.$eval(
        "#f-launchesAt",
        (e, text) => {
          const input = e as HTMLInputElement;
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          set?.call(input, text);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        },
        after,
      );
      await fill(page, "reason", "The launch moved");
      await press(page, "Save changes");
      await sees(page, "saved");
      const row = await stored(
        `SELECT "launchesAt"::text AS at, "updatedAt" > now() - interval '1 minute' AS fresh
         FROM products WHERE id = 'p1'`,
      );
      same(row, { at: "2026-07-01 00:09:00", fresh: true });
    });
  }

  const page = await signIn("Europe/Berlin");
  await step("values look like what they are", page, async () => {
    await page.goto(`${origin}/r/products/p1`);
    for (const text of ["€12.50", "For sale", "example.com/lamp", "LAMP", "a, b"]) {
      await sees(page, text);
    }
    // Not a listed server, so there is a link and no request for the picture.
    same(await page.$$eval("dd img", (all) => all.length), 0);
    same(
      await page.$eval("dd a[href*=elsewhere]", (e) => e.getAttribute("rel")),
      "noopener noreferrer",
    );
  });

  await step("create without typing what the app fills in", page, async () => {
    await page.goto(`${origin}/r/products`);
    await page.waitForSelector("tbody tr");
    await page.keyboard.press("c");
    await sees(page, "As printed on the box");
    await fill(page, "name", "Chair");
    await (await page.waitForSelector("#f-state"))?.click();
    await page.waitForSelector("[role=option]");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    for (const tag of ["wood, oak", "old"]) {
      await fill(page, "tags", tag);
      if (tag !== "old") await page.keyboard.press("Enter");
    }
    // The last one wasn't confirmed with Enter, and still counts.
    await fill(page, "reason", "New in the shop");
    await press(page, "Create");
    await sees(page, "Chair created");
    const row = await stored("SELECT length(id) AS n, tags FROM products WHERE name = 'Chair'");
    same(row, { n: 25, tags: ["wood, oak", "old"] });
  });

  await step("a record whose key has two columns", page, async () => {
    await page.goto(`${origin}/r/stock`);
    await page.waitForSelector("tbody tr");
    await press(page, "Lamp");
    await sees(page, "A, 1");
    await press(page, "Edit");
    await fill(page, "pieces", "9");
    await fill(page, "reason", "Counted them again");
    await press(page, "Save changes");
    await sees(page, "Lamp saved");
    same(await stored("SELECT pieces FROM stock"), { pieces: 9 });
    await page.reload();
    await sees(page, "Counted them again");
  });

  await step("a view can be opened but not changed", page, async () => {
    await page.goto(`${origin}/r/scarce/p1`);
    await sees(page, "Pieces");
    const buttons = await page.$$eval("button", (all) => all.map((b) => b.textContent));
    if (buttons.some((b) => /^(Edit|New)/.test(b ?? ""))) throw new Error("There is a button");
  });
} finally {
  await browser.close();
}
for (const p of problems) console.log(`Error on the page: ${p}`);
process.exit(failed || problems.length ? 1 : 0);
