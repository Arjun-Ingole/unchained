/*
 * Drives a small shop in a real browser, with a payment provider that loses connections: refund,
 * see that nobody knows the outcome, try again safely, settle by hand, and approve.
 *
 *   bun e2e/service-calls.ts
 *
 * Chrome is looked up in the usual place; set CHROME to use another one. A step that fails leaves
 * a screenshot, and the exit code is 1. With SHOTS=<folder>, every step leaves one.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer, { type ElementHandle, type Page } from "puppeteer-core";
import { pglite } from "../packages/unchained/src/db/pglite.ts";
import { serve } from "../packages/unchained/src/index.ts";
import { createShop, shopApp } from "../packages/unchained/test/service-calls/app.ts";
import { paymentService } from "../packages/unchained/test/service-calls/payments.ts";

const PORT = Number(process.env.PORT ?? 3191);
const CHROME =
  process.env.CHROME ??
  (process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "/usr/bin/google-chrome");

const [company, system] = [pglite(), pglite()];
const pay = await paymentService();
await createShop(company);
const { kernel, server, origin } = await serve(shopApp(company, pay), {
  ...{ system, port: PORT, auth: { mode: "dev" } },
  secret: "only-for-this-test-only-for-this-test",
});
const PEOPLE = { Sam: "support", Mia: "manager", Ben: "manager", Ada: "auditor" };
for (const [name, role] of Object.entries(PEOPLE)) {
  await kernel.store.people.upsert({ email: `${name}@shop.test`, name, roles: [role] });
}
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
const problems: string[] = [];

/** Someone signed in, in a browser of their own. */
async function signIn(name: keyof typeof PEOPLE) {
  const page = await (await browser.createBrowserContext()).newPage();
  page.setDefaultTimeout(8000);
  await page.setViewport({ width: 1440, height: 900 });
  page.on("pageerror", (e) => problems.push(`${name}: ${String(e)}`));
  // A step that failed can leave a form open, which asks before leaving.
  page.on("dialog", (d) => void d.accept());
  await page.goto(origin);
  await page.evaluate(
    (email) =>
      fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      }),
    `${name}@shop.test`,
  );
  return page;
}
const sees = (page: Page, text: string) =>
  page.waitForFunction((t) => document.body.textContent.includes(t), {}, text);
/** Presses the last button that is exactly this, so an open dialog comes first. */
async function press(page: Page, text: string) {
  const button = (await page.waitForFunction(
    (t) =>
      [...document.querySelectorAll<HTMLElement>("button")]
        .filter((e) => e.offsetParent && e.firstElementChild?.textContent?.trim().startsWith(t))
        .at(-1),
    {},
    text,
  )) as ElementHandle<HTMLElement>;
  await button.click();
}
const fill = async (page: Page, field: string, text: string) =>
  (await page.waitForSelector(`#f-${field}`))?.type(text);
async function refund(page: Page, id: number) {
  await page.goto(`${origin}/r/orders/${id}`);
  await press(page, "Refund");
  await fill(page, "note", "Sorry about that");
  await fill(page, "reason", "The parcel never arrived");
  await press(page, "Refund");
}

let failed = 0;
async function step(name: string, page: Page, run: () => Promise<unknown>) {
  let shots = process.env.SHOTS;
  try {
    await run();
    console.log(`ok    ${name}`);
  } catch (e) {
    failed++;
    shots ??= tmpdir();
    console.log(`FAIL  ${name}: ${(e as Error).message}\n      ${shots}`);
  }
  const shot = join(shots ?? "", `unchained-${name.replace(/\W+/g, "-")}.png`);
  if (shots) await page.screenshot({ path: shot as `${string}.png` });
}

try {
  const [sam, mia, ben] = [await signIn("Sam"), await signIn("Mia"), await signIn("Ben")];

  await step("refund, and hear what the service said", sam, async () => {
    await refund(sam, 1);
    await sees(sam, "Refund re_1 is on its way");
    await sees(sam, "Open the refund");
  });

  await step("lose the answer, and see that nobody knows", sam, async () => {
    pay.mood = "drops";
    await refund(sam, 2);
    await sees(sam, "outcome unknown");
    await sees(sam, "closed the connection without an answer");
    await sees(sam, "Try again safely");
    // The same form can't send another refund.
    await refund(mia, 2);
    await sees(mia, "An earlier change to this is still running, or nobody knows how it ended");
  });

  await step("find it among the requests and try again", mia, async () => {
    pay.mood = "fine";
    await mia.goto(`${origin}/requests`);
    await sees(mia, "#1002");
    await press(mia, "Try again safely");
    await sees(mia, "Refund re_2 is on its way");
    await mia.waitForFunction(() => !document.querySelector("[aria-label='Unknown outcomes']"));
    if (pay.refunds.length !== 2) throw new Error(`${pay.refunds.length} refunds instead of 2`);
  });

  await step("say how it ended after checking", sam, async () => {
    pay.mood = "deaf";
    await refund(sam, 3);
    await press(sam, "It wasn't done");
    await fill(sam, "settle", "Not in their dashboard");
    await sam.evaluate(() => (document.activeElement as HTMLElement).blur());
    await press(sam, "It wasn't done");
    await sees(sam, "Sam checked: it was not done");
    await sees(sam, "Not in their dashboard");
  });

  await step("approve one whose answer gets lost, and finish it there", ben, async () => {
    pay.mood = "drops";
    await refund(mia, 55);
    await sees(mia, "Sent for approval");
    await ben.goto(`${origin}/requests`);
    await press(ben, "Approve and run");
    await sees(ben, "but nobody knows how it ended");
    pay.mood = "fine";
    await press(ben, "Try again safely");
    await sees(ben, "Approved by Ben, and done.");
    await sees(ben, "Open the refund");
  });

  await step("leave a deleted order's refund to an auditor", sam, async () => {
    const ada = await signIn("Ada");
    pay.mood = "drops";
    await refund(sam, 4);
    await sees(sam, "outcome unknown");
    await company.write((tx) => tx.query("DELETE FROM orders WHERE id = 4"));
    await ada.goto(`${origin}/requests`);
    await sees(ada, "Refund 4 (Orders): outcome unknown");
    await press(ada, "It was done");
    await fill(ada, "settle", "Seen in their dashboard");
    await ada.evaluate(() => (document.activeElement as HTMLElement).blur());
    if (process.env.SHOTS) await ada.screenshot({ path: `${process.env.SHOTS}/auditor.png` });
    await press(ada, "It was done");
    await ada.waitForFunction(() => !document.querySelector("[aria-label='Unknown outcomes']"));
  });
} finally {
  await browser.close();
  await server.stop(true);
  pay.stop();
}
for (const p of problems) console.log(`Error on the page: ${p}`);
process.exit(failed || problems.length ? 1 : 0);
