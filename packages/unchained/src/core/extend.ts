import type { z } from "zod";
import type { Row, Sql } from "../db/types.ts";
import type { AggregateQuery } from "./aggregate.ts";
import type { CallOptions, Human, Role } from "./define.ts";
import type { Filters } from "./filters.ts";

/*
 * What you can add to an app besides resources: dashboards, pages of your own, and the server
 * functions those pages call.
 */

interface WidgetBase {
  label: string;
  /** The resource it reads. People who can't read that resource don't get the widget. */
  resource: string;
  /** Dates can move with the calendar: { ends_on: { gte: "today", lt: "today+7d" } }. */
  filters?: Filters;
}
type Measured = WidgetBase & Pick<AggregateQuery, "measure" | "column">;

export type Widget =
  | (Measured & { kind: "number" })
  | (Measured & { kind: "bar"; groupBy: string })
  | (Measured & { kind: "line"; groupBy: string; interval: "day" | "week" | "month" })
  | (WidgetBase & {
      kind: "table";
      /** Defaults to every column that isn't sensitive. */
      columns?: string[];
      sort?: string;
      dir?: "asc" | "desc";
      /** Up to 50 rows. Defaults to 10. */
      limit?: number;
    });

export interface DashboardDef {
  label: string;
  description?: string;
  /** Roles that may open it. Each widget also obeys the viewer's own access and row scope. */
  read: Role[];
  widgets: Widget[];
}

export interface PageDef {
  label: string;
  description?: string;
  /**
   * Roles that get this page. Its code is sent to every browser like the rest of the interface,
   * so keep secrets out of it: what protects data is the API it calls.
   */
  read: Role[];
  /** The file whose default export is the page: `import.meta.resolve("./pages/reconcile.tsx")`. */
  component: string;
}

interface EndpointBase<S extends z.ZodObject> {
  label: string;
  description: string;
  /** Roles that may call this. */
  access: Role[];
  /** Resources this reads or changes. Callers must be able to read all of them. */
  uses: string[];
  /** Which database `sql` talks to. Defaults to "main". */
  db?: string;
  input?: S;
  /** Input fields that are masked in the audit log and in requests. Agents can't fill them in. */
  masked?: string[];
}
interface QueryContext<I> {
  input: I;
  /** Who called it, or the owner of the agent that did. */
  user: Human;
  /** The agent that called it, or asked for this change. Null when a person did it themselves. */
  agent: { id: string; name: string } | null;
  /**
   * Parameterised SQL. It sees every row and column its database user can, so return only what
   * everyone in `access` may see. Agents only get what `output` lists.
   */
  sql: Sql;
}
export interface ChangeContext<I, R = unknown> extends QueryContext<I> {
  reason: string;
  /** What `call.send` returned. */
  result: R;
  /** Names this one change. Saving the result of a call can happen again with the same key. */
  key: string;
  /** Updates one record of a resource in `uses`. The record's own history shows the change. */
  update(resource: string, id: string, values: Row): Promise<void>;
}

/** The same as an action's `call`, without a record. */
export interface EndpointCallDef<I, C, R> extends CallOptions {
  check?: (ctx: QueryContext<I> & { reason: string }) => Promise<C>;
  send: (
    ctx: Omit<QueryContext<I>, "sql"> & {
      reason: string;
      checked: C;
      key: string;
      signal: AbortSignal;
    },
  ) => Promise<R>;
}

/** Reads something. Runs in a read-only transaction, so it can't change anything by accident. */
export interface QueryEndpoint<S extends z.ZodObject = z.ZodObject> extends EndpointBase<S> {
  change?: undefined;
  /**
   * "read" lets agents that have every resource in `uses` call this, and needs `output`. The
   * default is "never".
   */
  agents?: "never" | "read";
  /**
   * What agents get. Fields it doesn't list are left out, so a column you select later stays
   * hidden until you add it here. It can't name a sensitive column of a resource in `uses`, but
   * it can't recognise one that your SQL renames: `bank_account AS iban` is up to you.
   */
  output?: z.ZodType;
  run: (ctx: QueryContext<z.infer<S>>) => Promise<unknown>;
}
/** Changes something. Needs a reason and is logged before and after, like any action. */
export interface ChangeEndpoint<S extends z.ZodObject = z.ZodObject, C = unknown, R = unknown>
  extends EndpointBase<S> {
  change: {
    danger?: boolean;
    /** Requires two-factor sign-in from whoever runs or approves this. */
    mfa?: boolean;
    approval?: {
      /** Roles that may approve. The requester can never approve their own request. */
      by: Role[];
      /** Only require approval when this returns true. Omit to always require it. */
      when?: (ctx: { input: z.infer<S> }) => boolean;
    };
    /**
     * Returns the data this change is based on. It is read when a request is made and again when
     * it is approved, and the change stops if it differs. Needed wherever a request can wait.
     */
    basis?: (ctx: { input: z.infer<S>; sql: Sql }) => Promise<unknown>;
  };
  /** "propose" lets agents ask for this. The default is "never". */
  agents?: "never" | "propose";
  /**
   * Does the work in another service, before `run`. The same input can't be sent again while an
   * earlier call with it is running or has an unknown outcome.
   */
  call?: EndpointCallDef<z.infer<S>, C, R>;
  /** Changes your database. What it returns goes to the page. Optional if there is a `call`. */
  run?: (ctx: ChangeContext<z.infer<S>, R>) => Promise<unknown>;
}
export type EndpointDef<S extends z.ZodObject = z.ZodObject, C = unknown, R = unknown> =
  QueryEndpoint<S> | ChangeEndpoint<S, C, R>;
// biome-ignore lint/suspicious/noExplicitAny: endpoints with different inputs share one collection
export type AnyEndpoint = EndpointDef<any, any, any>;

/** A server function for your own pages. Without `change` it can only read. */
export function endpoint<S extends z.ZodObject>(def: QueryEndpoint<S>): AnyEndpoint;
export function endpoint<S extends z.ZodObject, C, R>(def: ChangeEndpoint<S, C, R>): AnyEndpoint;
export function endpoint(def: AnyEndpoint): AnyEndpoint {
  return def;
}

export interface WebhookDef {
  url: string;
  /** "json" sends a signed message. "slack" suits a Slack incoming webhook, which has no signing. */
  format?: "json" | "slack";
  /** Signs JSON messages as described at standardwebhooks.com. At least 32 characters. */
  secret?: string;
}

/** The parts of an app's definition that this file describes. */
export interface Extensions {
  dashboards?: Record<string, DashboardDef>;
  pages?: Record<string, PageDef>;
  endpoints?: Record<string, AnyEndpoint>;
  /** Tells another system that something happened. Never includes values or record titles. */
  notify?: { webhooks: WebhookDef[] };
}
