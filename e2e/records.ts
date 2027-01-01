/*
 * Drives the example app in a real browser: create, edit, filter, bulk, approval and export.
 *
 *   bun e2e/records.ts
 *
 * It starts its own server with an empty data folder, and removes both afterwards. Chrome is
 * looked up in the usual place; set CHROME to use another one. A step that fails leaves a
 * screenshot, and the exit code is 1.
 */
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer, { type ElementHandle, type Page } from "puppeteer-core";

const PORT = Number(process.env.PORT ?? 3190);
const ORIGIN = `http://localhost:${PORT}`;
const CHROME =
  process.env.CHROME ??
  (process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "/usr/bin/google-chrome");

const folder = await mkdtemp(join(tmpdir(), "unchained-e2e-"));
const server = Bun.spawn(["bun", join(import.meta.dir, "../examples/ops/main.ts")], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: join(folder, "data") },
  stdout: "ignore",
  stderr: "inherit",
});
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
const problems: string[] = [];

async function until<T>(what: string, check: () => Promise<T | false | undefined>): Promise<T> {
  const end = Date.now() + 15_000;
  while (Date.now() < end) {
    const found = await check();
    if (found) return found;
    await Bun.sleep(50);
  }
  throw new Error(`Waited too long for ${what}`);
}

/** Someone signed in, in a browser of their own. */
async function signIn(name: string) {
  const context = await browser.createBrowserContext({
    downloadBehavior: { policy: "allow", downloadPath: folder },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.setViewport({ width: 1440, height: 900 });
  page.on("pageerror", (e) => problems.push(`${name}: ${String(e)}`));
  await page.goto(ORIGIN);
  await page.evaluate(
    (email) =>
      fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      }),
    `${name}@acme.test`,
  );
  return page;
}

const sees = (page: Page, text: string) =>
  page.waitForFunction((t) => document.body.textContent.includes(t), {}, text);
