import type { Store } from "../store/index.ts";
import { hasRole } from "./access.ts";
import type { Human } from "./define.ts";
import type { Kernel } from "./kernel.ts";

/**
 * Which parts of the app this person has a use for. The menu leaves out the others, so a small app
 * looks small. This protects nothing: every page checks for itself what it may show.
 */
export async function usesOf(kernel: Kernel, h: Human) {
  const { access, app } = kernel;
  const readable = access.readable(h);
  const auditor = access.isAuditor(h);
  const rules = readable.flatMap((r) => [
    ...Object.values(r.allActions),
    ...[r.creation, r.import].filter((x) => !!x),
  ]);
  const calls = Object.values(app.endpoints ?? {}).filter((e) =>
    e.uses.every((name) => readable.some((r) => r.name === name)),
  );
  const asks = [...rules, ...calls.map((e) => ({ access: e.access, approval: e.change?.approval }))]
    // Whoever decides needs the page as much as whoever asks.
    .some((a) => a.approval && (auditor || hasRole(h, a.access) || hasRole(h, a.approval.by)));
  const proposes = rules.some((a) => "agents" in a && a.agents === "propose");
  const used = await usedBy(kernel.store, h);
  const nothing = !readable.length && !kernel.pages.list(h).length;
  return {
    requests: used.requests || asks,
    agents: used.agents || proposes || calls.some((e) => e.agents && e.agents !== "never"),
    // Until they have something to look at, asking for a role is the only thing to do.
    access: !!app.admins?.length && (used.access || nothing),
  };
}

const usedBy = async (store: Store, h: Human) => {
  const [requests, agents, access] = await Promise.all([
    store.proposals.anyOf(h.id),
    store.agents.anyOf(h.id),
    store.accessRequests.list(h.id),
  ]);
  return { requests, agents, access: access.length > 0 };
};
