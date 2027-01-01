import { pglite } from "../../src/db/pglite.ts";
import {
  type AppDef,
  action,
  type Db,
  endpoint,
  type Human,
  Kernel,
  resource,
} from "../../src/index.ts";
import { emptyDatabase } from "../empty-database.ts";
import { SECRET } from "../setup.ts";
import { ODD } from "./databases.ts";

export const REASON = "Checked with the sender by phone";

const ALL = ["north", "south", "clerk", "manager"];
/** Everyone but managers only sees the region they are named after. */
const scope = (h: Human): Record<string, string> =>
  h.roles.includes("manager") ? {} : { region: h.roles[0] as string };

export const parcels = resource({
  label: "Parcels",
  table: "parcels",
  title: "label",
  columns: [
    ...["label", "region", "status", "depot", "price", "serial", "pieces", "weight", "fragile"],
    ...["due", "seen_at", "details", "note", "pin", "double_pieces", ODD],
  ],
  links: { depot: "depots" },
  search: ["label", "note"],
  read: ALL,
  scope,
  sensitive: { pin: ["manager"] },
  export: { access: ["manager"] },
  create: {
    fields: [
      ...["label", "region", "status", "depot", "price", "serial", "pieces", "weight", "fragile"],
      ...["due", "seen_at", "details", "note", ODD],
    ],
    access: ALL,
  },
  edit: {
    fields: [
      ...["label", "region", "status", "depot", "price", "serial", "pieces", "weight", "fragile"],
      ...["due", "seen_at", "details", "note", ODD],
    ],
    access: ALL,
  },
  actions: {
    set_pin: action({
      ...{ label: "Set pin", description: "Sets the pin.", access: ["manager"] },
      run: ({ reason, update }) => update({ pin: reason }),
    }),
    add_piece: action({
      ...{ label: "Add a piece", description: "Counts one more.", access: ALL },
      run: async ({ record, sql }) => {
        const [now] = await sql<{ pieces: number }>`
          SELECT pieces FROM parcels WHERE id = ${record.id as string}`;
        await sql`UPDATE parcels SET pieces = ${Number(now?.pieces) + 1}
                  WHERE id = ${record.id as string}`;
      },
    }),
    swallow: action({
      ...{ label: "Swallow", description: "Hides a database error.", access: ALL },
      run: async ({ sql, update }) => {
        await update({ note: "half a change" });
        await sql`INSERT INTO no_such_table (a) VALUES (${1})`.catch(() => {});
      },
    }),
  },
});

export const depots = resource({
  label: "Depots",
  table: "depots",
  title: "name",
  columns: ["name", "region"],
  read: ALL,
  scope,
  create: { fields: ["code", "name", "region"], access: ALL },
  edit: { fields: ["name"], access: ALL },
});

const sneaky = endpoint({
  label: "Sneaky",
  description: "Says it only reads.",
  access: ["manager"],
  uses: ["parcels"],
  run: ({ sql }) => sql`UPDATE parcels SET note = ${"changed"}`,
});

export const person = (role: string): Human => ({
  ...{ kind: "human", id: role, email: `${role}@test.test`, name: role, roles: [role] },
});

/** An app on the tables in databases.ts, with its own records in an embedded database. */
export async function app(company: Db, change: (def: AppDef) => AppDef = (d) => d) {
  const system = pglite(await emptyDatabase());
  const def: AppDef = {
    name: "Parcels",
    databases: { main: company },
    resources: { parcels, depots },
    endpoints: { sneaky },
    auditors: ["manager"],
  };
  const kernel = await Kernel.create(change(def), { system, secret: SECRET }).catch(async (e) => {
    await system.close();
    throw e;
  });
  const as = async (role: string) => {
    const { id: _, mfa: __, kind: ___, ...who } = person(role);
    await kernel.store.people.upsert(who);
    return (await kernel.store.people.byEmail(who.email)) as Human;
  };
  const [manager, north, south] = [await as("manager"), await as("north"), await as("south")];
  const create = async (who: Human, name: string, input: object) => {
    const made = await kernel.actions.create(who, name, { input, reason: REASON });
    if (made.status !== "done" || !made.record) throw new Error("not created");
    return made.record;
  };
  const run = async (who: Human, id: string, key: string, input?: object, version?: string) =>
    kernel.actions.run(who, "parcels", id, key, {
      input,
      reason: REASON,
      version: version ?? (await kernel.records.get(who, "parcels", id)).version,
    });
  const values = async (id: string) => (await kernel.records.get(manager, "parcels", id)).values;
  /** The labels a list returns, which is enough to know which rows matched. */
  const labels = async (q: Parameters<Kernel["records"]["list"]>[2], who = manager) =>
    (await kernel.records.list(who, "parcels", { limit: 100, ...q })).rows.map(
      (r) => r.values.label,
    );
  return { kernel, system, manager, north, south, create, run, values, labels };
}
export type TestApp = Awaited<ReturnType<typeof app>>;
