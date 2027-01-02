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
     ADD COLUMN IF NOT EXISTS started_at timestamptz,
     ADD COLUMN IF NOT EXISTS link text;
CREATE INDEX IF NOT EXISTS proposals_recent ON unchained.proposals (created_at DESC);
CREATE INDEX IF NOT EXISTS proposals_waiting ON unchained.proposals (requester_id) WHERE status IN ('pending', 'executing');
CREATE TABLE IF NOT EXISTS unchained.calls (
     id text PRIMARY KEY, resource text NOT NULL, record text NOT NULL, slot text NOT NULL,
     action text NOT NULL, reason text NOT NULL, actor text NOT NULL, approval text,
     status text NOT NULL DEFAULT 'running', note text, attempt integer NOT NULL DEFAULT 1,
     sent text, answer text, sent_at timestamptz,
     started_at timestamptz NOT NULL DEFAULT now(), UNIQUE (resource, slot));
ALTER TABLE unchained.calls ADD COLUMN IF NOT EXISTS target text;
CREATE UNIQUE INDEX IF NOT EXISTS calls_target ON unchained.calls (target);
CREATE TABLE IF NOT EXISTS unchained.imports (
     id text PRIMARY KEY, body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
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
CREATE TABLE IF NOT EXISTS unchained.views (
     id text PRIMARY KEY, made bigint GENERATED ALWAYS AS IDENTITY, resource text NOT NULL,
     owner_id text NOT NULL REFERENCES unchained.users(id),
     name text NOT NULL, shared boolean NOT NULL, query text NOT NULL, columns text,
     created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS views_owner ON unchained.views (owner_id);
CREATE TABLE IF NOT EXISTS unchained.view_choices (
     user_id text NOT NULL REFERENCES unchained.users(id), resource text NOT NULL,
     arrangement text NOT NULL DEFAULT '[]', first text, PRIMARY KEY (user_id, resource));
-- what was in it
INSERT INTO unchained.users ("id", "email", "name", "roles", "active", "managed", "issuer", "subject") OVERRIDING SYSTEM VALUE VALUES ('11a5f547-0b5a-4224-9bf3-c5ba80a122e6', 'liv@example.com', 'Liv', '["lead"]', 'true', 'false', NULL, NULL);
INSERT INTO unchained.users ("id", "email", "name", "roles", "active", "managed", "issuer", "subject") OVERRIDING SYSTEM VALUE VALUES ('6da5826a-d075-4535-ab8a-8d74f336614b', 'ada@example.com', 'Ada', '["admin"]', 'true', 'false', NULL, NULL);
INSERT INTO unchained.users ("id", "email", "name", "roles", "active", "managed", "issuer", "subject") OVERRIDING SYSTEM VALUE VALUES ('d3ab0513-2f1d-4dac-88a5-34ee2efaafb8', 'cleo@example.com', 'Cleo', '["clerk"]', 'true', 'false', NULL, NULL);
INSERT INTO unchained.role_use ("user_id", "role", "since", "used_at") OVERRIDING SYSTEM VALUE VALUES ('11a5f547-0b5a-4224-9bf3-c5ba80a122e6', 'lead', '2027-01-02 06:15:02.051+00', '2027-01-02 06:15:02.077+00');
INSERT INTO unchained.role_use ("user_id", "role", "since", "used_at") OVERRIDING SYSTEM VALUE VALUES ('6da5826a-d075-4535-ab8a-8d74f336614b', 'admin', '2027-01-02 06:15:02.054+00', NULL);
INSERT INTO unchained.role_use ("user_id", "role", "since", "used_at") OVERRIDING SYSTEM VALUE VALUES ('d3ab0513-2f1d-4dac-88a5-34ee2efaafb8', 'clerk', '2027-01-02 06:15:02.047+00', '2027-01-02 06:15:02.069+00');
INSERT INTO unchained.access_requests ("id", "user_id", "role", "reason", "hours", "status", "decided_by", "note", "created_at", "decided_at") OVERRIDING SYSTEM VALUE VALUES ('fb3f8ed9-a73b-4db6-8da1-6f9b215d0790', 'd3ab0513-2f1d-4dac-88a5-34ee2efaafb8', 'lead', 'Confirmed by phone with them', '8', 'pending', NULL, NULL, '2027-01-02 06:15:02.12+00', NULL);
INSERT INTO unchained.mfa ("user_id", "secret", "pending", "last_step", "failed", "locked_until") OVERRIDING SYSTEM VALUE VALUES ('d3ab0513-2f1d-4dac-88a5-34ee2efaafb8', 'v1.YLVB9_bTn5M6Y6GMty7CghCtY5VrB1LMRxCQ9WKkq4cbKrqQrV9u0NqqSOjQ-6z5wQj2-Rc24HDVhKJk', NULL, '59962350', '0', NULL);
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('d3ab0513-2f1d-4dac-88a5-34ee2efaafb8', '0b210dd599b3b45096e580aea101c97c53487adaf6b00c7333389b48c73f6fb8');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('d3ab0513-2f1d-4dac-88a5-34ee2efaafb8', '0d1af89f1d10ae26de6cd57956da001b7addc78ff5542f36a9b8879316145e77');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('d3ab0513-2f1d-4dac-88a5-34ee2efaafb8', '349f1647abfc28b5a7ce6eb301fa5f72adf358c4ba849539a831b09fd4c7b8c5');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('d3ab0513-2f1d-4dac-88a5-34ee2efaafb8', '48a8ec5403f3c47a8d2b97c1e36916153c6d219c9cfd6e7eb17402fb609249be');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('d3ab0513-2f1d-4dac-88a5-34ee2efaafb8', '657a75641062738dbcd8635fd31d7c37e04fc7084f530248aff728bb699b9d6d');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('d3ab0513-2f1d-4dac-88a5-34ee2efaafb8', '658db3485739c1e77dd553bd3e83176807ddb0d6980bbdc6e464e7f22ce43bdc');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('d3ab0513-2f1d-4dac-88a5-34ee2efaafb8', 'acbc75e120f89c34d01c87f1bee2d828ed56a9fb1241e602011f51936d866e6d');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('d3ab0513-2f1d-4dac-88a5-34ee2efaafb8', 'b7266347fb106db95e73f36b2e16ce80e6c059dba84457895f5eb01abd65a033');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('d3ab0513-2f1d-4dac-88a5-34ee2efaafb8', 'b998ea89f988e4ffaf3406273849221aebc49526ce7af5fe3fd10f0d8ad6789b');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('d3ab0513-2f1d-4dac-88a5-34ee2efaafb8', 'fe0a62c62898efb5c416a3609f4f171ed9f00443ac3c84908d7fba496140fa4c');
INSERT INTO unchained.sessions ("token_hash", "user_id", "expires_at", "id", "device", "mfa", "created_at", "seen_at", "idle_at") OVERRIDING SYSTEM VALUE VALUES ('93285b0012c42ae0a7aecc11fe8f7ec12f409affed87640ef17120b682942998', 'd3ab0513-2f1d-4dac-88a5-34ee2efaafb8', '2086-12-18 06:15:02.068+00', '71001990-0cf5-4f27-8afa-3d3e99dc5fbc', 'Firefox on Linux', 'false', '2027-01-02 06:15:02.068+00', '2027-01-02 06:15:02.068+00', '2086-12-18 06:15:02.068+00');
INSERT INTO unchained.agents ("id", "token_hash", "name", "owner_id", "resources", "can_propose", "created_at", "expires_at", "revoked_at", "client_id", "client_site", "last_used_at", "mfa") OVERRIDING SYSTEM VALUE VALUES ('45e3eabb-7552-41e9-a4b0-cba71af0e97d', '83688576c8780c48b8ce3e68a2b32fdd69c77eba6ae58b396da557a9bd596178', 'Helper', 'd3ab0513-2f1d-4dac-88a5-34ee2efaafb8', '["vendors"]', 'true', '2027-01-02 06:15:02.07+00', '2086-12-18 06:15:02.07+00', NULL, NULL, NULL, '2027-01-02 06:15:02.073+00', 'false');
INSERT INTO unchained.proposals ("id", "resource", "record", "title", "action", "input", "reason", "version", "requester_id", "agent_id", "status", "decided_by", "note", "created_at", "decided_by_id", "peer", "fingerprint", "started_at", "link") OVERRIDING SYSTEM VALUE VALUES ('1a93c288-9dbd-4eb1-85ef-2a3d74123b2f', 'vendors', NULL, '1 new', 'import', 'v1.97VOjfNX5dr2bwMM2oJd4S5Dd5Lc8FCd02d4TfOomt_eyPsczH301XTJvwCHCpXWb4BwFN1_WEQFmxue1rDXc8AdkLebTnnhOp6FMGUjE-isEbHsCAFzHcHjKmWUdK-OJymP4wGi-8iFaDuEpXrFhu_n5L7N05KxVxuhh_xwySC2R_i73JQp7BtmGqUVP63ok8NCIo9pDmRyNJ--n2dzZiXlBHgfZMFgS9ZqE_VW6ney8Yzg-8LFAl96U2ScNu5rdw_TeCoEdwUdyxcaqZaXAgjUlpn-kmD195vTj4JMNdVpYmWcECAn7V22CmTUxEX04dBfs0yi_oFgFDvlHu1tkAmtTDsyWffgJ0lqk81AUejIO852sNW_hJ1pVtvNIzi2S8MComP9HfpOdlqm3XD1_K5sTt0RnQ1bvayD-tgog9liV0gtMVb4AS8Bfyyy-qfYj8xMLmgs9hr0Wu2Kf-Fhot4buOg', 'Confirmed by phone with them', NULL, 'd3ab0513-2f1d-4dac-88a5-34ee2efaafb8', NULL, 'pending', NULL, NULL, '2027-01-02 06:15:02.124+00', NULL, 'true', '130237d98272e7aff30520bc88a8f3b805c1ba0e8bc63c6bbf269d683b0f8e47', NULL, NULL);
INSERT INTO unchained.proposals ("id", "resource", "record", "title", "action", "input", "reason", "version", "requester_id", "agent_id", "status", "decided_by", "note", "created_at", "decided_by_id", "peer", "fingerprint", "started_at", "link") OVERRIDING SYSTEM VALUE VALUES ('50db40c2-69dc-4c9c-8c46-1e2caf5439cf', 'vendors', NULL, 'Elm', 'create', 'v1.TM7tqpFWp7gwYV-UZ3DJPelhiOk423lvPa79FQ7HCuOxtukue0NGAU1jYjSdaZd5AAmD9Hn3l6s', 'Confirmed by phone with them', NULL, 'd3ab0513-2f1d-4dac-88a5-34ee2efaafb8', NULL, 'rejected', 'Liv', 'We have this one already', '2027-01-02 06:15:02.096+00', '11a5f547-0b5a-4224-9bf3-c5ba80a122e6', 'true', '3e620fd1756aaaee2b36938bc642a6915e3fdf327fc32c8dd7e635708015b556', NULL, NULL);
INSERT INTO unchained.proposals ("id", "resource", "record", "title", "action", "input", "reason", "version", "requester_id", "agent_id", "status", "decided_by", "note", "created_at", "decided_by_id", "peer", "fingerprint", "started_at", "link") OVERRIDING SYSTEM VALUE VALUES ('6133cb8d-0405-47f0-983c-b4170ee0f279', 'vendors', '2', 'Birch', 'edit', 'v1.pkWmCDyBHluwSM_Zm4C4GXbwIiiPGY99tYCwE24-51TSVQ3p_Ya1Rmf-vmc', 'Confirmed by phone with them', 'add310b12c2a3126409f812d8e111def01247b519aa1d3c402b952a143505088', 'd3ab0513-2f1d-4dac-88a5-34ee2efaafb8', '45e3eabb-7552-41e9-a4b0-cba71af0e97d', 'pending', NULL, NULL, '2027-01-02 06:15:02.113+00', NULL, 'false', 'cfcab1f602d4972239a3a15301059209e6689230847e34c79f0babc64bc5ad6b', NULL, NULL);
INSERT INTO unchained.proposals ("id", "resource", "record", "title", "action", "input", "reason", "version", "requester_id", "agent_id", "status", "decided_by", "note", "created_at", "decided_by_id", "peer", "fingerprint", "started_at", "link") OVERRIDING SYSTEM VALUE VALUES ('f77ec669-39bc-4ebf-8ab6-1e6a954a0d63', 'vendors', NULL, 'Fir', 'create', 'v1.ZYtP8I-X9TC7gETk_90s8rkKOhGwfM-gDZlKTUQo2p3i5vCAeHyEcfpX11imwjsimcx7vFy4OdRwKO7hn8u4dtFKBqgrcg', 'Confirmed by phone with them', NULL, 'd3ab0513-2f1d-4dac-88a5-34ee2efaafb8', NULL, 'pending', NULL, NULL, '2027-01-02 06:15:02.117+00', NULL, 'true', 'a6653aec862a9d092367536081af7dfe17e6bc46cba2521c7d9d3df9091dd9d0', NULL, NULL);
INSERT INTO unchained.calls ("id", "resource", "record", "slot", "action", "reason", "actor", "approval", "status", "note", "attempt", "sent", "answer", "sent_at", "started_at", "target") OVERRIDING SYSTEM VALUE VALUES ('bac14e85-253b-4747-9dc0-3555168f8160', 'vendors', '3', '3', 'pay', 'Confirmed by phone with them', '{"kind":"human","id":"d3ab0513-2f1d-4dac-88a5-34ee2efaafb8","name":"Cleo"}', NULL, 'unknown', 'Something went wrong during the call. It may or may not have been done.', '1', 'v1.w4_RklKI4JcQ1Ayrm9oZgOfTOL3tlrF2IONPVBgrZIjozlKRXFUtwOFnTDKmyZg0EFzBPJE5084m2qDv0xkWi4uN7Nl4sqvKwGL16TLWBfdKerPvpJAbekVjKRrg1gC86-S8An5BLX5z4ANSlorLno4U2T9pHNwjFq3j6Brk3uPFXbV1dqypPehYlkw501s8ZsVtQkJ7m2EmTI0t8CD8nPGoIYtTva7UT3HIJlGZyQnYCnXq_8-SWLk7xEKySexze5769AZGUzLDqEzTwElomOMqGJ_6m41eM77u3AvAgB4vWNEgZF6hdnbG6KXs6s8NX23g_y8-Yj7sTJ8nyaQOFMnzSR9k_4QQjmNaiMqh8aoFaMwnTfkHJph4Yy2mIwUIFaYxKmhjwdD0JcA', NULL, '2027-01-02 06:15:02.143+00', '2027-01-02 06:15:02.144+00', 'bfa6dd41ce10c15032d1dc157c6f4543c352ade683a16b8d415dd4028aa586c1');
INSERT INTO unchained.imports ("id", "body", "created_at") OVERRIDING SYSTEM VALUE VALUES ('1a93c288-9dbd-4eb1-85ef-2a3d74123b2f', 'v1.TFU8CBtzMNJWM9mpVpe-4muwfzU-ZtYan25KLBypvgXFbBwdmPiAehPgmW-rxgW8yTsgwXGVmLjO7_EyyXodsngjKSBkWeC5rAqdnMEg-DedREaCmVBZCRWdIMad3Cnbo-UoXvG7hV9k', '2027-01-02 06:15:02.124+00');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('1', 'genesis', 'c6d2d2bb8c340c99e0504467b8d8d49709f4d50d544f93c78e943f8cfb53ec37', '{"at":"2027-01-02T06:15:02.049Z","kind":"person_added","actor":{"kind":"app","id":"app","name":"App code"},"subject":{"id":"d3ab0513-2f1d-4dac-88a5-34ee2efaafb8","name":"Cleo"},"changes":{"roles":{"from":[],"to":["clerk"]}}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('10', '05172f805deff9e664212469fb3f014f5ff2c79720f81ed0be04df5ea51abe5e', '8faf843adc9484e0efc3c1eecba24a6f227fa3a8ca996b37a5cc5ecd5560e932', '{"at":"2027-01-02T06:15:02.108Z","actor":{"kind":"human","id":"11a5f547-0b5a-4224-9bf3-c5ba80a122e6","name":"Liv"},"resource":"vendors","action":"create","proposal":"50db40c2-69dc-4c9c-8c46-1e2caf5439cf","reason":"We have this one already","kind":"rejected"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('11', '8faf843adc9484e0efc3c1eecba24a6f227fa3a8ca996b37a5cc5ecd5560e932', '929e9ad0d56cc960b12da7d8c0c77181eb39670784c9c34e0b07f68a8334f644', '{"at":"2027-01-02T06:15:02.110Z","kind":"read","actor":{"kind":"human","id":"11a5f547-0b5a-4224-9bf3-c5ba80a122e6","name":"Liv"},"resource":"vendors","record":"2","detail":"Saw IBAN"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('12', '929e9ad0d56cc960b12da7d8c0c77181eb39670784c9c34e0b07f68a8334f644', '49597ca13f423b9a3af0bc1f0b7414d35c07e619e2f8d71e52b371932060c601', '{"at":"2027-01-02T06:15:02.117Z","actor":{"kind":"agent","id":"45e3eabb-7552-41e9-a4b0-cba71af0e97d","name":"Helper","owner":"Cleo","ownerId":"d3ab0513-2f1d-4dac-88a5-34ee2efaafb8"},"resource":"vendors","record":"2","action":"edit","reason":"Confirmed by phone with them","kind":"proposed","input":{"city":"Milan"},"proposal":"6133cb8d-0405-47f0-983c-b4170ee0f279"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('13', '49597ca13f423b9a3af0bc1f0b7414d35c07e619e2f8d71e52b371932060c601', 'afc15c11c2fd0d401b643fe5ca82e8ce6ac03023a21bcc4a4ea60545fa97f641', '{"at":"2027-01-02T06:15:02.119Z","actor":{"kind":"human","id":"d3ab0513-2f1d-4dac-88a5-34ee2efaafb8","name":"Cleo"},"resource":"vendors","action":"create","reason":"Confirmed by phone with them","kind":"proposed","input":{"name":"Fir","city":"Lund","iban":"••••••"},"proposal":"f77ec669-39bc-4ebf-8ab6-1e6a954a0d63"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('14', 'afc15c11c2fd0d401b643fe5ca82e8ce6ac03023a21bcc4a4ea60545fa97f641', '1633f67d33adf194da6e772455674df5b72c8463839590ae9c7e7ca7a48d8f63', '{"at":"2027-01-02T06:15:02.122Z","kind":"access_requested","actor":{"kind":"human","id":"d3ab0513-2f1d-4dac-88a5-34ee2efaafb8","name":"Cleo"},"reason":"Confirmed by phone with them","detail":"lead, for 8 hours"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('15', '1633f67d33adf194da6e772455674df5b72c8463839590ae9c7e7ca7a48d8f63', 'b2855cac5fdee57dc30c73bf60a6ff38fd18d96636f30b831ee712a65861fc2f', '{"at":"2027-01-02T06:15:02.128Z","actor":{"kind":"human","id":"d3ab0513-2f1d-4dac-88a5-34ee2efaafb8","name":"Cleo"},"resource":"vendors","action":"import","reason":"Confirmed by phone with them","kind":"proposed","input":{"file":"vendors.csv","mode":"create","match":null,"columns":["name","city"],"create":1,"update":0},"proposal":"1a93c288-9dbd-4eb1-85ef-2a3d74123b2f"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('16', 'b2855cac5fdee57dc30c73bf60a6ff38fd18d96636f30b831ee712a65861fc2f', 'fe726f33e72133848dc9a86928faa4a5a27b79e72824a92efd5c6c71f92addec', '{"at":"2027-01-02T06:15:02.132Z","kind":"read","actor":{"kind":"human","id":"11a5f547-0b5a-4224-9bf3-c5ba80a122e6","name":"Liv"},"resource":"vendors","record":"3","detail":"Saw IBAN"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('17', 'fe726f33e72133848dc9a86928faa4a5a27b79e72824a92efd5c6c71f92addec', '25e591445751e4a1b855c01e178e49b376674f60421fb22be67f4dc601b829dc', '{"at":"2027-01-02T06:15:02.139Z","actor":{"kind":"human","id":"d3ab0513-2f1d-4dac-88a5-34ee2efaafb8","name":"Cleo"},"resource":"vendors","record":"3","action":"pay","reason":"Confirmed by phone with them","operation":"bac14e85-253b-4747-9dc0-3555168f8160","kind":"started","input":{"note":"March"}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('18', '25e591445751e4a1b855c01e178e49b376674f60421fb22be67f4dc601b829dc', '6f27ae746b3d1152985e6273d3b90887aa04703b26e33d6dadaa53f1bec5bfef', '{"at":"2027-01-02T06:15:02.148Z","actor":{"kind":"human","id":"d3ab0513-2f1d-4dac-88a5-34ee2efaafb8","name":"Cleo"},"resource":"vendors","record":"3","action":"pay","reason":"Confirmed by phone with them","operation":"bac14e85-253b-4747-9dc0-3555168f8160","kind":"unknown","detail":"Something went wrong during the call. It may or may not have been done."}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('2', 'c6d2d2bb8c340c99e0504467b8d8d49709f4d50d544f93c78e943f8cfb53ec37', 'b7a80c957aa615e2a8f85402174d7b59de13a7ad4e919b4dcab2eb9a24f5798f', '{"at":"2027-01-02T06:15:02.053Z","kind":"person_added","actor":{"kind":"app","id":"app","name":"App code"},"subject":{"id":"11a5f547-0b5a-4224-9bf3-c5ba80a122e6","name":"Liv"},"changes":{"roles":{"from":[],"to":["lead"]}}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('3', 'b7a80c957aa615e2a8f85402174d7b59de13a7ad4e919b4dcab2eb9a24f5798f', '2c3fe65ea64290672b9af273713ac523179842b300460c44371eea41482a1737', '{"at":"2027-01-02T06:15:02.055Z","kind":"person_added","actor":{"kind":"app","id":"app","name":"App code"},"subject":{"id":"6da5826a-d075-4535-ab8a-8d74f336614b","name":"Ada"},"changes":{"roles":{"from":[],"to":["admin"]}}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('4', '2c3fe65ea64290672b9af273713ac523179842b300460c44371eea41482a1737', 'dafb507384d6a418b0ab3f37b9af302ff28576f138761cc32578731fee8e558f', '{"at":"2027-01-02T06:15:02.067Z","kind":"mfa_enabled","actor":{"kind":"human","id":"d3ab0513-2f1d-4dac-88a5-34ee2efaafb8","name":"Cleo"}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('5', 'dafb507384d6a418b0ab3f37b9af302ff28576f138761cc32578731fee8e558f', '834467ff968259a9a3a7b6bc2b72d97e035a29b5abab10877b0ab329627cf5b7', '{"at":"2027-01-02T06:15:02.071Z","kind":"agent_created","actor":{"kind":"human","id":"d3ab0513-2f1d-4dac-88a5-34ee2efaafb8","name":"Cleo"},"detail":"Helper: vendors (can propose)"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('6', '834467ff968259a9a3a7b6bc2b72d97e035a29b5abab10877b0ab329627cf5b7', 'd35f5f3adbb5ae7304bf096e8fcddac6e3535f86a731e803c223ec8b1a2e6051', '{"at":"2027-01-02T06:15:02.078Z","kind":"read","actor":{"kind":"human","id":"11a5f547-0b5a-4224-9bf3-c5ba80a122e6","name":"Liv"},"resource":"vendors","record":"1","detail":"Saw IBAN"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('7', 'd35f5f3adbb5ae7304bf096e8fcddac6e3535f86a731e803c223ec8b1a2e6051', 'ed382a1b16eeb7817068441d64a1c088c52793b2d257d6dfbd4d7f8edc6d0b19', '{"at":"2027-01-02T06:15:02.086Z","actor":{"kind":"human","id":"d3ab0513-2f1d-4dac-88a5-34ee2efaafb8","name":"Cleo"},"resource":"vendors","record":"1","action":"edit","reason":"Confirmed by phone with them","operation":"59b283fd-a154-4afd-a827-4240b1ac77c8","kind":"started","input":{"city":"Bergen"}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('8', 'ed382a1b16eeb7817068441d64a1c088c52793b2d257d6dfbd4d7f8edc6d0b19', '2e26d0ce1129c776120e35e64aad4424974c0e268c892a1c97705bf3255880fc', '{"at":"2027-01-02T06:15:02.094Z","actor":{"kind":"human","id":"d3ab0513-2f1d-4dac-88a5-34ee2efaafb8","name":"Cleo"},"resource":"vendors","record":"1","action":"edit","reason":"Confirmed by phone with them","operation":"59b283fd-a154-4afd-a827-4240b1ac77c8","changes":{"city":{"from":"Oslo","to":"Bergen"}},"kind":"succeeded"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('9', '2e26d0ce1129c776120e35e64aad4424974c0e268c892a1c97705bf3255880fc', '05172f805deff9e664212469fb3f014f5ff2c79720f81ed0be04df5ea51abe5e', '{"at":"2027-01-02T06:15:02.101Z","actor":{"kind":"human","id":"d3ab0513-2f1d-4dac-88a5-34ee2efaafb8","name":"Cleo"},"resource":"vendors","action":"create","reason":"Confirmed by phone with them","kind":"proposed","input":{"name":"Elm","city":"Gent"},"proposal":"50db40c2-69dc-4c9c-8c46-1e2caf5439cf"}');
INSERT INTO unchained.notify_cursor ("one", "seq") OVERRIDING SYSTEM VALUE VALUES ('true', '0');
INSERT INTO unchained.views ("id", "made", "resource", "owner_id", "name", "shared", "query", "columns", "created_at") OVERRIDING SYSTEM VALUE VALUES ('3404071b-27ca-4cab-a668-67a4c9fc36c3', '1', 'vendors', 'd3ab0513-2f1d-4dac-88a5-34ee2efaafb8', 'In Porto', 'true', 'f.city=Porto', NULL, '2027-01-02 06:15:02.151+00');
SELECT setval(pg_get_serial_sequence('unchained.views', 'made'), max(made)) FROM unchained.views;
