import type { z } from "zod";
import type { Db, Row, Sql } from "../db/types.ts";
import type { Computed } from "./computed.ts";
import type { Choices, Display } from "./display.ts";
import type { Extensions } from "./extend.ts";
import type { Filling } from "./fill.ts";
import type { RelatedDef } from "./related.ts";
import type { Scope } from "./scope.ts";
import type { TitleDef } from "./titles.ts";

export type Role = string;

export interface Human {
  kind: "human";
  id: string;
  email: string;
  name: string;
  roles: Role[];
  /** True when this sign-in passed two-factor authentication. Set by the session, never stored. */
  mfa?: boolean;
}
/** An agent always acts for a human and can never do more than that human can. */
export interface Agent {
  kind: "agent";
  id: string;
  name: string;
  owner: Human;
  resources: string[];
  canPropose: boolean;
}
export type Actor = Human | Agent;

export interface ActionContext<I = Record<string, unknown>, R = unknown> {
  /** The record as it is now. */
  record: Row;
  input: I;
  reason: string;
  /** The human responsible: the requester, or the owner of the agent that proposed this. */
  requester: Human;
  /** Parameterised SQL inside the action's transaction. */
  sql: Sql;
  /** Updates the current record. Column names are checked against the table. */
  update(values: Row): Promise<void>;
  /**
   * Adds a record to a resource in the same database and returns its key. Unlike a row added with
   * `sql`, it is in the history of both records, and gets the `defaults` of its resource.
   */
  insert(resource: string, values: Row): Promise<string>;
  /** What `call.send` returned. */
  result: R;
  /**
   * Names this one change. If the server stops while the result of a call is being saved, `run`
   * can happen again with the same key.
   */
  key: string;
}

/** Shown as a link after an action. An address inside the app starts with "/". */
export interface Link {
  label: string;
  url: string;
}
/**
 * What to tell the person after an action. It is also kept in the audit log and with the request,
 * for everyone who may see those, so never put a secret in it.
 */
export interface Reply {
  message?: string;
  link?: Link;
}

interface CheckContext<I> {
  record: Row;
  input: I;
  reason: string;
  requester: Human;
}
/** What to send to another service. All of it stays the same when it is sent again. */
export interface SendContext<I = Record<string, unknown>, C = unknown> extends CheckContext<I> {
  /** What `check` returned. */
  checked: C;
  /** Send this as the idempotency key. It never changes for this one change. */
  key: string;
  /** Aborts when the time is up. Pass it to fetch(), or to the service's own client. */
  signal: AbortSignal;
}

/** When and how an action or endpoint calls another service. See docs/service-calls.md. */
export interface CallOptions {
  /** How long to wait for `send`. 20 by default, 60 at most. */
  seconds?: number;
  /**
   * How many hours the service remembers `key` and answers the same again, instead of doing it
   * twice. Within that time, people can try again when the outcome is unknown. Leave it out if the
   * service ignores the key.
   */
  retryHours?: number;
}
export interface ServiceCall<I, C, R> extends CallOptions {
  /**
   * Runs just before the call, in a short transaction that can only read. Throw an AppError to
   * stop. What it returns is passed on as `checked`, stored as JSON.
   */
  check?: (ctx: CheckContext<I> & { sql: Sql }) => Promise<C>;
  /**
   * Changes one thing in the other service. Runs outside any transaction, so it holds no locks.
   * Throw an AppError only if it was certainly not done. Any other error, and no answer in time,
   * count as unknown. What it returns is kept encrypted until `run` has saved it, and never logged.
   */
  send: (ctx: SendContext<I, C>) => Promise<R>;
}

export interface Approval {
  /** Roles that may approve. The requester can never approve their own request. */
  by: Role[];
  /**
   * Only require approval when this returns true. Omit to always require it.
   * When creating, `record` holds the values of the new record.
   */
  when?: (ctx: { record: Row; input: Record<string, unknown> }) => boolean;
}

export interface ActionDef<S extends z.ZodObject = z.ZodObject, C = unknown, R = unknown> {
  label: string;
  description: string;
  /** Roles that may run this. */
  access: Role[];
  input?: S;
  /**
   * What the form starts with, made from the record, e.g. (r) => ({ plan: r.plan }). It gets what
   * everyone may see of the record: no sensitive columns.
   */
  start?: (record: Row) => Partial<Record<keyof z.infer<S>, unknown>>;
  /**
   * Input fields that hold another resource's key, e.g. { plan_id: "plans" }. People pick a record
   * they may see, and nothing else is accepted. The resource's own `links` always count.
   */
  links?: Record<string, string>;
  approval?: Approval;
  /** "never" (the default) hides the action from agents. Agents can only ever propose. */
  agents?: "never" | "propose";
  danger?: boolean;
  /** Requires two-factor sign-in from whoever runs or approves this. */
  mfa?: boolean;
  /** Offer this for many selected records at once, each checked and logged on its own. */
  bulk?: boolean;
  /**
   * Input fields that are masked in the audit log and in requests, and refused from agents. Fields
   * named after a sensitive column already are. Only who may approve a request can reveal these.
   * Don't write them to a column that isn't sensitive: everyone who sees the record would see it.
   */
  masked?: string[];
  available?: (record: Row) => boolean;
  /** Does the work in another service, before `run`. */
  call?: ServiceCall<z.infer<S>, C, R>;
  /** Changes your database, in one transaction. Can be left out if there is a `call`. */
  // biome-ignore lint/suspicious/noConfusingVoidType: most actions return nothing at all
  run?: (ctx: ActionContext<z.infer<S>, R>) => Promise<void | Reply>;
}
// biome-ignore lint/suspicious/noExplicitAny: actions with different inputs share one collection
export type AnyAction = ActionDef<any, any, any>;
export const action = <S extends z.ZodObject, C, R>(def: ActionDef<S, C, R>): AnyAction => def;

