import type { DashboardResult, WidgetResult } from "../../core/dashboards.ts";
import type { Link } from "../../core/define.ts";
import type { Endpoints } from "../../core/endpoints.ts";
import type { Manifest } from "../../core/manifest.ts";
import type { Notification } from "../../store/notifications.ts";

export type { DashboardResult, Notification, WidgetResult };
export type EndpointInfo = ReturnType<Endpoints["list"]>[number];

/** What the API returns. */
export type Resource = Manifest[number];
export type Column = Resource["columns"][number];
export type Action = Resource["actions"][number];
export type Field = Action["fields"][number];
/** By column: the records this one points to, as far as this person may see them. */
export type Links = Record<string, { resource: string; id: string; title: string }>;
export interface Me {
  app: string;
  user: { id: string; name: string; email: string; roles: string[] };
  auditor: boolean;
  /** May manage people and decide access requests. */
  admin: boolean;
  /** The app has admins, so people can ask them for a role. */
  accessRequests: boolean;
  mfa: {
    enabled: boolean;
    required: boolean;
    passed: boolean;
    /** False when sign-in happens outside this app, which then has no session to manage. */
    managedHere: boolean;
  };
  dev: boolean;
  resources: Resource[];
  dashboards: { name: string; label: string; description: string }[];
  pages: { name: string; label: string; description: string }[];
  endpoints: EndpointInfo[];
  /** What this person has a use for. The menu leaves out the rest. */
  uses: { requests: boolean; agents: boolean; access: boolean };
}
export interface RecordView {
  id: string;
  version: string;
  values: Record<string, unknown>;
  /** What to call it. Its key if there is nothing better. */
  title: string;
  links: Links;
}
export type FullRecord = RecordView & {
  /** `start` is what the action's form begins with. */
  actions: { key: string; needsApproval: boolean; start?: Record<string, unknown> }[];
};
export interface AuditEntry {
  seq: number;
  at: string;
  kind: string;
  actor: { kind: "human" | "agent" | "app"; id: string; name: string; owner?: string };
  subject?: { id: string; name: string };
  resource?: string;
  record?: string;
  action?: string;
  reason?: string;
  input?: unknown;
  changes?: Record<string, { from: unknown; to: unknown }>;
  added?: { resource: string; record: string }[];
  proposal?: string;
  approvedBy?: string;
  operation?: string;
  detail?: string;
}
export interface ChangeRequest {
  id: string;
  /** "$endpoint" for a call of a custom page's endpoint. `record` is then its name. */
  resource: string;
  /** Null while the record doesn't exist yet. */
  record: string | null;
  title: string;
  action: string;
  input: Record<string, unknown>;
  current: Record<string, unknown>;
  links: { current: Links; input: Links };
  reason: string;
  requester: { id: string; name: string };
  agent: { name: string } | null;
  status: "pending" | "executing" | "done" | "failed" | "rejected" | "withdrawn" | "unknown";
  decidedBy: string | null;
  note: string | null;
  link: Link | null;
  createdAt: string;
  actionLabel: string;
  resourceLabel: string;
  creates: boolean;
  /** Some of the input is hidden, and this person may ask to see it. */
  canReveal: boolean;
  /** False if what was asked for can't be decrypted. It can then only be rejected. */
  readable: boolean;
  /** Set for a file with many records. Its rows come from requests/<id>/rows. */
  import?: { file: string | null; create: number; update: number };
  danger: boolean;
  mfa: boolean;
  stale: boolean;
  canDecide: boolean;
  needs: string[];
}
