/* A server of its own that refunds one order. two-servers.test.ts kills it halfway. */
import { database, Kernel } from "../../src/index.ts";
import { REASON, shopApp } from "./app.ts";

const [company = "", system = "", payments = "", secret = "", id = ""] = process.argv.slice(2);
const app = shopApp(database(company, { max: 2 }), { url: payments });
const kernel = await Kernel.create(app, { system: database(system, { max: 2 }), secret });
const sam = await kernel.store.people.byEmail("support@shop.test");
if (!sam) throw new Error("nobody to refund it");
const { version } = await kernel.records.get(sam, "orders", id);
const body = { input: { note: "" }, reason: REASON, version };
await kernel.actions.run(sam, "orders", id, "refund", body);
