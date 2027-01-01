import type { AuditEntry } from "../../lib/types.ts";

interface Look {
  label: string;
  /** A state whose colour and icon fit. See components/status.tsx. */
  like?: string;
}
const KINDS: Record<string, Look> = {
  read: { label: "Viewed" },
  exported: { label: "Exported" },
  started: { label: "Started", like: "started" },
  succeeded: { label: "Changed", like: "succeeded" },
  failed: { label: "Failed", like: "failed" },
  unknown: { label: "Unknown", like: "unknown" },
  proposed: { label: "Requested", like: "proposed" },
  rejected: { label: "Rejected", like: "rejected" },
  denied: { label: "Refused", like: "denied" },
  login: { label: "Signed in" },
  login_refused: { label: "Sign-in refused", like: "denied" },
  sessions_ended: { label: "Signed out" },
  mfa_enabled: { label: "Two-factor on", like: "succeeded" },
  mfa_disabled: { label: "Two-factor off", like: "proposed" },
  mfa_reset: { label: "Two-factor reset", like: "proposed" },
  mfa_recovery_used: { label: "Recovery code used", like: "proposed" },
  mfa_failed: { label: "Wrong code", like: "denied" },
  person_added: { label: "Person added", like: "succeeded" },
  person_renamed: { label: "Renamed", like: "succeeded" },
  person_deactivated: { label: "Deactivated", like: "denied" },
  person_reactivated: { label: "Reactivated", like: "succeeded" },
  roles_changed: { label: "Roles changed", like: "succeeded" },
  access_requested: { label: "Access requested", like: "proposed" },
  access_cancelled: { label: "Request withdrawn" },
  access_approved: { label: "Access approved", like: "succeeded" },
  access_rejected: { label: "Access rejected", like: "rejected" },
  access_ended: { label: "Access ended" },
  agent_created: { label: "Agent connected", like: "succeeded" },
  agent_revoked: { label: "Agent revoked" },
};

/** Why this entry stands out, if it does: a change that never reported how it ended. */
export const lookOf = (e: AuditEntry, unfinished: boolean): Look =>
  unfinished
    ? { label: "No outcome", like: "failed" }
    : (KINDS[e.kind] ?? { label: e.kind.replaceAll("_", " ") });

/** The choices in the filter. Each stands for several kinds of entry. */
export const GROUPS = {
  changes: { label: "Changes", kinds: ["started", "succeeded", "failed", "unknown"] },
  requests: { label: "Requests", kinds: ["proposed", "rejected"] },
  refused: { label: "Refused", kinds: ["denied", "login_refused", "mfa_failed"] },
  reads: { label: "Views and exports", kinds: ["read", "exported"] },
  access: {
    label: "People and access",
    kinds: [
      ...["person_added", "person_renamed", "person_deactivated", "person_reactivated"],
      "roles_changed",
      ...["access_requested", "access_cancelled", "access_approved", "access_rejected"],
      "access_ended",
    ],
  },
  signins: {
    label: "Signing in",
    kinds: [
      ...["login", "login_refused", "sessions_ended"],
      ...["mfa_enabled", "mfa_disabled", "mfa_reset", "mfa_failed", "mfa_recovery_used"],
    ],
  },
  agents: { label: "Agents", kinds: ["agent_created", "agent_revoked"] },
} satisfies Record<string, { label: string; kinds: string[] }>;
export type Group = keyof typeof GROUPS;

/**
 * A change is logged twice: when it starts and when it ends. Shows the pair as one row, and keeps
 * a start without an end, because that is exactly what someone has to look into.
 */
export function foldPairs(entries: AuditEntry[]): { entry: AuditEntry; started?: AuditEntry }[] {
  const starts = new Map(
    entries.flatMap((e) => (e.kind === "started" && e.operation ? [[e.operation, e]] : [])),
  );
  const ended = new Set(
    entries.flatMap((e) => (e.kind !== "started" && e.operation ? [e.operation] : [])),
  );
  return entries
    .filter((e) => e.kind !== "started" || !ended.has(e.operation ?? ""))
    .map((entry) => {
      const started = entry.kind === "started" ? undefined : starts.get(entry.operation ?? "");
      return started ? { entry, started } : { entry };
    });
}
