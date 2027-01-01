import { pglite } from "../../src/db/pglite.ts";
import { type AppDef, type Db, type Human, Kernel } from "../../src/index.ts";
import { emptyDatabase } from "../empty-database.ts";
import { SECRET } from "../setup.ts";
import { REASON, shopApp } from "./app.ts";
import type { Payments } from "./payments.ts";

/** The shop on a database, with its own records in an embedded one unless another is given. */
export async function shop(
  company: Db,
  payments: Payments,
  options: { system?: Db; change?: (def: AppDef) => AppDef } = {},
) {
  const { change = (d: AppDef) => d } = options;
  const system = options.system ?? pglite(await emptyDatabase());
  const kernel = await Kernel.create(change(shopApp(company, payments)), {
    ...{ system, secret: SECRET },
  });
  const as = async (role: string, email = `${role}@shop.test`) => {
    await kernel.store.people.upsert({ email, name: role, roles: [role] });
    return (await kernel.store.people.byEmail(email)) as Human;
  };
  const [sam, mia, aud] = [await as("support"), await as("manager"), await as("auditor")];
  const get = (id: number) => kernel.records.get(mia, "orders", String(id));
  const act = async (who: Parameters<Kernel["actions"]["run"]>[0], id: number, key = "refund") =>
    kernel.actions.run(who, "orders", String(id), key, {
      ...{ input: { note: "sorry", pin: "pin-1234" }, reason: REASON },
      version: (await get(id)).version,
    });
  /** What the audit log says about one order, oldest first, without who looked at it. */
  const story = async (id: number | string) =>
    (await kernel.store.audit.list({ record: String(id), limit: 1000 }))
      .filter((e) => e.kind !== "read")
      .toReversed();
  const kinds = async (id: number | string) => (await story(id)).map((e) => e.kind);
  const waiting = async (id: number | string, who = sam) =>
    (await kernel.unsettled.list(who)).find((c) => c.record === String(id));
  return { kernel, system, company, sam, mia, aud, as, get, act, story, kinds, waiting };
}
export type Shop = Awaited<ReturnType<typeof shop>>;
