import { describe, expect, test } from "bun:test";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { change, names, projects } from "./generated.ts";
import { command, exec, linkPackages, start, typecheck } from "./project.ts";
import { clinic, legacy, orm, saas, shop } from "./schemas.ts";

const { folder, generate, build } = await projects();

describe("a generated project type-checks, starts and shows", () => {
  test("a shop, with changes allowed", async () => {
    const p = await build("shop", shop, ["--write"]);
    expect(names(p.me)).toEqual(["customers", "order_items", "orders", "products"]);
    expect(p.pages.customers).not.toContain("never-show-this");
    expect(p.pages.orders).toContain("Ada Berg");
    expect(p.pages.orders).not.toContain("4242");
    expect(await p.file("resources/products.ts")).toContain("archive: { set: { is_active: false }");
    expect(await p.file("resources/customers.ts")).toContain("nothing fills in password_hash");
  });

  test("tables whose keys and times the app fills in, a key of two columns and a view", async () => {
    const p = await build("orm", orm, ["--write"]);
    expect(names(p.me)).toEqual(["account", "regions", "seats", "tickets"]);
    const editor = await p.editor();
    const create = async (resource: string, input: object) => {
      const made = await editor(`/api/r/${resource}`, { input, reason: "A new customer" });
      expect([resource, made.status, made.text]).toEqual([resource, 200, expect.any(String)]);
      const id = JSON.parse(made.text).record as string;
      const at = `/api/r/${resource}/${encodeURIComponent(id)}`;
      return { id, values: JSON.parse((await editor(at)).text).values };
    };
    const account = await create("account", { name: "Kestrel", plan: "team", tags: ["new"] });
    expect(account.id).toMatch(/^c[0-9a-z]{24}$/);
    expect(account.values).toMatchObject({ plan: "team", tags: ["new"] });
    const moved = await change(p, "account", "edit", { name: "Harbour" });
    expect(moved.updatedAt).not.toBe(moved.createdAt);
    const ticket = await create("tickets", { subject: "Help", accountId: account.id });
    expect(ticket.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(ticket.values.created_at).toBe(ticket.values.updated_at);
    const seat = await create("seats", { account_id: account.id, ticket_id: ticket.id });
    expect(seat.id).toBe(`${account.id},${ticket.id}`);
    expect((await create("regions", { code: "N", name: "North" })).id).toBe("N");
    const file = await p.file("resources/tickets.ts");
    expect(file).toContain("import { now, resource, uuid } from");
    expect(file).toContain("defaults: { id: uuid, created_at: now }");
    expect(file).toContain("touch: { updated_at: now }");
    expect(file).toContain('price_cents: { format: { currency: "currency", cents: true } }');

    const view = await build("view", orm, ["--write", "--tables", "open_tickets"]);
    expect(names(view.me)).toEqual(["open_tickets"]);
    const code = await view.file("resources/open-tickets.ts");
    expect(code).toContain('primaryKey: "id"');
    expect(code).not.toMatch(/\b(create|edit|defaults|touch):/);
  });

  test("a SaaS with organisations, members and a second schema", async () => {
    const p = await build("saas", saas);
    expect(names(p.me)).toEqual(["membership", "organization", "subscriptions", "user"]);
    expect(p.made.out).toContain("2 schemas");
    expect(p.pages.membership).toContain("Harbor");
    expect(p.pages.subscriptions).toContain("Harbor");
    expect(p.pages.user).not.toContain("never-show-this");
  });

  test("a clinic, where staff can't see what is private", async () => {
    const p = await build("clinic", clinic);
    expect(names(p.me)).toEqual(["appointments", "patients", "practitioners", "rooms"]);
    const hidden = p.me.resources.find((r) => r.name === "patients")?.columns;
    expect(hidden?.flatMap((c) => (c.sensitive ? [c.name] : [])).sort()).toEqual([
      ...["allergies", "blood_type", "date_of_birth", "national_id"],
    ]);
    const list = await p.staff("/api/r/patients");
    const { id } = JSON.parse(list.text).rows[0];
    const record = await p.staff(`/api/r/patients/${id}`);
    expect(record.status).toBe(200);
    expect(list.text + record.text).not.toMatch(/never-show-this|1988/);
  });

  test("a messy legacy database", async () => {
    const p = await build("legacy", legacy, ["--write"]);
    expect(names(p.me)).toEqual([
      ...["class", "customer_master", "only_key", "order", "t_2023_imports", "table"],
    ]);
    expect(p.made.out).toContain("audit_trail: it has no primary key");
    expect(p.made.out).toContain("there is a dot in its name");
    expect(p.pages.customer_master).not.toContain("never-show-this");
    expect(p.pages.order).toContain("Kestrel");
  });
});

describe("a new project is safe from the start", () => {
  test("nobody can change anything unless asked, agents are off and the address stays in .env", async () => {
    const p = await generate("quiet", shop);
    const files = ["app.ts", "main.ts", "resources/customers.ts", "resources/orders.ts"];
    const code = (await Promise.all(files.map(p.file))).join("\n");
    expect(code).not.toMatch(/\b(create|edit|archive|export|agents|actions):/);
    const rest = await Promise.all(["README.md", ".env.example", "package.json"].map(p.file));
    expect(code + rest.join("\n") + p.made.out).not.toMatch(/secret-password|never-show-this/);
    expect(await p.file(".env")).toContain(p.db.url);
    expect((await stat(join(p.project, ".env"))).mode & 0o777).toBe(0o600);
    expect(await p.file(".gitignore")).toContain(".env\n");
    expect(await p.file(".env")).toMatch(/UNCHAINED_SECRET=[0-9a-f]{64}\n/);
  });

  test("brings its own copy of the framework, without its tests", async () => {
    const made = await command(["new", "moved", "--sample", "--no-install"], { cwd: folder });
    expect(made).toMatchObject({ code: 0 });
    const { dependencies } = await Bun.file(join(folder, "moved/package.json")).json();
    // Found from the project, so that it also works on another computer.
    expect(dependencies.unchained).toMatch(/^\.\/vendor\/unchained-[\d.]+\.tgz$/);
    const packed = join(folder, "moved", dependencies.unchained);
    const { out } = await exec(["tar", "-tzf", packed], { cwd: folder });
    const inside = new Set(
      out
        .trim()
        .split("\n")
        .map((f) => f.split("/").slice(0, 2).join("/")),
    );
    expect([...inside].sort()).toEqual(["package/LICENSE", "package/package.json", "package/src"]);
  });

  test("the sample works without a database", async () => {
    const made = await command(["new", "sample", "--sample", "--no-install"], { cwd: folder });
    expect(made).toMatchObject({ code: 0 });
    const project = join(folder, "sample");
    await linkPackages(project);
    const [types, app] = await Promise.all([typecheck(project), start(project)]);
    expect(types).toEqual({ code: 0, out: "" });
    const staff = await app.signIn("staff");
    expect((await staff("/api/r/bookings")).text).toContain("Maya Lindqvist");
    expect((await staff("/api/r/customers")).text).not.toMatch(/19[789]\d-/);
  });
});
