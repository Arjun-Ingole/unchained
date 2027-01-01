import type { Kernel } from "unchained";
import { RULES, type Rule } from "./rules.ts";

const POSTS = 6;

/**
 * Stands in for an AI program, so that there is something to see before you connect one. It uses
 * the same way in, with the same limits: it reads reports and asks, and a person decides.
 */
export async function suggest(kernel: Kernel, owner: string): Promise<void> {
  const person = await kernel.store.people.byEmail(owner);
  if (!person || (await kernel.approvals.list(person)).length) return;
  if ((await kernel.approvals.decided(person)).rows.length) return;
  const { token } = await kernel.createAgent(person, {
    ...{ name: "Sample agent", resources: ["posts", "reports"], canPropose: true, days: 90 },
  });
  const agent = await kernel.store.agents.byToken(token);
  if (!agent) return;
  const { rows } = await kernel.records.list(agent, "posts", {
    ...{ filters: { open_reports_count: { gt: "0" } }, limit: POSTS },
    ...{ sort: "open_reports_count", dir: "desc" },
  });
  for (const { id, version } of rows) {
    const reports = await kernel.records.aggregate(agent, "reports", {
      ...{ measure: "count", groupBy: "reason", filters: { post_id: id, status: "open" } },
    });
    const [most] = reports.rows;
    const all = reports.rows.reduce((sum, row) => sum + Number(row.value), 0);
    const rule = most?.group as Rule;
    if (!Object.hasOwn(RULES, rule)) continue;
    await kernel.actions.run(agent, "posts", id, "remove", {
      ...{ version, input: { rule } },
      reason: `${most?.value} of ${all} reports say so: ${RULES[rule].toLowerCase()}`,
    });
  }
}
