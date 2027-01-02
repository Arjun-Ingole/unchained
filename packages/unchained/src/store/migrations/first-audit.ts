/** As in store/audit-text.ts, which the log is searched with. */
const key = (value: string) =>
  `CASE WHEN length(${value}) <= 200 THEN ${value} ELSE left(${value}, 100) || md5(${value}) END`;

const derived = (name: string, value: string) =>
  `ADD COLUMN IF NOT EXISTS ${name} text COLLATE "C" GENERATED ALWAYS AS (${value}) STORED`;

export const firstAudit = [
  // body is the exact text that was hashed. The other columns are derived from it by Postgres.
  `CREATE TABLE IF NOT EXISTS unchained.audit (
     seq bigint PRIMARY KEY, prev text NOT NULL, hash text NOT NULL, body text NOT NULL)`,
  // Earlier versions indexed values of any length. Nothing is lost: these were derived from body.
  `ALTER TABLE unchained.audit ${["record", "person", "subject"]
    .map((name) => `DROP COLUMN IF EXISTS ${name}`)
    .join(", ")}`,
  `ALTER TABLE unchained.audit ${[
    derived("resource", "body::jsonb->>'resource'"),
    derived("record_key", key("(body::jsonb->>'record')")),
    derived("kind", "body::jsonb->>'kind'"),
    derived("at", "body::jsonb->>'at'"),
    // The person responsible: what someone's agents did counts as theirs.
    derived(
      "person_key",
      key("COALESCE(body::jsonb#>>'{actor,ownerId}', body::jsonb#>>'{actor,id}')"),
    ),
    derived("subject_key", key("(body::jsonb#>>'{subject,id}')")),
    derived("approver_key", key("(body::jsonb->>'approvedById')")),
  ].join(", ")}`,
  "CREATE INDEX IF NOT EXISTS audit_record_key ON unchained.audit (resource, record_key, seq DESC)",
  "CREATE INDEX IF NOT EXISTS audit_kind ON unchained.audit (kind, seq DESC)",
  "CREATE INDEX IF NOT EXISTS audit_person_key ON unchained.audit (person_key, seq DESC)",
  ...["subject", "approver"].map(
    (who) => `CREATE INDEX IF NOT EXISTS audit_${who}_key ON unchained.audit (${who}_key, seq DESC)
      WHERE ${who}_key IS NOT NULL`,
  ),
  "CREATE INDEX IF NOT EXISTS audit_at ON unchained.audit (at)",
  `CREATE OR REPLACE FUNCTION unchained.append_only() RETURNS trigger LANGUAGE plpgsql AS
     $$ BEGIN RAISE EXCEPTION 'the audit log is append-only'; END $$`,
  `CREATE OR REPLACE TRIGGER audit_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
     ON unchained.audit FOR EACH STATEMENT EXECUTE FUNCTION unchained.append_only()`,
];
