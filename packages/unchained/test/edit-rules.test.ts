import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { ImportFile } from "../src/core/import-file.ts";
import { manifest } from "../src/core/manifest.ts";
import { knownRoles } from "../src/core/roles.ts";
import type { Actor, AppDef, Human, ResourceDef } from "../src/index.ts";
import { setup } from "./setup.ts";

setDefaultTimeout(30_000);
const reason = "Corrected after a phone call";
const withVendors =
  (change: Partial<ResourceDef>) =>
  (def: AppDef): AppDef => ({
    ...def,
    resources: {
      ...def.resources,
      vendors: { ...def.resources.vendors, ...change } as ResourceDef,
    },
  });

const change = withVendors({
  edit: {
    fields: ["name", "country", "category"],
    access: ["support", "finance", "finance_lead"],
    only: { country: ["finance_lead"], category: ["finance"] },
    available: (vendor) => vendor.status === "active",
    agents: "propose",
    bulk: true,
  },
  import: { access: ["support", "finance", "finance_lead"] },
});

let t: Awaited<ReturnType<typeof setup>>;
let lena: Human;
beforeAll(async () => {
  t = await setup(change);
  lena = t.lena;
});
const edit = async (who: Actor, input: object, id = "1") => {
  const { version } = await t.kernel.records.get(t.lena, "vendors", id);
  const given = who.kind === "agent" ? await t.kernel.records.get(who, "vendors", id) : { version };
  return t.kernel.actions.run(who, "vendors", id, "edit", { input, reason, ...given });
};
const vendors = (who: Human) => manifest(t.kernel, who).find((r) => r.name === "vendors");
const file = (columns: string[], values: string[]): ImportFile => ({
  ...{ mode: "update", key: "id", columns: ["id", ...columns] },
  rows: [{ row: 2, values }],
});

describe("a field that only some roles may change", () => {
  test("is in their form, and in nobody else's", () => {
    const fields = (who: Human) =>
      vendors(who)
        ?.actions.find((a) => a.key === "edit")
        ?.fields.map((f) => f.name);
    expect(fields(t.sam)).toEqual(["name"]);
    expect(fields(t.priya)).toEqual(["name", "category"]);
    expect(fields(t.lena)).toEqual(["name", "country", "category"]);
  });

  test("is refused from others, also together with fields they may change", async () => {
    await expect(edit(t.sam, { name: "New name", country: "FR" })).rejects.toThrow(
      `change "Country"`,
    );
    const [entry] = await t.audit();
    expect(entry).toMatchObject({ kind: "denied", detail: "Tried to set Country" });
    await edit(lena, { country: "FR" });
    expect((await t.kernel.records.get(t.sam, "vendors", "1")).values).toMatchObject({
      country: "FR",
    });
    expect((await t.kernel.records.get(t.sam, "vendors", "1")).values.name).not.toBe("New name");
  });

  test("is refused when many are changed at once", async () => {
    const { version } = await t.kernel.records.get(t.sam, "vendors", "2");
    const body = { records: [{ id: "2", version }], input: { country: "FR" }, reason };
    await expect(t.kernel.actions.bulk(t.sam, "vendors", "edit", body)).rejects.toThrow("Country");
  });

  test("can't be changed with a file either", async () => {
    const f = file(["country"], ["3", "FR"]);
    await expect(t.kernel.imports.check(t.sam, "vendors", f)).rejects.toMatchObject({
      code: "not_found",
    });
    expect((await t.kernel.imports.check(lena, "vendors", f)).rows[0]?.kind).toBe("update");
    const form = vendors(t.sam)?.import?.fields.map((x) => x.name);
    expect(form).toEqual(["name"]);
  });

  test("can't be changed through an agent, or by agreeing to what one asks", async () => {
    const { actor } = await t.agent(t.sam, ["vendors"]);
    await expect(edit(actor, { country: "FR" }, "4")).rejects.toThrow("Country");
    const { actor: hers } = await t.agent(lena, ["vendors"]);
    const asked = await edit(hers, { country: "FR" }, "4");
    if (asked.status !== "pending") throw new Error("It should wait");
    await expect(t.kernel.approvals.decide(t.sam, asked.proposal, true)).rejects.toThrow();
    await t.kernel.approvals.decide(lena, asked.proposal, true);
    expect((await t.kernel.records.get(lena, "vendors", "4")).values.country).toBe("FR");
  });

  test("isn't changed if the requester lost that role in the meantime", async () => {
    const { actor } = await t.agent(lena, ["vendors"]);
    const asked = await edit(actor, { country: "ES" }, "5");
    if (asked.status !== "pending") throw new Error("It should wait");
    const roles = lena.roles;
    const deputy = { email: "deputy@acme.test", name: "Deputy", roles };
    await t.kernel.store.people.upsert(deputy);
    const boss = (await t.kernel.store.people.byEmail(deputy.email)) as Human;
    const lower = { email: lena.email, name: lena.name, roles: ["finance"] };
    await t.kernel.store.people.upsert(lower);
    await expect(t.kernel.approvals.decide(boss, asked.proposal, true)).rejects.toThrow(
      "no longer",
    );
    await t.kernel.store.people.upsert({ ...lower, roles });
  });
});