const open = async (page: Page, path: string) => {
  await page.goto(ORIGIN + path);
  await page.waitForSelector("tbody tr");
};
/** Presses the last button or link that starts with this text, so an open dialog comes first. */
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
async function fill(page: Page, field: string, text: string) {
  const box = await page.waitForSelector(`#f-${field}`);
  await box?.click({ count: 3 });
  await box?.type(text);
}
const shift = async (page: Page, key: "J") => {
  await page.keyboard.down("Shift");
  await page.keyboard.press(key);
  await page.keyboard.up("Shift");
};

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
  await until("the server", () =>
    fetch(ORIGIN).then(
      (r) => r.ok,
      () => false,
    ),
  );
  const priya = await signIn("priya");
  const lena = await signIn("lena");

  await step("filter by a linked record from the keyboard", priya, async () => {
    await open(priya, "/r/invoices");
    await priya.keyboard.press("f");
    await priya.waitForSelector("input[placeholder='Filter by']:focus");
    await priya.keyboard.type("vendor");
    await priya.keyboard.press("Enter");
    await priya.waitForSelector("input[aria-label=Record]:focus");
    await priya.keyboard.type("halden");
    await priya.waitForFunction(
      () => document.querySelector("[role=option]")?.textContent === "Halden Cloud",
    );
    await priya.keyboard.press("Enter");
    await press(priya, "Apply");
    await sees(priya, "is Halden Cloud");
    await priya.waitForFunction(() => document.querySelectorAll("tbody tr").length === 7);
    if (!priya.url().includes("f.vendor_id=2")) throw new Error("The address has no filter");
    // The address is all someone else needs to see the same list.
    await open(lena, new URL(priya.url()).pathname + new URL(priya.url()).search);
    await sees(lena, "is Halden Cloud");
  });

  await step("say what is missing, then create", priya, async () => {
    await open(priya, "/r/invoices");
    await priya.keyboard.press("c");
    await priya.waitForSelector("#f-number");
    await press(priya, "Create");
    await sees(priya, "Fill this in.");
    await fill(priya, "number", "E2E-1");
    await fill(priya, "vendor_id", "halden");
    await priya.waitForFunction(
      () => document.querySelector("[role=option]")?.textContent === "Halden Cloud",
    );
    await priya.keyboard.press("Enter");
    await fill(priya, "amount", "120.50");
    await fill(priya, "currency", "USD");
    await priya.$eval("#f-due_date", (e) => (e as HTMLInputElement).focus());
    // The order of day and month depends on the browser's language. This date is the same in both.
    await priya.keyboard.type("02022027");
    await fill(priya, "reason", "Arrived by post today");
    await press(priya, "Create");
    await sees(priya, "E2E-1 created");
  });

  await step("edit, and review what someone else changed meanwhile", priya, async () => {
    await open(priya, "/r/vendors/3");
    await sees(priya, "Activity");
    await press(priya, "Edit");
    await fill(priya, "country", "FR");
    await fill(priya, "reason", "They moved to Paris");

    await open(lena, "/r/vendors/3");
    await sees(lena, "Activity");
    await press(lena, "Edit");
    await fill(lena, "country", "BE");
    await fill(lena, "reason", "They told me on the phone");
    await press(lena, "Save changes");
    await sees(lena, "saved");

    await press(priya, "Save changes");
    await sees(priya, "Lena Fischer changed this");
    await sees(priya, "Use theirs: BE");
    await press(priya, "Save changes");
    await sees(priya, "Brightline Couriers saved");
    await sees(priya, "They moved to Paris");
  });

  await step("change many at once and keep the failed ones selected", priya, async () => {
    // INV-2001 to INV-2003: two are open, and the last one is paid already.
    await open(priya, "/r/invoices?search=INV-200&sort=number&dir=asc");
    await priya.keyboard.press("j");
    await shift(priya, "J");
    await shift(priya, "J");
    await sees(priya, "3 selected");
    await press(priya, "Put on hold");
    await fill(priya, "note", "Check the address");
    await fill(priya, "reason", "The vendor asked us to wait");
    await press(priya, "Put on hold");
    await sees(priya, "1 failed and 2 done");
    await press(priya, "Keep 1 failed selected");
    await sees(priya, "1 selected");
  });

  await step("ask for approval and get it", lena, async () => {
    await open(priya, "/r/invoices?f.status=open&sort=amount&dir=desc");
    await priya.keyboard.press("j");
    await priya.keyboard.press("Enter");
    await press(priya, "Mark as paid");
    await fill(priya, "reference", "BANK-7781");
    await fill(priya, "reason", "Paid by bank transfer this morning");
    await press(priya, "Mark as paid");
    await sees(priya, "Sent for approval");
    await sees(priya, "Mark as paid is waiting for approval");

    await lena.goto(`${ORIGIN}/requests`);
    await sees(lena, "BANK-7781");
    await lena.keyboard.press("a");
    await sees(lena, "Approved and done");
    await priya.goto(`${ORIGIN}/requests?tab=mine`);
    await sees(priya, "Approved by Lena Fischer");
  });

  await step("reject with a reason", lena, async () => {
    await open(priya, "/r/vendors");
    await priya.keyboard.press("c");
    await fill(priya, "name", "Zephyr Glass");
    await fill(priya, "reason", "New supplier for the windows");
    await press(priya, "Send for approval");
    await sees(priya, "Nothing changes until");
    await lena.goto(`${ORIGIN}/requests`);
    await sees(lena, "New in Vendors: Zephyr Glass");
    await press(lena, "Reject");
    await fill(lena, "note", "We already have a supplier");
    await press(lena, "Reject");
    await sees(lena, "Nothing is waiting for you");
    await priya.goto(`${ORIGIN}/requests?tab=mine`);
    await sees(priya, "We already have a supplier");
  });

  await step("export what the filters show", lena, async () => {
    await open(lena, "/r/invoices?f.status=on_hold");
    await press(lena, "Export");
    await sees(lena, "Only what matches the current filters");
    await fill(lena, "reason", "Monthly check of held invoices");
    await press(lena, "Export");
    // The file appears a moment before its content does.
    const text = await until("the file", async () => {
      const name = (await readdir(folder)).find((f) => /^invoices-.*\.csv$/.test(f));
      return name && (await readFile(join(folder, name), "utf8"));
    });
    const lines = text.trim().split("\r\n");
    // 12 from the start and the two put on hold above.
    if (lines.length !== 15) throw new Error(`Expected 15 lines, got ${lines.length}`);
    if (!lines.slice(1).every((l) => l.includes("on_hold"))) throw new Error("Wrong records");
  });
} finally {
  await browser.close();
  server.kill();
  await server.exited;
  await rm(folder, { recursive: true, force: true });
}
for (const p of problems) console.log(`Error on the page: ${p}`);
process.exit(failed || problems.length ? 1 : 0);