type BuiltIn = Pick<ActionDef, "access" | "approval" | "agents" | "mfa" | "bulk">;

export interface ResourceDef {
  label: string;
  /** What one record is called, e.g. "person". The default is made from an English plural. */
  singular?: string;
  description?: string;
  /** A heading in the menu that it shares with others, e.g. "Customers". */
  group?: string;
  db?: string;
  /** A table or view, optionally with its schema in front. Views can only be read. */
  table: string;
  /**
   * What tells records apart, in one or more columns. Only needed for a view, or a table without a
   * primary key. It isn't checked: records that share a key can't be told apart.
   */
  primaryKey?: string | string[];
  /** Columns to expose. Anything not listed is never read into the app. */
  columns: string[];
  /** Names, help and formats by column, where the ones made from the database won't do. */
  display?: Record<string, Display>;
  /** What can be chosen in a column, if the database doesn't say. */
  choices?: Record<string, Choices>;
  /** Read-only columns that aren't in the table. List them in `columns` too. */
  computed?: Record<string, Computed>;
  /**
   * What a record is called: a column, several such as ["user_id", "team_id"], or a function:
   * (refund, links) => `${refund.amount} for ${links.order_id}`. A link stands for the title of the
   * record it points to.
   */
  title: TitleDef;
  search?: string[];
  sort?: { column: string; direction: "asc" | "desc" };
  /** Roles that may read this resource. */
  read: Role[];
  /** Columns masked for everyone except these roles. Always masked in lists, audit and agents. */
  sensitive?: Record<string, Role[]>;
  /**
   * Which records this person may see: what their columns must hold, such as { region: "north" } or
   * { total: { lt: 1000 } }. Return a list if any of several is enough, and null for no records.
   * For a scope that moves with time use `now`, so that two people are compared at one moment.
   */
  scope?: (human: Human, now: Date) => Scope;
  /** Columns that hold another resource's key, e.g. { vendor_id: "vendors" }. */
  links?: Record<string, string>;
  /**
   * Lists on a record's page with records further away, such as the invoices of a customer's
   * workspace. What links to the record directly is shown anyway.
   */
  related?: RelatedDef[];
  /**
   * What new records get in columns that nobody typed in, when your app fills them and not the
   * database, e.g. { id: cuid, created_at: now, status: "draft" }.
   */
  defaults?: Record<string, Filling>;
  /** Set on every change and on new records, e.g. { updated_at: now }. */
  touch?: Record<string, Filling>;
  /** Adding records. New records must be inside the person's own row scope. */
  create?: Omit<BuiltIn, "bulk"> & { fields: string[] };
  edit?: BuiltIn & {
    fields: string[];
    /** Fields that only these roles may change, out of those in `access`. */
    only?: Record<string, Role[]>;
    /** Whether a record can be edited now, e.g. only until it is shipped. */
    available?: (record: Row) => boolean;
  };
  /** Soft delete. There is deliberately no permanent delete. */
  archive?: BuiltIn & { set: Row };
  /** Downloading the list as a file. Omit it and nobody can. Agents never can. */
  export?: { access: Role[]; mfa?: boolean };
  /**
   * Adding and changing records from a CSV file. Omit it and nobody can. Agents never can. It
   * gives no rights of its own: people only add what `create` and change what `edit` lets them,
   * and a record that needs approval there makes the whole file need it. `when` is asked for
   * every record.
   */
  import?: { access: Role[]; approval?: Approval; mfa?: boolean };
  actions?: Record<string, AnyAction>;
}
export const resource = (def: ResourceDef): ResourceDef => def;

/** A database, optionally with a read-only copy that serves lists, counts, charts and exports. */
export type Database = Db | { primary: Db; replica: Db };

export interface AppDef extends Extensions {
  name: string;
  databases: Record<string, Database>;
  resources: Record<string, ResourceDef>;
  /** Roles that may read the full audit log. */
  auditors: Role[];
  /** Roles that may manage people and decide access requests. Without it, nobody can in the app. */
  admins?: Role[];
  /**
   * Other servers that pictures may come from, e.g. ["images.example.com"]. Each learns who opens
   * a record and when. Without any, pictures are only shown as links.
   */
  imageHosts?: string[];
  /** Roles whose holders must pass two-factor authentication at every sign-in. */
  requireMfa?: Role[];
}
export const defineApp = (def: AppDef): AppDef => def;
