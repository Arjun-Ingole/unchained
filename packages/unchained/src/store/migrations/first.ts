import { firstAudit } from "./first-audit.ts";

/**
 * Everything from before migrations were numbered. Databases from that time have some or all of
 * it and no record of what, so each statement is safe to repeat. Later migrations needn't be.
 */
export const first = [
  `CREATE TABLE IF NOT EXISTS unchained.users (
     id text PRIMARY KEY, email text UNIQUE NOT NULL, name text NOT NULL,
     roles text NOT NULL, active boolean NOT NULL DEFAULT true)`,
  `ALTER TABLE unchained.users
     ADD COLUMN IF NOT EXISTS managed boolean NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS issuer text, ADD COLUMN IF NOT EXISTS subject text`,
  "CREATE UNIQUE INDEX IF NOT EXISTS users_identity ON unchained.users (issuer, subject)",
  `CREATE TABLE IF NOT EXISTS unchained.role_grants (
     id text PRIMARY KEY, user_id text NOT NULL REFERENCES unchained.users(id),
     role text NOT NULL, granted_at timestamptz NOT NULL DEFAULT now(),
     expires_at timestamptz NOT NULL, ended_at timestamptz)`,
  "CREATE INDEX IF NOT EXISTS role_grants_user ON unchained.role_grants (user_id, expires_at)",
  `CREATE TABLE IF NOT EXISTS unchained.role_use (
     user_id text NOT NULL REFERENCES unchained.users(id), role text NOT NULL,
     since timestamptz NOT NULL DEFAULT now(), used_at timestamptz, PRIMARY KEY (user_id, role))`,
  // Roles given before use was recorded count from now, so they aren't reported as unused at once.
  `INSERT INTO unchained.role_use (user_id, role)
     SELECT u.id, jsonb_array_elements_text(u.roles::jsonb) FROM unchained.users u
     ON CONFLICT DO NOTHING`,
  `CREATE TABLE IF NOT EXISTS unchained.access_requests (
     id text PRIMARY KEY, user_id text NOT NULL REFERENCES unchained.users(id),
     role text NOT NULL, reason text NOT NULL, hours int,
     status text NOT NULL DEFAULT 'pending', decided_by text, note text,
     created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS access_requests_pending
     ON unchained.access_requests (user_id, role) WHERE status = 'pending'`,
  // secret is set once a code has proved that the authenticator app works. Until then, and while
  // changing apps, the new one waits in pending.
  `CREATE TABLE IF NOT EXISTS unchained.mfa (
     user_id text PRIMARY KEY REFERENCES unchained.users(id), secret text, pending text,
     last_step bigint NOT NULL DEFAULT 0, failed int NOT NULL DEFAULT 0,
     locked_until timestamptz)`,
  `CREATE TABLE IF NOT EXISTS unchained.mfa_recovery (
     user_id text NOT NULL REFERENCES unchained.users(id), code_hash text NOT NULL,
     PRIMARY KEY (user_id, code_hash))`,
  `CREATE TABLE IF NOT EXISTS unchained.sessions (
     token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES unchained.users(id),
     expires_at timestamptz NOT NULL)`,
  `ALTER TABLE unchained.sessions
     ADD COLUMN IF NOT EXISTS id text, ADD COLUMN IF NOT EXISTS device text,
     ADD COLUMN IF NOT EXISTS mfa boolean NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
     ADD COLUMN IF NOT EXISTS seen_at timestamptz NOT NULL DEFAULT now(),
     ADD COLUMN IF NOT EXISTS idle_at timestamptz NOT NULL DEFAULT now()`,
  "CREATE INDEX IF NOT EXISTS sessions_user ON unchained.sessions (user_id)",
  `CREATE TABLE IF NOT EXISTS unchained.sign_ins (
     id_hash text PRIMARY KEY, return_to text NOT NULL, expires_at timestamptz NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS unchained.agents (
     id text PRIMARY KEY, token_hash text UNIQUE NOT NULL, name text NOT NULL,
     owner_id text NOT NULL REFERENCES unchained.users(id), resources text NOT NULL,
     can_propose boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
     expires_at timestamptz NOT NULL, revoked_at timestamptz)`,
  // Agents connected through OAuth have no token of their own. See store/oauth.ts.
  "ALTER TABLE unchained.agents ALTER COLUMN token_hash DROP NOT NULL",
  "ALTER TABLE unchained.agents ADD COLUMN IF NOT EXISTS client_id text",
  "ALTER TABLE unchained.agents ADD COLUMN IF NOT EXISTS client_site text",
  "ALTER TABLE unchained.agents ADD COLUMN IF NOT EXISTS last_used_at timestamptz",
  "ALTER TABLE unchained.agents ADD COLUMN IF NOT EXISTS mfa boolean NOT NULL DEFAULT false",
  "CREATE INDEX IF NOT EXISTS agents_owner ON unchained.agents (owner_id)",
  `CREATE TABLE IF NOT EXISTS unchained.proposals (
     id text PRIMARY KEY, resource text NOT NULL, record text NOT NULL, title text NOT NULL,
     action text NOT NULL, input text NOT NULL, reason text NOT NULL, version text NOT NULL,
     requester_id text NOT NULL REFERENCES unchained.users(id),
     agent_id text REFERENCES unchained.agents(id),
     status text NOT NULL DEFAULT 'pending', decided_by text, note text,
     created_at timestamptz NOT NULL DEFAULT now())`,
  "ALTER TABLE unchained.proposals ALTER COLUMN record DROP NOT NULL",
  "ALTER TABLE unchained.proposals ALTER COLUMN version DROP NOT NULL",
  `ALTER TABLE unchained.proposals ADD COLUMN IF NOT EXISTS decided_by_id text,
     ADD COLUMN IF NOT EXISTS peer boolean NOT NULL DEFAULT true,
     ADD COLUMN IF NOT EXISTS fingerprint text,
     ADD COLUMN IF NOT EXISTS started_at timestamptz,
     ADD COLUMN IF NOT EXISTS link text`,
  "CREATE INDEX IF NOT EXISTS proposals_recent ON unchained.proposals (created_at DESC)",
  "CREATE INDEX IF NOT EXISTS proposals_waiting ON unchained.proposals (requester_id) WHERE status IN ('pending', 'executing')",
  // Only calls that aren't settled. Everything that happened stays in the audit log.
  `CREATE TABLE IF NOT EXISTS unchained.calls (
     id text PRIMARY KEY, resource text NOT NULL, record text NOT NULL, slot text NOT NULL,
     action text NOT NULL, reason text NOT NULL, actor text NOT NULL, approval text,
     status text NOT NULL DEFAULT 'running', note text, attempt integer NOT NULL DEFAULT 1,
     sent text, answer text, sent_at timestamptz,
     started_at timestamptz NOT NULL DEFAULT now(), UNIQUE (resource, slot))`,
  "ALTER TABLE unchained.calls ADD COLUMN IF NOT EXISTS target text",
  "CREATE UNIQUE INDEX IF NOT EXISTS calls_target ON unchained.calls (target)",
  // `id` is the request that the file belongs to.
  `CREATE TABLE IF NOT EXISTS unchained.imports (
     id text PRIMARY KEY, body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`,
  ...firstAudit,
  `CREATE TABLE IF NOT EXISTS unchained.notifications (
     seq bigint NOT NULL, user_id text NOT NULL REFERENCES unchained.users(id),
     type text NOT NULL, text text NOT NULL, link text NOT NULL, resource text,
     at timestamptz NOT NULL, read_at timestamptz, PRIMARY KEY (user_id, seq))`,
  "ALTER TABLE unchained.notifications ADD COLUMN IF NOT EXISTS request text",
  `UPDATE unchained.notifications SET request = substring(link FROM '^/requests\\?id=(.+)$')
   WHERE request IS NULL AND link LIKE '/requests?id=%'`,
  "CREATE INDEX IF NOT EXISTS notifications_at ON unchained.notifications (at)",
  // Messages to send wait here, so a restart or a receiver that is down doesn't lose them.
  `CREATE TABLE IF NOT EXISTS unchained.webhook_outbox (
     seq bigint NOT NULL, target text NOT NULL, body text NOT NULL,
     attempts integer NOT NULL DEFAULT 0, next_at timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY (seq, target))`,
  // The last audit entry that was handled. Starts at the end, so old entries notify nobody.
  `CREATE TABLE IF NOT EXISTS unchained.notify_cursor (
     one boolean PRIMARY KEY DEFAULT true CHECK (one), seq bigint NOT NULL)`,
  `INSERT INTO unchained.notify_cursor (seq) SELECT COALESCE(max(seq), 0) FROM unchained.audit
   ON CONFLICT DO NOTHING`,
  // Programs that registered themselves. Programs identified by a web address aren't stored.
  `CREATE TABLE IF NOT EXISTS unchained.oauth_clients (
     id text PRIMARY KEY, name text NOT NULL, redirect_uris text NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now())`,
  "ALTER TABLE unchained.oauth_clients ADD COLUMN IF NOT EXISTS seen_at timestamptz",
  "CREATE INDEX IF NOT EXISTS agents_client ON unchained.agents (client_id)",
  `CREATE TABLE IF NOT EXISTS unchained.oauth_codes (
     hash text PRIMARY KEY, client_id text NOT NULL, redirect_uri text NOT NULL,
     challenge text NOT NULL, audience text NOT NULL,
     user_id text NOT NULL REFERENCES unchained.users(id), approved text NOT NULL,
     expires_at timestamptz NOT NULL, used_at timestamptz,
     agent_id text REFERENCES unchained.agents(id))`,
  `CREATE TABLE IF NOT EXISTS unchained.oauth_tokens (
     hash text PRIMARY KEY, kind text NOT NULL, audience text NOT NULL,
     agent_id text NOT NULL REFERENCES unchained.agents(id),
     expires_at timestamptz NOT NULL, used_at timestamptz)`,
  "CREATE INDEX IF NOT EXISTS oauth_tokens_agent ON unchained.oauth_tokens (agent_id)",
  `CREATE TABLE IF NOT EXISTS unchained.views (
     id text PRIMARY KEY, made bigint GENERATED ALWAYS AS IDENTITY, resource text NOT NULL,
     owner_id text NOT NULL REFERENCES unchained.users(id),
     name text NOT NULL, shared boolean NOT NULL, query text NOT NULL, columns text,
     created_at timestamptz NOT NULL DEFAULT now())`,
  "CREATE INDEX IF NOT EXISTS views_owner ON unchained.views (owner_id)",
  // How one person likes their views: in which order, and which one a list opens with.
  `CREATE TABLE IF NOT EXISTS unchained.view_choices (
     user_id text NOT NULL REFERENCES unchained.users(id), resource text NOT NULL,
     arrangement text NOT NULL DEFAULT '[]', first text, PRIMARY KEY (user_id, resource))`,
];
