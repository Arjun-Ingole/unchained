import { describe, expect, test } from "bun:test";
import { pglite } from "../../src/db/pglite.ts";
import type { Db } from "../../src/db/types.ts";
import { migrate } from "../../src/store/migrate.ts";
import { stepAt, totpCode } from "../../src/store/totp.ts";
import { emptyDatabase } from "../empty-database.ts";
import { bank, REASON } from "./app.ts";
import { older, SNAPSHOTS, upgraded } from "./load.ts";

/** Everything that makes two stores behave the same, whatever order it was made in. */
const shapeOf = (db: Db) =>
  db.read(async (tx) => {
    const columns = await tx.query(
      `SELECT table_name, column_name, data_type, collation_name, is_nullable, column_default,
         is_identity, generation_expression FROM information_schema.columns
       WHERE table_schema = 'unchained' ORDER BY table_name, column_name`,
    );
    const indexes = await tx.query(
      "SELECT indexdef FROM pg_indexes WHERE schemaname = 'unchained' ORDER BY indexdef",
    );
    const constraints = await tx.query(
      `SELECT conrelid::regclass::text AS of, pg_get_constraintdef(oid) AS rule FROM pg_constraint
       WHERE connamespace = 'unchained'::regnamespace ORDER BY 1, 2`,
    );
    const triggers = await tx.query(
      `SELECT pg_get_triggerdef(t.oid) AS rule FROM pg_trigger t JOIN pg_class c ON c.oid = tgrelid
       WHERE NOT tgisinternal AND c.relnamespace = 'unchained'::regnamespace ORDER BY 1`,
    );
    return { columns, indexes, constraints, triggers };
  });

describe.each([...SNAPSHOTS])("a store from %s", (name) => {
  test("ends up with the same tables as a new one", async () => {
    const [{ db }, fresh] = [await older(name), pglite(await emptyDatabase())];
    await migrate(db);
    await migrate(fresh);
    expect(await shapeOf(db)).toEqual(await shapeOf(fresh));
    expect(await migrate(db)).toEqual([]);
  });

  test("keeps people, sessions, two-factor, agents and what was asked for", async () => {
    const t = await upgraded(name);
    expect([t.cleo, t.liv, t.ada].map((h) => [h.name, h.roles])).toEqual([
      ...[["Cleo", ["clerk"]] as const, ["Liv", ["lead"]] as const, ["Ada", ["admin"]] as const],
    ] as never);
    const { requests } = await t.kernel.roleRequests.list(t.ada);
    expect(requests).toMatchObject([{ role: "lead", person: { name: "Cleo" } }]);

    const session = await t.kernel.store.sessions.get(t.facts.session, 60);
    expect(session).toMatchObject({ user: { id: t.cleo.id }, mfaEnabled: true });
    const code = totpCode(t.facts.totp, stepAt(Date.now()));
    expect(await t.kernel.store.mfa.check(t.cleo, code)).toBe("ok");
    expect(await t.kernel.store.mfa.check(t.cleo, t.facts.recovery)).toBe("ok");
    expect(await t.kernel.store.mfa.check(t.cleo, t.facts.recovery)).toBe("wrong");

    const agent = await t.kernel.store.agents.byToken(t.facts.agent);
    expect(agent).toMatchObject({ name: "Helper", owner: { id: t.cleo.id }, canPropose: true });
  });

  test("keeps the audit log whole, also when it grows", async () => {
    const t = await upgraded(name);
    const { entries, checkpoint } = t.facts;
    expect(await t.kernel.verifyAudit(t.liv, checkpoint)).toMatchObject({
      ...{ ok: true, anchor: "checked", entries },
    });
    await t.vendor("1");
    expect(await t.kernel.verifyAudit(t.liv, checkpoint)).toMatchObject({
      ...{ ok: true, entries: entries + 1 },
    });
    const history = await t.kernel.store.audit.list({ record: "1", limit: 10 });
    expect(history.map((e) => e.kind)).toEqual(["read", "succeeded", "started", "read"]);
  });

  test("can still decide the requests that waited", async () => {
    const t = await upgraded(name);
    const { edit, create, rejected } = t.facts.requests;
    await t.kernel.approvals.decide(t.liv, edit, true);
    await t.kernel.approvals.decide(t.liv, create, true);
    expect(await t.vendor("2")).toMatchObject({ name: "Birch", city: "Milan" });
    expect(await t.vendor("5")).toMatchObject({ name: "Fir", city: "Lund" });
    const [old] = await t.kernel.store.proposals.list({ id: rejected });
    expect(old).toMatchObject({ status: "rejected", input: { name: "Elm", city: "Gent" } });
  });

  if (name === "first-commit") return;

  test("keeps views, files that wait and calls without an outcome", async () => {
    const t = await upgraded(name);
    expect(await t.kernel.views.list(t.liv)).toMatchObject([{ name: "In Porto" }]);
    await t.kernel.approvals.decide(t.liv, t.facts.requests.file ?? "", true);
    expect(await t.vendor("5")).toMatchObject({ name: "Gum", city: "Nice" });
    const [call] = await t.kernel.unsettled.list(t.cleo);
    expect(call).toMatchObject({ record: "3", status: "unknown", reason: REASON });
    bank.answer = { id: "pay-1" };
    await t.kernel.unsettled.retry(t.cleo, call?.id ?? "");
    bank.answer = null;
    expect(await t.vendor("3")).toMatchObject({ payment: "pay-1" });
    expect((await t.kernel.verifyAudit(t.liv)).ok).toBe(true);
  });
});
