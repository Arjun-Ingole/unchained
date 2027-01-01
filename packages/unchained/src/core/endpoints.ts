import type { z } from "zod";
import { type Row, sqlTag } from "../db/types.ts";
import { auditActor } from "../store/audit.ts";
import type { Store } from "../store/index.ts";
import type { Access } from "./access.ts";
import { hasRole, human } from "./access.ts";
import { type App, checkCall } from "./compile.ts";
import type { Actor } from "./define.ts";
import { caller, ENDPOINT, type EndpointCall, type EndpointChanges } from "./endpoint-changes.ts";
import { checkOutput, forAgent } from "./endpoint-output.ts";
import { AppError, notFound } from "./errors.ts";
import type { AnyEndpoint, ChangeEndpoint, QueryEndpoint } from "./extend.ts";
import { parseInput, parseReason } from "./input.ts";
import { submitRequest } from "./requests.ts";
import type { Rows } from "./rows.ts";

export type CallResult =
  { status: "done"; result: unknown } | { status: "pending"; proposal: string };
/** Runs the server functions of custom pages, with the same checks as any other change. */
export class Endpoints {
  private defs: Map<string, AnyEndpoint>;

  constructor(
    private app: App,
    private access: Access,
    private rows: Rows,
    private changes: EndpointChanges,
    private store: Store,
  ) {
    this.defs = new Map(Object.entries(app.endpoints ?? {}));
    for (const [name, e] of this.defs) this.check(name, e);
  }

  private check(name: string, e: AnyEndpoint) {
    const fail = (message: string): never => {
      throw new Error(`Endpoint "${name}": ${message}`);
    };
    if (!/^[a-z][a-z0-9_]*$/.test(name)) fail("names must be lower_snake_case");
    if (!e.access.length) fail("has no roles in access");
    if (!e.uses.length) fail("list the resources it works with in uses");
    for (const r of e.uses) if (!this.app.resources.has(r)) fail(`unknown resource "${r}"`);
    if (!this.app.databases[e.db ?? "main"]) fail(`unknown database "${e.db}"`);
    for (const key of e.masked ?? []) {
      if (!(key in (e.input?.shape ?? {}))) fail(`masked field "${key}" isn't in input`);
    }
    if (!e.change) {
      if (e.agents !== "read") return;
      if (!e.output) return fail("agents can read it, so list what they get in output");
      try {
        checkOutput(
          e.output,
          e.uses.flatMap((r) => this.app.resources.get(r) ?? []),
        );
      } catch (problem) {
        fail((problem as Error).message);
      }
      return;
    }
    if (!e.run && !e.call) fail("has neither run nor call");
    if (e.call) checkCall(e.call, fail);
    if (e.change.approval && !e.change.approval.by.length) fail("has no approver roles");
    if ((e.change.approval || e.agents === "propose") && !e.change.basis) {
      fail("requests can wait for approval, so set change.basis to stop outdated ones");
    }
  }

  find(name: string): AnyEndpoint | undefined {
    return this.defs.get(name);
  }

  /** Whether the actor can read every resource this works with. */
  canReadAll(actor: Actor, e: AnyEndpoint): boolean {
    return e.uses.every((name) => {
      const r = this.app.resources.get(name);
      return r && this.access.canRead(actor, r);
    });
  }

  /** People run an endpoint or ask for approval. Agents read, or propose a change. */
  canCall(actor: Actor, e: AnyEndpoint): boolean {
    const allowed = hasRole(human(actor), e.access) && this.canReadAll(actor, e);
    if (!allowed || actor.kind === "human") return allowed;
    return e.change ? actor.canPropose && e.agents === "propose" : e.agents === "read";
  }

  callable(actor: Actor): [string, AnyEndpoint][] {
    return [...this.defs].filter(([, e]) => this.canCall(actor, e));
  }

  /** What a page needs to know to offer these to someone. */
  list(actor: Actor) {
    return this.callable(actor).map(([name, e]) => ({
      name,
      label: e.label,
      description: e.description,
      change: e.change
        ? {
            danger: !!e.change.danger,
            mfa: !!e.change.mfa,
            approval: e.change.approval
              ? e.change.approval.when
                ? ("sometimes" as const)
                : ("always" as const)
              : ("never" as const),
          }
        : null,
    }));
  }

  async call(
    actor: Actor,
    name: string,
    body: { input?: unknown; reason?: unknown },
  ): Promise<CallResult> {
    const e = this.defs.get(name);
    if (!e) throw notFound();
    const base = { actor: auditActor(actor), resource: ENDPOINT, record: name, action: "run" };
    if (!this.canCall(actor, e)) {
      await this.store.audit.write({ ...base, kind: "denied" });
      // Same answer as for one that doesn't exist, so names can't be probed.
      throw notFound();
    }
    if (actor.kind === "human") this.access.requireMfa(actor, { label: e.label, ...e.change });
    const input = parseInput(e, body.input);
    if (actor.kind === "agent" && e.masked?.some((key) => input[key] !== undefined)) {
      await this.store.audit.write({ ...base, kind: "denied", detail: "Sensitive field" });
      throw new AppError("forbidden", "Agents can't fill in sensitive fields.");
    }
    if (!e.change) {
      this.access.used(actor, e.access);
      return { status: "done", result: await this.query(actor, name, e, input) };
    }

    const reason = parseReason(body.reason);
    this.access.used(actor, e.access);
    const peer = this.needsPeer(e, input);
    if (actor.kind === "human" && !peer) {
      return { status: "done", result: await this.execute({ actor, name, input, reason }) };
    }
    return submitRequest(
      this.store,
      actor,
      {
        resource: ENDPOINT,
        record: name,
        // From the primary: a replica that lags behind would make the request look outdated.
        version: await this.rows.guard(() =>
          this.changes.database(e).primary.read((tx) => this.changes.basis(tx, e, input)),
        ),
        title: e.label,
        peer,
        action: "run",
        input,
        reason,
        requester: human(actor),
        agent: actor.kind === "agent" ? { id: actor.id, name: actor.name } : null,
      },
      { ...base, kind: "proposed", reason, input: this.mask(e, input) },
    );
  }

  needsPeer(e: AnyEndpoint, input: Row): boolean {
    const approval = e.change?.approval;
    return !!approval && (approval.when?.({ input }) ?? true);
  }

  mask = (e: AnyEndpoint, input: Row): Row => this.changes.mask(e, input);

  private async query(actor: Actor, name: string, e: AnyEndpoint, input: Row): Promise<unknown> {
    const run = e.run as (ctx: object) => Promise<unknown>;
    const result = await this.rows.guard(() =>
      this.changes
        .database(e)
        .replica.read((tx) => run({ input, ...caller(actor), sql: sqlTag(tx) })),
    );
    if (actor.kind === "agent") {
      await this.store.audit.write({
        kind: "read",
        actor: auditActor(actor),
        resource: ENDPOINT,
        record: name,
        input: this.mask(e, input),
      });
    }
    if (actor.kind === "human") return result ?? null;
    return forAgent(name, (e as QueryEndpoint).output as z.ZodType, result ?? null);
  }

  execute = (c: EndpointCall) => this.changes.execute(this.defs.get(c.name) as ChangeEndpoint, c);
}
