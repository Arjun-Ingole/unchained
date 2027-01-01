import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";
import { pglite } from "../../src/db/pglite.ts";
import { type AppDef, type Db, type Human, Kernel } from "../../src/index.ts";
import { buildUi } from "../../src/server/ui-build.ts";
import { emptyDatabase } from "../empty-database.ts";
import { SECRET } from "../setup.ts";
import { anchors, links, PAGES, ROOT, read } from "./markdown.ts";
import { type Sample, typecheck, writeSamples } from "./project.ts";
import { base } from "./shop/app.ts";

let written: Awaited<ReturnType<typeof writeSamples>>;
beforeAll(async () => {
  written = await writeSamples();
});
afterAll(() => written.remove());

const where = ({ block }: Sample) => `${block.page}:${block.line}`;

/** The shop's tables, and a place for Unchained's own records. */
async function shop() {
  const [main, system] = [await emptyDatabase(), await emptyDatabase()];
  await main.exec(await Bun.file(join(import.meta.dir, "shop/schema.sql")).text());
  return { main: pglite(main), system: pglite(system) };
}
/** The app definition an example is, or is part of. Null for one that isn't about that. */
async function definitionOf({ block, file }: Sample, main: Db): Promise<AppDef | null> {
  if (block.mark?.kind === "file" && block.mark.value === "app.ts") {
    return (await import(file)).app(main);
  }
  if (block.mark?.kind !== "in" || ["serve", "kernel"].includes(block.mark.value)) return null;
  const made = await import(file);
  if (made.definition) return made.definition(main);
  const def = base(main);
  return { ...def, resources: { ...def.resources, ...made.change } };
}

/** Adds people with these roles. */
const team =
  async (kernel: Kernel) =>
  async (name: string, ...roles: string[]): Promise<Human> => {
    const email = `${name}@example.test`;
    await kernel.store.people.upsert({ email, name, roles });
    return (await kernel.store.people.byEmail(email)) as Human;
  };

test("links lead to a file and a heading that exist", () => {
  const broken = PAGES.flatMap((page) =>
    links(page)
      .filter(({ to, anchor }) => {
        if (!existsSync(join(ROOT, to))) return true;
        return anchor !== undefined && !(to.endsWith(".md") && anchors(to).includes(anchor));
      })
      .map(({ to, anchor }) => `${page}: ${to}#${anchor ?? ""}`),
  );
  expect(broken).toEqual([]);
});

test("the messages in the troubleshooting page are still in the code", async () => {
  const code: string[] = [];
  for await (const file of new Glob("**/*.{ts,tsx}").scan(join(ROOT, "packages/unchained/src"))) {
    code.push(await Bun.file(join(ROOT, "packages/unchained/src", file)).text());
  }
  const all = code.join("\n");
  const messages = [...read("docs/troubleshooting.md").matchAll(/^\| `([^`]+)` \|/gm)];
  const gone = messages
    .map((m) => m[1] as string)
    // From Bun itself.
    .filter((m) => m !== "EADDRINUSE")
    .filter((m) => m.split("…").some((part) => !all.includes(part.trim())));
  expect(messages.length).toBeGreaterThan(40);
  expect(gone).toEqual([]);
});

describe("examples", () => {
  test("are valid code, and the tables of options are complete", async () => {
    const { out } = await typecheck(written.folder);
    expect(out).toBe("");
  });

  test("describe an app that starts on the shop's database", async () => {
    const { main, system } = await shop();
    const problems: string[] = [];
    let started = 0;
    for (const sample of written.samples) {
      try {
        const def = await definitionOf(sample, main);
        if (!def) continue;
        const kernel = await Kernel.create(def, { system, secret: SECRET });
        if (Object.keys(kernel.pages.files).length) await buildUi(kernel.pages.files);
        started++;
      } catch (e) {
        problems.push(`${where(sample)}: ${(e as Error).message}`);
      }
    }
    expect(problems).toEqual([]);
    expect(started).toBeGreaterThan(10);
  }, 60_000);

  test("refund an order as the page about actions says", async () => {
    const { main, system } = await shop();
    const { orders } = await written.exported("docs/actions.md", "refund: action");
    const def = base(main);
    const resources = { ...def.resources, orders };
    const kernel = await Kernel.create({ ...def, resources }, { system, secret: SECRET });
    const person = await team(kernel);
    const [sam, lena] = [await person("sam", "support"), await person("lena", "support", "lead")];
    const refund = async (h: Human, id: string, amount: string) => {
      const { version } = await kernel.records.get(h, "orders", id);
      const body = { version, input: { amount }, reason: "Arrived broken" };
      return kernel.actions.run(h, "orders", id, "refund", body);
    };
    const refunds = () =>
      main.read((tx) => tx.query("SELECT order_id::int, refunded_by FROM refunds"));

    await expect(refund(sam, "1", "41")).rejects.toThrow("more than the customer paid");
    expect(await refunds()).toEqual([]);
    expect((await refund(sam, "1", "40")).status).toBe("done");
    expect(await refunds()).toEqual([{ order_id: 1, refunded_by: "sam@example.test" }]);
    await expect(refund(sam, "3", "5")).rejects.toThrow("isn't available");

    const asked = await refund(lena, "2", "900");
    if (asked.status !== "pending") throw new Error("This should have waited for approval");
    await expect(kernel.approvals.decide(lena, asked.proposal, true)).rejects.toThrow(
      "Someone else has to approve",
    );
    await expect(kernel.approvals.decide(sam, asked.proposal, true)).rejects.toThrow();
    await kernel.approvals.decide(await person("max", "lead"), asked.proposal, true);
    expect(await refunds()).toHaveLength(2);
  });

  test("list and extend trials as the page about endpoints says", async () => {
    const { main, system } = await shop();
    const { app } = await written.exported("docs/pages.md", "defineApp(");
    const { extendMany } = await written.exported("docs/pages.md", "extendMany");
    const def: AppDef = app(main);
    const endpoints = { ...def.endpoints, extend_many: extendMany };
    const kernel = await Kernel.create({ ...def, endpoints }, { system, secret: SECRET });
    const sam = await (await team(kernel))("sam", "support");
    const trials = async () => {
      const answer = await kernel.endpoints.call(sam, "ending_trials", {});
      return answer.status === "done" ? (answer.result as { id: string; ends: string }[]) : [];
    };
    const until = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);

    expect(await trials()).toMatchObject([{ id: "1", customer: "Maya Lindqvist" }]);
    const input = { id: "1", until };
    await expect(kernel.endpoints.call(sam, "extend_trial", { input })).rejects.toThrow("reason");
    const reason = "They asked for more time";
    await kernel.endpoints.call(sam, "extend_trial", { input, reason });
    expect(await trials()).toMatchObject([{ ends: until }]);
    const many = (ids: string[]) =>
      kernel.endpoints.call(sam, "extend_many", { input: { ids, until }, reason });
    expect((await many(["2"])).status).toBe("done");
    expect(await trials()).toHaveLength(2);
    expect((await many(Array.from({ length: 11 }, (_, i) => `${i + 1}`))).status).toBe("pending");
  });
});
