/*
 * Opens the main screens of every example in a real browser, in both themes and on a phone, and
 * goes through the review queue from the keyboard.
 *
 *   bun e2e/examples.ts           fails if a screen doesn't load
 *   bun e2e/examples.ts --save    also takes the pictures in docs/images again
 *
 * Each example starts with an empty data folder. Set CHROME if Chrome isn't in the usual place.
 */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer, { type ElementHandle, type Page } from "puppeteer-core";

const IMAGES = join(import.meta.dir, "../docs/images");
const save = process.argv.includes("--save");
const CHROME =
  process.env.CHROME ??
  (process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "/usr/bin/google-chrome");

const DESKTOP = { width: 1280, height: 800, deviceScaleFactor: 1.5 };
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

interface Screen {
  path: string;
  /** Opens something on the page first. */
  open?: (page: Page) => Promise<unknown>;
  /** The names of its pictures, without the theme. Left out if the docs don't show it. */
  picture?: string;
  phone?: string;
}

/** The first record of the list, beside it. */
const openFirst = async (page: Page) => {
  await page.keyboard.press("j");
  await page.keyboard.press("Enter");
  await sees(page, "Activity");
};
const press = async (page: Page, label: string) => {
  const button = await page.waitForFunction(
    (t) => [...document.querySelectorAll("button")].find((b) => b.textContent === t),
    {},
    label,
  );
  await (button as ElementHandle<Element>).click();
};
const sees = (page: Page, text: string) =>
  page.waitForFunction((t) => document.body.textContent.includes(t), {}, text);

const EXAMPLES: Record<string, { email: string; screens: Screen[] }> = {
  support: {
    email: "jonas@support.test",
    screens: [
      { path: "/d/today", picture: "support-dashboard", phone: "support-phone" },
      { path: "/r/customers?search=noor.laurent", open: openFirst, picture: "support-customer" },
      {
        path: "/r/workspaces?f-gt.credit_balance=100",
        open: async (page) => {
          await openFirst(page);
          await press(page, "Give credit");
          await sees(page, "What the customer will read");
        },
        picture: "support-credit",
      },
      { path: "/r/subscriptions?f.status=trialing" },
      { path: "/r/features" },
    ],
  },
  shop: {
    email: "carmen@shop.test",
    screens: [
      { path: "/d/overview", picture: "shop-dashboard" },
      { path: "/r/orders?f.status=paid", open: openFirst },
      { path: "/r/products?f.category=kitchen" },
      { path: "/r/refunds", open: openFirst },
      { path: "/import/products" },
    ],
  },
  moderation: {
    email: "tess@moderation.test",
    screens: [
      { path: "/p/review", picture: "moderation-review" },
      { path: "/d/overview" },
      { path: "/r/posts", open: openFirst },
      { path: "/r/users" },
    ],
  },
};

const problems: string[] = [];

async function shown(page: Page, origin: string, screen: Screen) {
  await page.goto(origin + screen.path, { waitUntil: "networkidle0" });
  await screen.open?.(page);
  await page.waitForNetworkIdle({ idleTime: 150 });
  const text = await page.evaluate(() => document.body.textContent);
  const problem = /stopped working|couldn.t be loaded|something went wrong/i.exec(text);
  if (problem) throw new Error(`It says "${problem[0]}"`);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (wide > 0) throw new Error(`It is ${wide}px too wide`);
}

async function look(origin: string, name: string, size: "desktop" | "phone") {
  const { email, screens } = EXAMPLES[name] as (typeof EXAMPLES)[string];
  // A browser of its own, so that all of them can run at the same time and keep their focus.
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => problems.push(`${name}: ${String(e)}`));
    await page.setViewport(size === "phone" ? PHONE : DESKTOP);
    await page.goto(origin, { waitUntil: "networkidle0" });
    await page.evaluate(
      (email) =>
        fetch("/api/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email }),
          // An answer nobody reads would count as a request that never ends.
        }).then((r) => r.text()),
      email,
    );
    for (const theme of ["light", "dark"]) {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
      for (const screen of screens) {
        // A phone has no keyboard to open a record with, and the dialogs are the same.
        const s = size === "phone" ? { path: screen.path } : screen;
        const title = `${name}${screen.path}, ${size}, ${theme}`;
        try {
          await shown(page, origin, s);
          const file = size === "phone" ? screen.phone : screen.picture;
          if (save && file) {
            const path = join(IMAGES, `${file}-${theme}.webp`) as `${string}.webp`;
            await page.screenshot({ path, type: "webp", quality: 82 });
          }
          console.log(`ok    ${title}`);
        } catch (e) {
          problems.push(`${title}: ${(e as Error).message}`);
        }
      }
    }
    if (name === "moderation" && size === "desktop") await review(page, origin);
  } finally {
    await browser.close();
  }
}

/** Decides with one key, takes it back with another, and removes with two. */
async function review(page: Page, origin: string) {
  await page.goto(`${origin}/p/review`, { waitUntil: "networkidle0" });
  const title = () => page.$eval("article h2", (e) => e.textContent);
  const posts = () => page.$$eval("ol[aria-label=Waiting] li", (all) => all.length);
  const [first, all] = [await title(), await posts()];
  await page.keyboard.press("l");
  await sees(page, "Left up");
  await page.waitForNetworkIdle({ idleTime: 150 });
  if ((await posts()) !== all - 1) problems.push("review: the post is still in the queue");
  await page.keyboard.press("u");
  await sees(page, "Back in the queue");
  await page.waitForNetworkIdle({ idleTime: 150 });
  if ((await title()) !== first) problems.push("review: undo shows another post");
  // What an agent suggests is shown next to the post, and agreeing does it.
  await sees(page, "Sample agent suggests");
  await page.keyboard.press("a");
  await sees(page, "Agreed and done");
  await page.waitForNetworkIdle({ idleTime: 150 });
  if ((await posts()) !== all - 1) problems.push("review: agreeing didn't decide");
  await page.keyboard.press("u");
  await page.waitForNetworkIdle({ idleTime: 150 });
  await page.keyboard.press("r");
  await sees(page, "Which rule does it break?");
  await page.keyboard.press("2");
  await sees(page, "Removed");
  await page.waitForNetworkIdle({ idleTime: 150 });
  if ((await posts()) !== all - 1) problems.push("review: the removed post is still there");
  console.log("ok    review from the keyboard");
}

const folder = await mkdtemp(join(tmpdir(), "unchained-examples-"));
if (save) await mkdir(IMAGES, { recursive: true });
const servers = Object.keys(EXAMPLES).map((name, i) => {
  const port = Number(process.env.PORT ?? 3195) + i;
  const server = Bun.spawn(["bun", join(import.meta.dir, `../examples/${name}/main.ts`)], {
    env: { ...process.env, PORT: String(port), DATA_DIR: join(folder, name) },
    stdout: "pipe",
    stderr: "inherit",
  });
  return { name, server, origin: `http://localhost:${port}` };
});
try {
  const looks = servers.map(async ({ name, server, origin }) => {
    // It says so once it is ready.
    await server.stdout.getReader().read();
    await Promise.all([look(origin, name, "desktop"), look(origin, name, "phone")]);
  });
  for (const done of await Promise.allSettled(looks)) {
    if (done.status === "rejected") problems.push(String(done.reason));
  }
} finally {
  for (const { server } of servers) server.kill();
  await Promise.all(servers.map(({ server }) => server.exited));
  await rm(folder, { recursive: true, force: true });
}
for (const p of problems) console.log(`FAIL  ${p}`);
process.exit(problems.length ? 1 : 0);
