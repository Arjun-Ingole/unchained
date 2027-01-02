CREATE SCHEMA IF NOT EXISTS unchained;
CREATE TABLE IF NOT EXISTS unchained.users (
     id text PRIMARY KEY, email text UNIQUE NOT NULL, name text NOT NULL,
     roles text NOT NULL, active boolean NOT NULL DEFAULT true);
ALTER TABLE unchained.users
     ADD COLUMN IF NOT EXISTS managed boolean NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS issuer text, ADD COLUMN IF NOT EXISTS subject text;
CREATE UNIQUE INDEX IF NOT EXISTS users_identity ON unchained.users (issuer, subject);
CREATE TABLE IF NOT EXISTS unchained.role_grants (
     id text PRIMARY KEY, user_id text NOT NULL REFERENCES unchained.users(id),
     role text NOT NULL, granted_at timestamptz NOT NULL DEFAULT now(),
     expires_at timestamptz NOT NULL, ended_at timestamptz);
CREATE INDEX IF NOT EXISTS role_grants_user ON unchained.role_grants (user_id, expires_at);
CREATE TABLE IF NOT EXISTS unchained.role_use (
     user_id text NOT NULL REFERENCES unchained.users(id), role text NOT NULL,
     since timestamptz NOT NULL DEFAULT now(), used_at timestamptz, PRIMARY KEY (user_id, role));
CREATE TABLE IF NOT EXISTS unchained.access_requests (
     id text PRIMARY KEY, user_id text NOT NULL REFERENCES unchained.users(id),
     role text NOT NULL, reason text NOT NULL, hours int,
     status text NOT NULL DEFAULT 'pending', decided_by text, note text,
     created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz);
CREATE UNIQUE INDEX IF NOT EXISTS access_requests_pending
     ON unchained.access_requests (user_id, role) WHERE status = 'pending';
CREATE TABLE IF NOT EXISTS unchained.mfa (
     user_id text PRIMARY KEY REFERENCES unchained.users(id), secret text, pending text,
     last_step bigint NOT NULL DEFAULT 0, failed int NOT NULL DEFAULT 0,
     locked_until timestamptz);
CREATE TABLE IF NOT EXISTS unchained.mfa_recovery (
     user_id text NOT NULL REFERENCES unchained.users(id), code_hash text NOT NULL,
     PRIMARY KEY (user_id, code_hash));
CREATE TABLE IF NOT EXISTS unchained.sessions (
     token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES unchained.users(id),
     expires_at timestamptz NOT NULL);
ALTER TABLE unchained.sessions
     ADD COLUMN IF NOT EXISTS id text, ADD COLUMN IF NOT EXISTS device text,
     ADD COLUMN IF NOT EXISTS mfa boolean NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
     ADD COLUMN IF NOT EXISTS seen_at timestamptz NOT NULL DEFAULT now(),
     ADD COLUMN IF NOT EXISTS idle_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS sessions_user ON unchained.sessions (user_id);
