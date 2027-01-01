import { beforeAll, describe, expect, test } from "bun:test";
import { sqlite } from "unchained";
import { open, start } from "../../packages/unchained/test/example.ts";
import { moderationApp, people } from "./app.ts";
import { fill } from "./sample-data.ts";
import { suggest } from "./suggestions.ts";

type Someone = Awaited<ReturnType<Awaited<ReturnType<typeof open>>["as"]>>;
let app: Awaited<ReturnType<typeof open>>;
let tess: Someone;
let omar: Someone;

beforeAll(async () => {
  const db = sqlite(":memory:");
  await fill(db);
  app = await open(moderationApp(db), people);
  [tess, omar] = await Promise.all([app.as("tess"), app.as("omar")]);
}, 30_000);

const waiting = { filters: { open_reports_count: { gt: "0" } } };
const nextPost = async () => {
  const [post] = await tess.list("posts", { ...waiting, sort: "open_reports_count", dir: "desc" });
  if (!post) throw new Error("Nothing to review");
  return post;
};
const reportsOf = async (post: string, status: string) =>
  (await tess.list("reports", { filters: { post_id: post, status } })).length;

test("starts from an empty folder", async () => {
  const main = `${import.meta.dir}/main.ts`;
  const { said, status, me } = await start(main, "tess@moderation.test");
  expect(said).toContain("Moderation is running");
  expect(status).toBe(200);
  expect(me.pages.map((p: { name: string }) => p.name)).toEqual(["review"]);
}, 30_000);

test("starts with suggestions, once, which every moderator can answer", async () => {
  await suggest(app.kernel, "tess@moderation.test");
  const made = (await app.kernel.approvals.list(tess.human)).filter((r) => !r.stale);
  await suggest(app.kernel, "tess@moderation.test");
  const seen = (await app.kernel.approvals.list(omar.human)).filter((r) => !r.stale);
  expect(made.length).toBeGreaterThan(2);
  expect(seen.map((r) => r.id)).toEqual(made.map((r) => r.id));
  for (const r of seen) {
    expect(r).toMatchObject({ resource: "posts", action: "remove", canDecide: true });
    expect(r.agent?.name).toBe("Sample agent");
  }
});

describe("a reported post", () => {
  test("is removed with all its reports answered, and comes back with them", async () => {
    const { id, values } = await nextPost();
    const reports = Number(values.open_reports_count);
    const answered = await reportsOf(id, "upheld");
    await tess.run("posts", id, "remove", { rule: "spam" });
    expect(await tess.get("posts", id)).toMatchObject({
      ...{ status: "removed", removed_for: "spam", open_reports_count: 0 },
    });
    expect(await reportsOf(id, "open")).toBe(0);
    expect(await reportsOf(id, "upheld")).toBe(answered + reports);

    await tess.run("posts", id, "reopen");
    expect(await tess.get("posts", id)).toMatchObject({
      ...{ status: "published", removed_for: null, open_reports_count: reports },
    });
    expect(await reportsOf(id, "open")).toBe(reports);
  });

  test("leaves the queue when it may stay", async () => {
    const before = (await tess.list("posts", waiting)).length;
    const { id } = await nextPost();
    await tess.run("posts", id, "leave_up");
    expect((await tess.get("posts", id)).status).toBe("published");
    expect((await tess.list("posts", waiting)).length).toBe(before - 1);
    await expect(tess.run("posts", id, "leave_up")).rejects.toThrow();
  });

  test("is decided once when two people are looking at it", async () => {
    const { id, version } = await nextPost();
    await omar.run("posts", id, "leave_up");
    const late = { version, input: { rule: "spam" }, reason: "Looked like spam" };
    await expect(app.kernel.actions.run(tess.human, "posts", id, "remove", late)).rejects.toThrow();
    expect((await tess.get("posts", id)).status).toBe("published");
  });

  test("can be judged by an agent, but a person decides", async () => {
    const { kernel } = app;
    const { token } = await kernel.createAgent(tess.human, {
      ...{ name: "Helper", resources: ["posts", "reports", "users"], canPropose: true, days: 1 },
    });
    const agent = await kernel.store.agents.byToken(token);
    if (!agent) throw new Error("No agent");
    const { id, version } = await nextPost();
    const advice = { version, input: { rule: "scam" }, reason: "It asks for a password" };
    const asked = await kernel.actions.run(agent, "posts", id, "remove", advice);
    if (asked.status !== "pending") throw new Error("It should wait");
    expect((await tess.get("posts", id)).status).toBe("published");
    await tess.approve(asked.proposal);
    expect(await tess.get("posts", id)).toMatchObject({ status: "removed", removed_for: "scam" });

    const user = (await tess.list("users", { filters: { status: "active" } }))[0];
    if (!user) throw new Error("No users");
    const warn = { version: user.version, input: { message: "Stop" }, reason: "Posts a lot" };
    await expect(kernel.actions.run(agent, "users", user.id, "warn", warn)).rejects.toThrow();
  });
});

describe("a user", () => {
  const somebody = async () => {
    const [user] = await tess.list("users", { filters: { status: "active" } });
    return user?.id as string;
  };

  test("is warned by any moderator, and banned only by a lead", async () => {
    const id = await somebody();
    const before = Number((await tess.get("users", id)).warnings_count);
    await tess.run("users", id, "warn", { message: "Please stay friendly." });
    expect(Number((await tess.get("users", id)).warnings_count)).toBe(before + 1);
    expect(await tess.list("warnings", { filters: { user_id: id } })).toHaveLength(before + 1);

    expect(await tess.offered("users", id)).not.toContain("ban");
    await expect(tess.run("users", id, "ban")).rejects.toThrow();
    await omar.run("users", id, "ban");
    expect((await tess.get("users", id)).status).toBe("banned");
    await expect(tess.run("users", id, "unban")).rejects.toThrow();
    await omar.run("users", id, "unban");
  });

  test("has an address that only a lead can read", async () => {
    const id = await somebody();
    expect((await omar.get("users", id)).email).toEndWith("@example.test");
    expect((await tess.get("users", id)).email).not.toContain("example");
  });
});

test("the dashboard has something to show in every part", async () => {
  const { widgets } = await tess.dashboard("overview");
  for (const w of widgets) {
    if (w.kind === "error") throw new Error(`${w.label}: ${w.message}`);
    if (w.kind === "number") expect(Number(w.value)).toBeGreaterThan(0);
    else expect(w.rows.length).toBeGreaterThan(1);
  }
});