test("a record can only be edited while it is available", async () => {
  const { version } = await t.kernel.records.get(lena, "vendors", "6");
  await t.kernel.actions.run(lena, "vendors", "6", "archive", { version, reason });
  const now = await t.kernel.records.get(lena, "vendors", "6");
  expect(now.actions.map((a) => a.key)).not.toContain("edit");
  await expect(edit(lena, { name: "Too late" }, "6")).rejects.toThrow("isn't available");
  const { rows } = await t.kernel.imports.check(lena, "vendors", file(["name"], ["6", "Late"]));
  expect(rows[0]?.problems[0]?.message).toContain("can't be edited right now");
});

test("the app doesn't start with limits that make no sense", async () => {
  const fields = ["name", "bank_account"];
  const access = ["support", "finance"];
  const start = (only: Record<string, string[]>) =>
    expect(setup(withVendors({ edit: { fields, access, only } }))).rejects;
  await start({ country: ["finance"] }).toThrow("isn't in its fields");
  await start({ name: [] }).toThrow("has no roles");
  // Support may not see bank accounts, so it may not change them either.
  await start({}).toThrow("without being allowed to see it");
  await setup(withVendors({ edit: { fields, access, only: { bank_account: ["finance"] } } }));
});

test("a role that is only named for a field can be given to people", () => {
  const def = { auditors: [], databases: {}, resources: {}, name: "x" } as AppDef;
  const edit = { fields: ["a"], access: ["b"], only: { a: ["pricing"] } };
  const made = { ...def, resources: { only: { edit } as unknown as ResourceDef } };
  expect([...knownRoles(made)]).toEqual(["b", "pricing"]);
});

test("a file that waits is refused if its author lost a field, and deleted once it is decided", async () => {
  const s = await setup((def) =>
    change({
      ...def,
      resources: {
        ...def.resources,
        vendors: { ...(def.resources.vendors as ResourceDef), create: undefined } as never,
      },
    }),
  );
  const approval = { by: ["finance_lead"] };
  const vendors = s.kernel.app.resources.get("vendors") as ResourceDef;
  vendors.import = { access: ["finance"], approval };
  const files = async () =>
    (await s.systemPg.query<{ n: number }>("SELECT count(*)::int AS n FROM unchained.imports"))
      .rows[0]?.n;
  const send = async () => {
    const f = file(["category"], ["2", "Travel"]);
    const [row] = (await s.kernel.imports.check(s.priya, "vendors", f)).rows;
    const rows = f.rows.map((x) => ({ ...x, version: row?.version ?? null }));
    const sent = await s.kernel.imports.run(s.priya, "vendors", { file: { ...f, rows }, reason });
    if (sent.status !== "pending") throw new Error("It should wait");
    return sent.proposal;
  };
  const id = await send();
  const edit = vendors.edit as NonNullable<ResourceDef["edit"]>;
  edit.only = { ...edit.only, category: ["finance_lead"] };
  await expect(s.kernel.approvals.decide(s.lena, id, true)).rejects.toThrow("no longer");
  const values = async () => (await s.kernel.records.get(s.lena, "vendors", "2")).values;
  expect((await values()).category).not.toBe("Travel");
  // It can still be turned down, and only then is the file gone.
  expect(await files()).toBe(1);
  await s.kernel.approvals.decide(s.lena, id, false, "Ask someone who may change this");
  expect(await files()).toBe(0);

  edit.only = { ...edit.only, category: ["finance"] };
  await s.kernel.approvals.decide(s.lena, await send(), true);
  expect((await values()).category).toBe("Travel");
  expect(await files()).toBe(0);
});
