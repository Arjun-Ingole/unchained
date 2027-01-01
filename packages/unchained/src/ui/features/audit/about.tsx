import { Link } from "../../components/index.ts";
import { words } from "../../lib/format.ts";
import type { AuditEntry, Me } from "../../lib/types.ts";

/** Stands where a resource would be for the server functions of custom pages. */
const ENDPOINT = "$endpoint";

/** What was done, e.g. "Mark as paid". Empty when the kind of entry says it all. */
export function actionOf(e: AuditEntry, me: Me): string {
  if (e.resource === ENDPOINT) return endpointOf(e, me);
  if (!e.action || e.action === "export") return "";
  if (e.action === "create") return "Create";
  const actions = me.resources.find((r) => r.name === e.resource)?.actions;
  const label = actions?.find((a) => a.key === e.action)?.label;
  return label ?? me.endpoints.find((x) => x.name === e.action)?.label ?? words(e.action);
}
const endpointOf = (e: AuditEntry, me: Me) =>
  me.endpoints.find((x) => x.name === e.record)?.label ?? words(e.record ?? "");

/** The record, list or person an entry is about. */
export function About({ entry: e, me }: { entry: AuditEntry; me: Me }) {
  if (e.subject) return <>{e.subject.name}</>;
  if (e.resource === ENDPOINT || !e.resource) return null;
  const r = me.resources.find((x) => x.name === e.resource);
  const label = r?.label ?? words(e.resource);
  if (!e.record) return <>{label}</>;
  const text = `${label} #${e.record}`;
  // Auditors can see entries about records they can't open themselves.
  if (!r) return <>{text}</>;
  return (
    <Link
      to={`/r/${e.resource}/${encodeURIComponent(e.record)}`}
      className="rounded-sm hover:underline"
    >
      {text}
    </Link>
  );
}