CREATE TABLE IF NOT EXISTS unchained.sign_ins (
     id_hash text PRIMARY KEY, return_to text NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS unchained.agents (
     id text PRIMARY KEY, token_hash text UNIQUE NOT NULL, name text NOT NULL,
     owner_id text NOT NULL REFERENCES unchained.users(id), resources text NOT NULL,
     can_propose boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
     expires_at timestamptz NOT NULL, revoked_at timestamptz);
ALTER TABLE unchained.agents ALTER COLUMN token_hash DROP NOT NULL;
ALTER TABLE unchained.agents ADD COLUMN IF NOT EXISTS client_id text;
ALTER TABLE unchained.agents ADD COLUMN IF NOT EXISTS client_site text;
ALTER TABLE unchained.agents ADD COLUMN IF NOT EXISTS last_used_at timestamptz;
ALTER TABLE unchained.agents ADD COLUMN IF NOT EXISTS mfa boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS agents_owner ON unchained.agents (owner_id);
CREATE TABLE IF NOT EXISTS unchained.proposals (
     id text PRIMARY KEY, resource text NOT NULL, record text NOT NULL, title text NOT NULL,
     action text NOT NULL, input text NOT NULL, reason text NOT NULL, version text NOT NULL,
     requester_id text NOT NULL REFERENCES unchained.users(id),
     agent_id text REFERENCES unchained.agents(id),
     status text NOT NULL DEFAULT 'pending', decided_by text, note text,
     created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE unchained.proposals ALTER COLUMN record DROP NOT NULL;
ALTER TABLE unchained.proposals ALTER COLUMN version DROP NOT NULL;
ALTER TABLE unchained.proposals ADD COLUMN IF NOT EXISTS decided_by_id text,
     ADD COLUMN IF NOT EXISTS peer boolean NOT NULL DEFAULT true,
     ADD COLUMN IF NOT EXISTS fingerprint text,
     ADD COLUMN IF NOT EXISTS started_at timestamptz;
CREATE INDEX IF NOT EXISTS proposals_recent ON unchained.proposals (created_at DESC);
CREATE INDEX IF NOT EXISTS proposals_waiting ON unchained.proposals (requester_id) WHERE status IN ('pending', 'executing');
CREATE TABLE IF NOT EXISTS unchained.audit (
     seq bigint PRIMARY KEY, prev text NOT NULL, hash text NOT NULL, body text NOT NULL);
ALTER TABLE unchained.audit DROP COLUMN IF EXISTS record, DROP COLUMN IF EXISTS person, DROP COLUMN IF EXISTS subject;
ALTER TABLE unchained.audit ADD COLUMN IF NOT EXISTS resource text COLLATE "C" GENERATED ALWAYS AS (body::jsonb->>'resource') STORED, ADD COLUMN IF NOT EXISTS record_key text COLLATE "C" GENERATED ALWAYS AS (CASE WHEN length((body::jsonb->>'record')) <= 200 THEN (body::jsonb->>'record') ELSE left((body::jsonb->>'record'), 100) || md5((body::jsonb->>'record')) END) STORED, ADD COLUMN IF NOT EXISTS kind text COLLATE "C" GENERATED ALWAYS AS (body::jsonb->>'kind') STORED, ADD COLUMN IF NOT EXISTS at text COLLATE "C" GENERATED ALWAYS AS (body::jsonb->>'at') STORED, ADD COLUMN IF NOT EXISTS person_key text COLLATE "C" GENERATED ALWAYS AS (CASE WHEN length(COALESCE(body::jsonb#>>'{actor,ownerId}', body::jsonb#>>'{actor,id}')) <= 200 THEN COALESCE(body::jsonb#>>'{actor,ownerId}', body::jsonb#>>'{actor,id}') ELSE left(COALESCE(body::jsonb#>>'{actor,ownerId}', body::jsonb#>>'{actor,id}'), 100) || md5(COALESCE(body::jsonb#>>'{actor,ownerId}', body::jsonb#>>'{actor,id}')) END) STORED, ADD COLUMN IF NOT EXISTS subject_key text COLLATE "C" GENERATED ALWAYS AS (CASE WHEN length((body::jsonb#>>'{subject,id}')) <= 200 THEN (body::jsonb#>>'{subject,id}') ELSE left((body::jsonb#>>'{subject,id}'), 100) || md5((body::jsonb#>>'{subject,id}')) END) STORED, ADD COLUMN IF NOT EXISTS approver_key text COLLATE "C" GENERATED ALWAYS AS (CASE WHEN length((body::jsonb->>'approvedById')) <= 200 THEN (body::jsonb->>'approvedById') ELSE left((body::jsonb->>'approvedById'), 100) || md5((body::jsonb->>'approvedById')) END) STORED;
CREATE INDEX IF NOT EXISTS audit_record_key ON unchained.audit (resource, record_key, seq DESC);
CREATE INDEX IF NOT EXISTS audit_kind ON unchained.audit (kind, seq DESC);
CREATE INDEX IF NOT EXISTS audit_person_key ON unchained.audit (person_key, seq DESC);
CREATE INDEX IF NOT EXISTS audit_subject_key ON unchained.audit (subject_key, seq DESC)
      WHERE subject_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS audit_approver_key ON unchained.audit (approver_key, seq DESC)
      WHERE approver_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS audit_at ON unchained.audit (at);
CREATE OR REPLACE FUNCTION unchained.append_only() RETURNS trigger LANGUAGE plpgsql AS
     $$ BEGIN RAISE EXCEPTION 'the audit log is append-only'; END $$;
CREATE OR REPLACE TRIGGER audit_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
     ON unchained.audit FOR EACH STATEMENT EXECUTE FUNCTION unchained.append_only();
CREATE TABLE IF NOT EXISTS unchained.notifications (
     seq bigint NOT NULL, user_id text NOT NULL REFERENCES unchained.users(id),
     type text NOT NULL, text text NOT NULL, link text NOT NULL, resource text,
     at timestamptz NOT NULL, read_at timestamptz, PRIMARY KEY (user_id, seq));
ALTER TABLE unchained.notifications ADD COLUMN IF NOT EXISTS request text;
CREATE INDEX IF NOT EXISTS notifications_at ON unchained.notifications (at);
CREATE TABLE IF NOT EXISTS unchained.webhook_outbox (
     seq bigint NOT NULL, target text NOT NULL, body text NOT NULL,
     attempts integer NOT NULL DEFAULT 0, next_at timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY (seq, target));
CREATE TABLE IF NOT EXISTS unchained.notify_cursor (
     one boolean PRIMARY KEY DEFAULT true CHECK (one), seq bigint NOT NULL);
CREATE TABLE IF NOT EXISTS unchained.oauth_clients (
     id text PRIMARY KEY, name text NOT NULL, redirect_uris text NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE unchained.oauth_clients ADD COLUMN IF NOT EXISTS seen_at timestamptz;
CREATE INDEX IF NOT EXISTS agents_client ON unchained.agents (client_id);
CREATE TABLE IF NOT EXISTS unchained.oauth_codes (
     hash text PRIMARY KEY, client_id text NOT NULL, redirect_uri text NOT NULL,
     challenge text NOT NULL, audience text NOT NULL,
     user_id text NOT NULL REFERENCES unchained.users(id), approved text NOT NULL,
     expires_at timestamptz NOT NULL, used_at timestamptz,
     agent_id text REFERENCES unchained.agents(id));
CREATE TABLE IF NOT EXISTS unchained.oauth_tokens (
     hash text PRIMARY KEY, kind text NOT NULL, audience text NOT NULL,
     agent_id text NOT NULL REFERENCES unchained.agents(id),
     expires_at timestamptz NOT NULL, used_at timestamptz);
CREATE INDEX IF NOT EXISTS oauth_tokens_agent ON unchained.oauth_tokens (agent_id);
-- what was in it
INSERT INTO unchained.users ("id", "email", "name", "roles", "active", "managed", "issuer", "subject") OVERRIDING SYSTEM VALUE VALUES ('8fc07fbb-f8b2-4459-bda7-8f4593525586', 'ada@example.com', 'Ada', '["admin"]', 'true', 'false', NULL, NULL);
INSERT INTO unchained.users ("id", "email", "name", "roles", "active", "managed", "issuer", "subject") OVERRIDING SYSTEM VALUE VALUES ('e9edb58a-7eec-4481-97fa-ba7bc72961b0', 'liv@example.com', 'Liv', '["lead"]', 'true', 'false', NULL, NULL);
INSERT INTO unchained.users ("id", "email", "name", "roles", "active", "managed", "issuer", "subject") OVERRIDING SYSTEM VALUE VALUES ('f17048ec-e34a-49de-b058-ef2cf8d24b86', 'cleo@example.com', 'Cleo', '["clerk"]', 'true', 'false', NULL, NULL);
INSERT INTO unchained.role_use ("user_id", "role", "since", "used_at") OVERRIDING SYSTEM VALUE VALUES ('8fc07fbb-f8b2-4459-bda7-8f4593525586', 'admin', '2027-01-02 06:14:59.547+00', NULL);
INSERT INTO unchained.role_use ("user_id", "role", "since", "used_at") OVERRIDING SYSTEM VALUE VALUES ('e9edb58a-7eec-4481-97fa-ba7bc72961b0', 'lead', '2027-01-02 06:14:59.542+00', '2027-01-02 06:14:59.583+00');
INSERT INTO unchained.role_use ("user_id", "role", "since", "used_at") OVERRIDING SYSTEM VALUE VALUES ('f17048ec-e34a-49de-b058-ef2cf8d24b86', 'clerk', '2027-01-02 06:14:59.537+00', '2027-01-02 06:14:59.572+00');
INSERT INTO unchained.access_requests ("id", "user_id", "role", "reason", "hours", "status", "decided_by", "note", "created_at", "decided_at") OVERRIDING SYSTEM VALUE VALUES ('632d2a2a-61df-4b30-9589-c853ad903296', 'f17048ec-e34a-49de-b058-ef2cf8d24b86', 'lead', 'Confirmed by phone with them', '8', 'pending', NULL, NULL, '2027-01-02 06:14:59.64+00', NULL);
INSERT INTO unchained.mfa ("user_id", "secret", "pending", "last_step", "failed", "locked_until") OVERRIDING SYSTEM VALUE VALUES ('f17048ec-e34a-49de-b058-ef2cf8d24b86', 'v1.CI5Ra-f9qorUHMUPb8UHUlx85n33hIw8cMWwT97XAyQYCyToE-NQZf25ukQ9v8jvenV34gevG8ZvkK3N', NULL, '59962349', '0', NULL);
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('f17048ec-e34a-49de-b058-ef2cf8d24b86', '11d372c83bf2ae65b23d663a6fe4263b3267d76af7b4fb1bd224b2394e362560');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('f17048ec-e34a-49de-b058-ef2cf8d24b86', '1d4050b46754bd8c187d4646afb27415cba6184039b6a6f184ab4080ae901635');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('f17048ec-e34a-49de-b058-ef2cf8d24b86', '4439ef9b251e1b2b7c0131a7dc0fc0bea679fe0ecf69ee2b3b1bf368f3dd5045');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('f17048ec-e34a-49de-b058-ef2cf8d24b86', '6df4159a3e72874d8987e701475bf60e6616f8c63cacc0080f160b70767b2ce6');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('f17048ec-e34a-49de-b058-ef2cf8d24b86', '8e2b5bd6da6d7f5c5a94e052cde9c86e7c87505b958a72a8242f4aac6724676c');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('f17048ec-e34a-49de-b058-ef2cf8d24b86', '9e6e47c60412edb9ad33d2c27c6fdde3bcb4908bdbb6f3167063130621e532a8');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('f17048ec-e34a-49de-b058-ef2cf8d24b86', 'a1a0c9bfa34d1deef042b88af503945d5fcff352fcfd43568c3d8b92881363cf');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('f17048ec-e34a-49de-b058-ef2cf8d24b86', 'a24051b742e643a2275fb58becd0d9bfbec722db3c06a5b2c2227c909f1c0e01');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('f17048ec-e34a-49de-b058-ef2cf8d24b86', 'c68174f8ae96f1921c4441e096fa6560925a2097b14db1f446122f8390a4db2e');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('f17048ec-e34a-49de-b058-ef2cf8d24b86', 'fe1795eb5509eeb16de8ff8a6d2476b69a2ad0bbc5a32c4eebf23bede2494b9f');
INSERT INTO unchained.sessions ("token_hash", "user_id", "expires_at", "id", "device", "mfa", "created_at", "seen_at", "idle_at") OVERRIDING SYSTEM VALUE VALUES ('35747c8f007aa905459844d80294936e428c09dbb1288ab3b9fdb6df862b0115', 'f17048ec-e34a-49de-b058-ef2cf8d24b86', '2086-12-18 06:14:59.571+00', '4bea3dc1-14c7-4809-be77-42ecf77a25d7', 'Firefox on Linux', 'false', '2027-01-02 06:14:59.571+00', '2027-01-02 06:14:59.571+00', '2086-12-18 06:14:59.571+00');
INSERT INTO unchained.agents ("id", "token_hash", "name", "owner_id", "resources", "can_propose", "created_at", "expires_at", "revoked_at", "client_id", "client_site", "last_used_at", "mfa") OVERRIDING SYSTEM VALUE VALUES ('72c398c2-99d6-4410-b648-bbffdb5704cd', '81e6c12ef8226e46ea6902546677638f956abc0d1857435821c7f883253eab4a', 'Helper', 'f17048ec-e34a-49de-b058-ef2cf8d24b86', '["vendors"]', 'true', '2027-01-02 06:14:59.573+00', '2086-12-18 06:14:59.574+00', NULL, NULL, NULL, '2027-01-02 06:14:59.578+00', 'false');
INSERT INTO unchained.proposals ("id", "resource", "record", "title", "action", "input", "reason", "version", "requester_id", "agent_id", "status", "decided_by", "note", "created_at", "decided_by_id", "peer", "fingerprint", "started_at") OVERRIDING SYSTEM VALUE VALUES ('07855814-22ce-487a-a30b-a9e75d1a8e6b', 'vendors', NULL, 'Elm', 'create', 'v1.McrWqQwnTusJU72C6GIPCbzUv_lHGeaXmXF7xaUKRf0p4HsnZWMd3cO37mwoK9sT_DpugU4-I00', 'Confirmed by phone with them', NULL, 'f17048ec-e34a-49de-b058-ef2cf8d24b86', NULL, 'rejected', 'Liv', 'We have this one already', '2027-01-02 06:14:59.611+00', 'e9edb58a-7eec-4481-97fa-ba7bc72961b0', 'true', '251703a63fc69922cfa5ee4296c51c2cac51ca11afd4bd1b9511609237e7f3bc', NULL);
INSERT INTO unchained.proposals ("id", "resource", "record", "title", "action", "input", "reason", "version", "requester_id", "agent_id", "status", "decided_by", "note", "created_at", "decided_by_id", "peer", "fingerprint", "started_at") OVERRIDING SYSTEM VALUE VALUES ('6a3463e7-d39a-49c1-a466-dc6c181a0c43', 'vendors', NULL, 'Fir', 'create', 'v1.SekX8Bw7O0kdu9Zv91kHhpDu0Pa7LVdBYEus5wQwcJKOwkcn2UC7e5W0FnR7r9g7MCxE4SjxLxjiWvjSDSd3U8Keu5R8_w', 'Confirmed by phone with them', NULL, 'f17048ec-e34a-49de-b058-ef2cf8d24b86', NULL, 'pending', NULL, NULL, '2027-01-02 06:14:59.636+00', NULL, 'true', 'e57a0f02f1f61334fb7519c6f3604e4bc1b1471bf2b0ad7b5109345581c3fd2c', NULL);
INSERT INTO unchained.proposals ("id", "resource", "record", "title", "action", "input", "reason", "version", "requester_id", "agent_id", "status", "decided_by", "note", "created_at", "decided_by_id", "peer", "fingerprint", "started_at") OVERRIDING SYSTEM VALUE VALUES ('a7435e1f-28d1-407c-98a8-cc3ad6ccc5c0', 'vendors', '2', 'Birch', 'edit', 'v1.t7LiHbIgSj_fl3SD84O7yr5U74gsh_L8HFjKqSmIkSTXhIQJkzLk_XcIzJM', 'Confirmed by phone with them', 'add310b12c2a3126409f812d8e111def01247b519aa1d3c402b952a143505088', 'f17048ec-e34a-49de-b058-ef2cf8d24b86', '72c398c2-99d6-4410-b648-bbffdb5704cd', 'pending', NULL, NULL, '2027-01-02 06:14:59.631+00', NULL, 'false', 'f249e00d5227a7a397b111a8a19389c8d21266b71068cab78a44470cae30074c', NULL);
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('1', 'genesis', '433f163dea4f4720860e87dde4f7284e80413d606b1830d54eb1d3ab1bf82d59', '{"at":"2027-01-02T06:14:59.540Z","kind":"person_added","actor":{"kind":"app","id":"app","name":"App code"},"subject":{"id":"f17048ec-e34a-49de-b058-ef2cf8d24b86","name":"Cleo"},"changes":{"roles":{"from":[],"to":["clerk"]}}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('10', '1a04c7db51f3f1949837663989fd62cd4b66babf8f0a11d31fc46fe39b2373c9', '1e3d2afc5cd3d637f0f280a5c068873e055e6e2fa7d8d60a89629a1c93a6c06e', '{"at":"2027-01-02T06:14:59.626Z","actor":{"kind":"human","id":"e9edb58a-7eec-4481-97fa-ba7bc72961b0","name":"Liv"},"resource":"vendors","action":"create","proposal":"07855814-22ce-487a-a30b-a9e75d1a8e6b","reason":"We have this one already","kind":"rejected"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('11', '1e3d2afc5cd3d637f0f280a5c068873e055e6e2fa7d8d60a89629a1c93a6c06e', 'f133f6416a3cdcc1bbae871bb68e3f0a30a5e4021f4f9da066df8a44671e8c23', '{"at":"2027-01-02T06:14:59.629Z","kind":"read","actor":{"kind":"human","id":"e9edb58a-7eec-4481-97fa-ba7bc72961b0","name":"Liv"},"resource":"vendors","record":"2","detail":"Saw Iban"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('12', 'f133f6416a3cdcc1bbae871bb68e3f0a30a5e4021f4f9da066df8a44671e8c23', '8bb28f2b03c1d1927525c57530bd3c939f7375311424db599a5bbf871d174c83', '{"at":"2027-01-02T06:14:59.635Z","actor":{"kind":"agent","id":"72c398c2-99d6-4410-b648-bbffdb5704cd","name":"Helper","owner":"Cleo","ownerId":"f17048ec-e34a-49de-b058-ef2cf8d24b86"},"resource":"vendors","record":"2","action":"edit","reason":"Confirmed by phone with them","kind":"proposed","input":{"city":"Milan"},"proposal":"a7435e1f-28d1-407c-98a8-cc3ad6ccc5c0"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('13', '8bb28f2b03c1d1927525c57530bd3c939f7375311424db599a5bbf871d174c83', '5765d24902c186b5fc520ee0e7fca7577e1fa6eb43a2428c5f9d98a396c747c5', '{"at":"2027-01-02T06:14:59.640Z","actor":{"kind":"human","id":"f17048ec-e34a-49de-b058-ef2cf8d24b86","name":"Cleo"},"resource":"vendors","action":"create","reason":"Confirmed by phone with them","kind":"proposed","input":{"name":"Fir","city":"Lund","iban":"••••••"},"proposal":"6a3463e7-d39a-49c1-a466-dc6c181a0c43"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('14', '5765d24902c186b5fc520ee0e7fca7577e1fa6eb43a2428c5f9d98a396c747c5', '3b9b3cc75b59ab33dc9f4d0862c1721e796a4dcac52e64018b8a789b5bf04165', '{"at":"2027-01-02T06:14:59.641Z","kind":"access_requested","actor":{"kind":"human","id":"f17048ec-e34a-49de-b058-ef2cf8d24b86","name":"Cleo"},"reason":"Confirmed by phone with them","detail":"lead, for 8 hours"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('2', '433f163dea4f4720860e87dde4f7284e80413d606b1830d54eb1d3ab1bf82d59', '3680b1348b8d089e804bccbb534f4f4013fdc6fac2c18954e5529d2a9205c9c3', '{"at":"2027-01-02T06:14:59.545Z","kind":"person_added","actor":{"kind":"app","id":"app","name":"App code"},"subject":{"id":"e9edb58a-7eec-4481-97fa-ba7bc72961b0","name":"Liv"},"changes":{"roles":{"from":[],"to":["lead"]}}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('3', '3680b1348b8d089e804bccbb534f4f4013fdc6fac2c18954e5529d2a9205c9c3', '454a900216705a6c10a4e652784333826dc4f05ca219d2581b2141a644347c32', '{"at":"2027-01-02T06:14:59.555Z","kind":"person_added","actor":{"kind":"app","id":"app","name":"App code"},"subject":{"id":"8fc07fbb-f8b2-4459-bda7-8f4593525586","name":"Ada"},"changes":{"roles":{"from":[],"to":["admin"]}}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('4', '454a900216705a6c10a4e652784333826dc4f05ca219d2581b2141a644347c32', '5599a3b1c4c374867f70e8715e30f95e07949833dc55524f2d1bdac67174f331', '{"at":"2027-01-02T06:14:59.570Z","kind":"mfa_enabled","actor":{"kind":"human","id":"f17048ec-e34a-49de-b058-ef2cf8d24b86","name":"Cleo"}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('5', '5599a3b1c4c374867f70e8715e30f95e07949833dc55524f2d1bdac67174f331', 'edb15b43babe4335c681cf3ec3aa7efb26f55255556f85d78d5a397082dea833', '{"at":"2027-01-02T06:14:59.575Z","kind":"agent_created","actor":{"kind":"human","id":"f17048ec-e34a-49de-b058-ef2cf8d24b86","name":"Cleo"},"detail":"Helper: vendors (can propose)"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('6', 'edb15b43babe4335c681cf3ec3aa7efb26f55255556f85d78d5a397082dea833', '0da965c6865940f6b9e318ee4c527b5a5f7b923c8d98f3b901e8b468c2961bba', '{"at":"2027-01-02T06:14:59.586Z","kind":"read","actor":{"kind":"human","id":"e9edb58a-7eec-4481-97fa-ba7bc72961b0","name":"Liv"},"resource":"vendors","record":"1","detail":"Saw Iban"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('7', '0da965c6865940f6b9e318ee4c527b5a5f7b923c8d98f3b901e8b468c2961bba', '73e481a6f322583e22fe8856c3b4f3fb303d13df781fedaf6ffffeb558e0b6bb', '{"at":"2027-01-02T06:14:59.597Z","actor":{"kind":"human","id":"f17048ec-e34a-49de-b058-ef2cf8d24b86","name":"Cleo"},"resource":"vendors","record":"1","action":"edit","reason":"Confirmed by phone with them","operation":"e299fb99-dda3-42d8-9587-56c60a7705ba","kind":"started","input":{"city":"Bergen"}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('8', '73e481a6f322583e22fe8856c3b4f3fb303d13df781fedaf6ffffeb558e0b6bb', '6a5358dc2f2e4f1e7a7e6199728c513d81f9f44a1fd2a94ac4fdc06aa10af15a', '{"at":"2027-01-02T06:14:59.609Z","actor":{"kind":"human","id":"f17048ec-e34a-49de-b058-ef2cf8d24b86","name":"Cleo"},"resource":"vendors","record":"1","action":"edit","reason":"Confirmed by phone with them","operation":"e299fb99-dda3-42d8-9587-56c60a7705ba","changes":{"city":{"from":"Oslo","to":"Bergen"}},"kind":"succeeded"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('9', '6a5358dc2f2e4f1e7a7e6199728c513d81f9f44a1fd2a94ac4fdc06aa10af15a', '1a04c7db51f3f1949837663989fd62cd4b66babf8f0a11d31fc46fe39b2373c9', '{"at":"2027-01-02T06:14:59.618Z","actor":{"kind":"human","id":"f17048ec-e34a-49de-b058-ef2cf8d24b86","name":"Cleo"},"resource":"vendors","action":"create","reason":"Confirmed by phone with them","kind":"proposed","input":{"name":"Elm","city":"Gent"},"proposal":"07855814-22ce-487a-a30b-a9e75d1a8e6b"}');
INSERT INTO unchained.notify_cursor ("one", "seq") OVERRIDING SYSTEM VALUE VALUES ('true', '0');
