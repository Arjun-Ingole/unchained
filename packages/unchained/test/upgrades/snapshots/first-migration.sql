CREATE SCHEMA IF NOT EXISTS unchained;
CREATE TABLE IF NOT EXISTS unchained.migrations (
        place integer GENERATED ALWAYS AS IDENTITY, name text PRIMARY KEY, version text NOT NULL,
        at timestamptz NOT NULL DEFAULT now());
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
INSERT INTO unchained.migrations ("place", "name", "version", "at") OVERRIDING SYSTEM VALUE VALUES ('1', 'first', '0.0.0', '2027-01-02 06:15:04.67+00');
SELECT setval(pg_get_serial_sequence('unchained.migrations', 'place'), max(place)) FROM unchained.migrations;
INSERT INTO unchained.users ("id", "email", "name", "roles", "active", "managed", "issuer", "subject") OVERRIDING SYSTEM VALUE VALUES ('1aabf584-d90f-4df8-8312-2f6500d9892e', 'cleo@example.com', 'Cleo', '["clerk"]', 'true', 'false', NULL, NULL);
INSERT INTO unchained.users ("id", "email", "name", "roles", "active", "managed", "issuer", "subject") OVERRIDING SYSTEM VALUE VALUES ('1dafcf20-53f4-4eca-83d7-d17f59615ec3', 'liv@example.com', 'Liv', '["lead"]', 'true', 'false', NULL, NULL);
INSERT INTO unchained.users ("id", "email", "name", "roles", "active", "managed", "issuer", "subject") OVERRIDING SYSTEM VALUE VALUES ('d5cdf0f5-5d20-4e85-8ce7-072954c10f68', 'ada@example.com', 'Ada', '["admin"]', 'true', 'false', NULL, NULL);
INSERT INTO unchained.role_use ("user_id", "role", "since", "used_at") OVERRIDING SYSTEM VALUE VALUES ('1aabf584-d90f-4df8-8312-2f6500d9892e', 'clerk', '2027-01-02 06:15:04.764+00', '2027-01-02 06:15:04.808+00');
INSERT INTO unchained.role_use ("user_id", "role", "since", "used_at") OVERRIDING SYSTEM VALUE VALUES ('1dafcf20-53f4-4eca-83d7-d17f59615ec3', 'lead', '2027-01-02 06:15:04.775+00', '2027-01-02 06:15:04.821+00');
INSERT INTO unchained.role_use ("user_id", "role", "since", "used_at") OVERRIDING SYSTEM VALUE VALUES ('d5cdf0f5-5d20-4e85-8ce7-072954c10f68', 'admin', '2027-01-02 06:15:04.781+00', NULL);
INSERT INTO unchained.access_requests ("id", "user_id", "role", "reason", "hours", "status", "decided_by", "note", "created_at", "decided_at") OVERRIDING SYSTEM VALUE VALUES ('51803f9a-c26d-424a-a088-3d0525845391', '1aabf584-d90f-4df8-8312-2f6500d9892e', 'lead', 'Confirmed by phone with them', '8', 'pending', NULL, NULL, '2027-01-02 06:15:04.921+00', NULL);
INSERT INTO unchained.mfa ("user_id", "secret", "pending", "last_step", "failed", "locked_until") OVERRIDING SYSTEM VALUE VALUES ('1aabf584-d90f-4df8-8312-2f6500d9892e', 'v1.hBZJVpNWrt0VfYVtPGU2hvPN9MuBLqPbx-2NjG9fhbv5qo-W9xXYz1em01y40gdDFPeHm2XiD9HR5Ase', NULL, '59962350', '0', NULL);
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('1aabf584-d90f-4df8-8312-2f6500d9892e', '0e496b3ec822116d19e8b66e2a86a5efe549738390aa3fd74186fee8a1f3755c');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('1aabf584-d90f-4df8-8312-2f6500d9892e', '19b4010a41873189af8a03aa8209e11128f260cc4d4f9e18cbc2fc17678773b7');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('1aabf584-d90f-4df8-8312-2f6500d9892e', '35bfd6d560b82b85e365abaf62c7c969b538ad117798a684ab9fa53d3de5e00e');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('1aabf584-d90f-4df8-8312-2f6500d9892e', '3f905eb4e82837d5ebac001adbcc5f8fcaf970423ac152e01485ecb0a32b9160');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('1aabf584-d90f-4df8-8312-2f6500d9892e', '4fd87d0de6d00c14e9cf208118ba91eb7042aa6bd6deb1828fb0feea2c46efc2');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('1aabf584-d90f-4df8-8312-2f6500d9892e', '66ea4e4e2fed6be686fe7927d1402ed6d27786af30edbc40bfa3e30045631a15');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('1aabf584-d90f-4df8-8312-2f6500d9892e', 'a03f105eed5b7ddcb4e90ca78d0dd5ff2943c3706ac21ab2018c441c8eeb326c');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('1aabf584-d90f-4df8-8312-2f6500d9892e', 'cad2abd0454908c2a38b363383b0f7a449a417e4694ff144ae70a0e8d3e4d61e');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('1aabf584-d90f-4df8-8312-2f6500d9892e', 'dc51754bce0be3b3065ecb0d7ed67d3c0423425905a0213bdc21d296eeb84309');
INSERT INTO unchained.mfa_recovery ("user_id", "code_hash") OVERRIDING SYSTEM VALUE VALUES ('1aabf584-d90f-4df8-8312-2f6500d9892e', 'f0ecb75fb4e7ed644b2806f4ea9d58867b3dfb50bdc88c5ad36730a2cb05ed71');
INSERT INTO unchained.sessions ("token_hash", "user_id", "expires_at", "id", "device", "mfa", "created_at", "seen_at", "idle_at") OVERRIDING SYSTEM VALUE VALUES ('037d1cedfc712231b22266d59c06a4cb589f1a255a4f9708bdec29ae42d7fd05', '1aabf584-d90f-4df8-8312-2f6500d9892e', '2086-12-18 06:15:04.804+00', '3d4b6448-5052-4117-adb7-388f6df815cb', 'Firefox on Linux', 'false', '2027-01-02 06:15:04.804+00', '2027-01-02 06:15:04.804+00', '2086-12-18 06:15:04.804+00');
INSERT INTO unchained.agents ("id", "token_hash", "name", "owner_id", "resources", "can_propose", "created_at", "expires_at", "revoked_at", "client_id", "client_site", "last_used_at", "mfa") OVERRIDING SYSTEM VALUE VALUES ('230c41d9-0961-4f26-b729-4bc5f91ff0f6', 'db15da7dd1ceca5e4ad8900c91e75290cb5e4ab8c6df761d1ae67d6d09e84a2e', 'Helper', '1aabf584-d90f-4df8-8312-2f6500d9892e', '["vendors"]', 'true', '2027-01-02 06:15:04.808+00', '2086-12-18 06:15:04.809+00', NULL, NULL, NULL, '2027-01-02 06:15:04.813+00', 'false');
INSERT INTO unchained.proposals ("id", "resource", "record", "title", "action", "input", "reason", "version", "requester_id", "agent_id", "status", "decided_by", "note", "created_at", "decided_by_id", "peer", "fingerprint", "started_at", "link") OVERRIDING SYSTEM VALUE VALUES ('1562a4be-3244-4b51-abf9-9fd34281f707', 'vendors', '2', 'Birch', 'edit', 'v1.1gMG73monKQA-B59i1sgkRuH9faD0w-3hdCzDGRa3SrfWDetLbeScnCQ7Uk', 'Confirmed by phone with them', 'add310b12c2a3126409f812d8e111def01247b519aa1d3c402b952a143505088', '1aabf584-d90f-4df8-8312-2f6500d9892e', '230c41d9-0961-4f26-b729-4bc5f91ff0f6', 'pending', NULL, NULL, '2027-01-02 06:15:04.897+00', NULL, 'false', '2736bf72533cf272ce5d21d1e0074357d57808aa37757d257e310a405fbe88ce', NULL, NULL);
INSERT INTO unchained.proposals ("id", "resource", "record", "title", "action", "input", "reason", "version", "requester_id", "agent_id", "status", "decided_by", "note", "created_at", "decided_by_id", "peer", "fingerprint", "started_at", "link") OVERRIDING SYSTEM VALUE VALUES ('3cae03ca-13e6-4f9c-87c0-1e6c9a315d2d', 'vendors', NULL, '1 new', 'import', 'v1.31aJSNhLGptUakRF5vz4SICNXtD-NraOsb-p1fZXRYqa7bOj-xco8P1nDKVuJkgpgXbgltk641nBX-uBb0NV_vzPNX83bmgdBI6m0_tY8MrXB3CDRSmbVI_JYQDCnpveUpclxQRkDt3Q7FMIL7la6C0Bk16xIfKTlMoFdzgLU1AAf9b2AU5ca4H0NHllywdXpJZCdRhahEsxzd0wfJq_m8jW3Noo82LXGqa0pvmlkbPk5NcoRgSFdInPFMerU8IQLtA_eR44x2yspRrRS1u_efepXWcVSTPsxRej2XB25wplM6SW49j4-4mEjT-O8yC3lP-Xlv6H2EJswQEPgdkA7PgXLBQvwl5-XI5HqOuMiAMxSsvyh5kZPPGNV9ebUswMHioCT6bYSYkUDzVIDaQyM98-Uk7ycLk4x3mAdOJY9n0EmwCfcwCVW4_x4PS3dfcIp1oW8iWV39k6MZihWNRsgtlsgNE', 'Confirmed by phone with them', NULL, '1aabf584-d90f-4df8-8312-2f6500d9892e', NULL, 'pending', NULL, NULL, '2027-01-02 06:15:04.932+00', NULL, 'true', '5b50139dea1b7f0f330db82e5e7fc3f3e561e72a544264cfa3b1c3386cec9f42', NULL, NULL);
INSERT INTO unchained.proposals ("id", "resource", "record", "title", "action", "input", "reason", "version", "requester_id", "agent_id", "status", "decided_by", "note", "created_at", "decided_by_id", "peer", "fingerprint", "started_at", "link") OVERRIDING SYSTEM VALUE VALUES ('89a0dc3c-f05b-46b9-b63a-f8588f9f8515', 'vendors', NULL, 'Elm', 'create', 'v1.kr_m6KA6D-NUW4-S9D4pZIN2dHQNkEZG9fSvrSBoG1MhBpTf8DLSkG1h7jWQwcxl_7IbSQD88QE', 'Confirmed by phone with them', NULL, '1aabf584-d90f-4df8-8312-2f6500d9892e', NULL, 'rejected', 'Liv', 'We have this one already', '2027-01-02 06:15:04.862+00', '1dafcf20-53f4-4eca-83d7-d17f59615ec3', 'true', 'f81135258c4e8d1ff216d5b26e10448ae90d696981053b1e1a30f937fe8151df', NULL, NULL);
INSERT INTO unchained.proposals ("id", "resource", "record", "title", "action", "input", "reason", "version", "requester_id", "agent_id", "status", "decided_by", "note", "created_at", "decided_by_id", "peer", "fingerprint", "started_at", "link") OVERRIDING SYSTEM VALUE VALUES ('f36e36d5-f61b-4123-9fe6-f309a8b253c3', 'vendors', NULL, 'Fir', 'create', 'v1.xNd5Nrn5J74ePPWkn3pkcSAHyOwR_6JP80JFgp3cyiugLwVsPc0gAAgCWS6PFZEOfywfXlLGYHWznv6Zf10X4a9b72X0RQ', 'Confirmed by phone with them', NULL, '1aabf584-d90f-4df8-8312-2f6500d9892e', NULL, 'pending', NULL, NULL, '2027-01-02 06:15:04.912+00', NULL, 'true', 'c8ef83272b7cb22d34fc67cde5db4d2800d8b7bab529f2009771e51f0b5b1b3c', NULL, NULL);
INSERT INTO unchained.calls ("id", "resource", "record", "slot", "action", "reason", "actor", "approval", "status", "note", "attempt", "sent", "answer", "sent_at", "started_at", "target") OVERRIDING SYSTEM VALUE VALUES ('2804ace6-df74-4059-9ab0-aa9e84dcad5f', 'vendors', '3', '3', 'pay', 'Confirmed by phone with them', '{"kind":"human","id":"1aabf584-d90f-4df8-8312-2f6500d9892e","name":"Cleo"}', NULL, 'unknown', 'Something went wrong during the call. It may or may not have been done.', '1', 'v1.TlNPTDFQpdTG-duUdaSJXHm850kfsOaB94LEolbPz2eOAwmZMszfipyl0KHnyJ32i3NU37keLx82KMUuZ6tUf-q3urka-UAfEu3XrW-CBN3T7e079PqePQSm4v-Fu_YkhWUdQ1fXsBWNH1ZP-9M-GvzFbqU_jLzPxQZ3aUp0c9aGTGIPB1idwPiwaa5vuDPJ_JvXIXfIi51N15gURLQ1bUJurOkcXOxnj5naqbHm76pLu9JqUl2bW30wXedRE4Ufn-51BskJEJv2M1Sld9K25qqEzeoIQCmoR0l305OW6uvr0frrnsz5CogteKCy9yO2FwdEExFB9464G9322f0iz3iet-vu9k0s-i0RVlXDDAouxANiU_5UziE_BVqePd8mgcrF_5u08ifAXjA', NULL, '2027-01-02 06:15:04.957+00', '2027-01-02 06:15:04.969+00', 'bfa6dd41ce10c15032d1dc157c6f4543c352ade683a16b8d415dd4028aa586c1');
INSERT INTO unchained.imports ("id", "body", "created_at") OVERRIDING SYSTEM VALUE VALUES ('3cae03ca-13e6-4f9c-87c0-1e6c9a315d2d', 'v1.QgP4sKnvlIOGn03R0k-Dlfl29P8Id_xJKq6Krj9F5_mGyr6O4Sq2I-nf_ZTH1FBX9VPORf_2bBd7FK1egoLozkgtY1lCYLwGjKYUB7PrjNJTXXqYT5DncTlXBLDfapGy-gYxM0h17xzf', '2027-01-02 06:15:04.932+00');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('1', 'genesis', 'a0280469d8d8dbc1388de01cafc34a4cfd3d776686ba01da81e33c6a9f266a10', '{"at":"2027-01-02T06:15:04.771Z","kind":"person_added","actor":{"kind":"app","id":"app","name":"App code"},"subject":{"id":"1aabf584-d90f-4df8-8312-2f6500d9892e","name":"Cleo"},"changes":{"roles":{"from":[],"to":["clerk"]}}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('10', '078aa1dad56e37662d0aa8f8bc90593d79ac2bbff2cdb197f7fb5459f57a25d2', 'ae158d92a4f0561f64c66e982813cb0903c3ac0bf062af038ebe84184275427b', '{"at":"2027-01-02T06:15:04.885Z","actor":{"kind":"human","id":"1dafcf20-53f4-4eca-83d7-d17f59615ec3","name":"Liv"},"resource":"vendors","action":"create","proposal":"89a0dc3c-f05b-46b9-b63a-f8588f9f8515","reason":"We have this one already","kind":"rejected"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('11', 'ae158d92a4f0561f64c66e982813cb0903c3ac0bf062af038ebe84184275427b', '25d3f4ce204f102abade5161655bb0a6d06315393d71153eff55ee7094de2585', '{"at":"2027-01-02T06:15:04.892Z","kind":"read","actor":{"kind":"human","id":"1dafcf20-53f4-4eca-83d7-d17f59615ec3","name":"Liv"},"resource":"vendors","record":"2","detail":"Saw IBAN"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('12', '25d3f4ce204f102abade5161655bb0a6d06315393d71153eff55ee7094de2585', '9d8fd081a074f46342c7e9ff127c0105689a66e7240a58dd8e7cbd7d87387635', '{"at":"2027-01-02T06:15:04.904Z","actor":{"kind":"agent","id":"230c41d9-0961-4f26-b729-4bc5f91ff0f6","name":"Helper","owner":"Cleo","ownerId":"1aabf584-d90f-4df8-8312-2f6500d9892e"},"resource":"vendors","record":"2","action":"edit","reason":"Confirmed by phone with them","kind":"proposed","input":{"city":"Milan"},"proposal":"1562a4be-3244-4b51-abf9-9fd34281f707"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('13', '9d8fd081a074f46342c7e9ff127c0105689a66e7240a58dd8e7cbd7d87387635', '0d029d5e04f028ef8413834636eee619e289c230b41894662b3fe9e9272ea92e', '{"at":"2027-01-02T06:15:04.920Z","actor":{"kind":"human","id":"1aabf584-d90f-4df8-8312-2f6500d9892e","name":"Cleo"},"resource":"vendors","action":"create","reason":"Confirmed by phone with them","kind":"proposed","input":{"name":"Fir","city":"Lund","iban":"••••••"},"proposal":"f36e36d5-f61b-4123-9fe6-f309a8b253c3"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('14', '0d029d5e04f028ef8413834636eee619e289c230b41894662b3fe9e9272ea92e', '3c1217d57037169da13f1fa4447c4ad0b2384ba8d9b1a3b17389830c53413bca', '{"at":"2027-01-02T06:15:04.926Z","kind":"access_requested","actor":{"kind":"human","id":"1aabf584-d90f-4df8-8312-2f6500d9892e","name":"Cleo"},"reason":"Confirmed by phone with them","detail":"lead, for 8 hours"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('15', '3c1217d57037169da13f1fa4447c4ad0b2384ba8d9b1a3b17389830c53413bca', 'af98fe5a4a82f23f11977b3797a42a82ff786aa874fbb28d2955e61aa6202ad7', '{"at":"2027-01-02T06:15:04.941Z","actor":{"kind":"human","id":"1aabf584-d90f-4df8-8312-2f6500d9892e","name":"Cleo"},"resource":"vendors","action":"import","reason":"Confirmed by phone with them","kind":"proposed","input":{"file":"vendors.csv","mode":"create","match":null,"columns":["name","city"],"create":1,"update":0},"proposal":"3cae03ca-13e6-4f9c-87c0-1e6c9a315d2d"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('16', 'af98fe5a4a82f23f11977b3797a42a82ff786aa874fbb28d2955e61aa6202ad7', 'aa395b3328c3902428016da86e470d003b6b57c42bac316c7a602f3eeeffc8bc', '{"at":"2027-01-02T06:15:04.946Z","kind":"read","actor":{"kind":"human","id":"1dafcf20-53f4-4eca-83d7-d17f59615ec3","name":"Liv"},"resource":"vendors","record":"3","detail":"Saw IBAN"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('17', 'aa395b3328c3902428016da86e470d003b6b57c42bac316c7a602f3eeeffc8bc', '25ae0312df40db2cd9dc7558c73bc7b234578eb11ec3a62b60c441cf538f5ec3', '{"at":"2027-01-02T06:15:04.953Z","actor":{"kind":"human","id":"1aabf584-d90f-4df8-8312-2f6500d9892e","name":"Cleo"},"resource":"vendors","record":"3","action":"pay","reason":"Confirmed by phone with them","operation":"2804ace6-df74-4059-9ab0-aa9e84dcad5f","kind":"started","input":{"note":"March"}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('18', '25ae0312df40db2cd9dc7558c73bc7b234578eb11ec3a62b60c441cf538f5ec3', 'f49fa8fc802e98d597cb604afb6227626b9508173197121e6581c62766552b37', '{"at":"2027-01-02T06:15:04.972Z","actor":{"kind":"human","id":"1aabf584-d90f-4df8-8312-2f6500d9892e","name":"Cleo"},"resource":"vendors","record":"3","action":"pay","reason":"Confirmed by phone with them","operation":"2804ace6-df74-4059-9ab0-aa9e84dcad5f","kind":"unknown","detail":"Something went wrong during the call. It may or may not have been done."}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('2', 'a0280469d8d8dbc1388de01cafc34a4cfd3d776686ba01da81e33c6a9f266a10', '0ed85381eddcb48102f76dbaa1ee23327c2cdbaeb1105da271cf563f0a1150f7', '{"at":"2027-01-02T06:15:04.780Z","kind":"person_added","actor":{"kind":"app","id":"app","name":"App code"},"subject":{"id":"1dafcf20-53f4-4eca-83d7-d17f59615ec3","name":"Liv"},"changes":{"roles":{"from":[],"to":["lead"]}}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('3', '0ed85381eddcb48102f76dbaa1ee23327c2cdbaeb1105da271cf563f0a1150f7', 'cdbae71e0e67781d78bad9b01f4a25ee55a1e8e6a4196336143116726d3b9ef3', '{"at":"2027-01-02T06:15:04.785Z","kind":"person_added","actor":{"kind":"app","id":"app","name":"App code"},"subject":{"id":"d5cdf0f5-5d20-4e85-8ce7-072954c10f68","name":"Ada"},"changes":{"roles":{"from":[],"to":["admin"]}}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('4', 'cdbae71e0e67781d78bad9b01f4a25ee55a1e8e6a4196336143116726d3b9ef3', '575eb9200e2668d9a6e10ab142caf6db6edbd632aebfa6e844b618d8355602c8', '{"at":"2027-01-02T06:15:04.803Z","kind":"mfa_enabled","actor":{"kind":"human","id":"1aabf584-d90f-4df8-8312-2f6500d9892e","name":"Cleo"}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('5', '575eb9200e2668d9a6e10ab142caf6db6edbd632aebfa6e844b618d8355602c8', 'ab0251b2ab1531191fc1cbd2b22ddddebd151dd7f6f2d352e6c64af6aa1986be', '{"at":"2027-01-02T06:15:04.811Z","kind":"agent_created","actor":{"kind":"human","id":"1aabf584-d90f-4df8-8312-2f6500d9892e","name":"Cleo"},"detail":"Helper: vendors (can propose)"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('6', 'ab0251b2ab1531191fc1cbd2b22ddddebd151dd7f6f2d352e6c64af6aa1986be', '5e5bc10525d46c086ce4fd4de7557dda34b7ffbac4655743181e769ecf858a02', '{"at":"2027-01-02T06:15:04.825Z","kind":"read","actor":{"kind":"human","id":"1dafcf20-53f4-4eca-83d7-d17f59615ec3","name":"Liv"},"resource":"vendors","record":"1","detail":"Saw IBAN"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('7', '5e5bc10525d46c086ce4fd4de7557dda34b7ffbac4655743181e769ecf858a02', '55ec0326696083bcf736d8d756bedd8115a55ed15d0c18d403f06e42ed530462', '{"at":"2027-01-02T06:15:04.841Z","actor":{"kind":"human","id":"1aabf584-d90f-4df8-8312-2f6500d9892e","name":"Cleo"},"resource":"vendors","record":"1","action":"edit","reason":"Confirmed by phone with them","operation":"0fd27bb5-85a0-44bf-bb1b-58b3019b0940","kind":"started","input":{"city":"Bergen"}}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('8', '55ec0326696083bcf736d8d756bedd8115a55ed15d0c18d403f06e42ed530462', '9c1abbee73a1219fb773964d317ed519d827c1cdfcd17e1c745fc4de17d808ff', '{"at":"2027-01-02T06:15:04.858Z","actor":{"kind":"human","id":"1aabf584-d90f-4df8-8312-2f6500d9892e","name":"Cleo"},"resource":"vendors","record":"1","action":"edit","reason":"Confirmed by phone with them","operation":"0fd27bb5-85a0-44bf-bb1b-58b3019b0940","changes":{"city":{"from":"Oslo","to":"Bergen"}},"kind":"succeeded"}');
INSERT INTO unchained.audit ("seq", "prev", "hash", "body") OVERRIDING SYSTEM VALUE VALUES ('9', '9c1abbee73a1219fb773964d317ed519d827c1cdfcd17e1c745fc4de17d808ff', '078aa1dad56e37662d0aa8f8bc90593d79ac2bbff2cdb197f7fb5459f57a25d2', '{"at":"2027-01-02T06:15:04.871Z","actor":{"kind":"human","id":"1aabf584-d90f-4df8-8312-2f6500d9892e","name":"Cleo"},"resource":"vendors","action":"create","reason":"Confirmed by phone with them","kind":"proposed","input":{"name":"Elm","city":"Gent"},"proposal":"89a0dc3c-f05b-46b9-b63a-f8588f9f8515"}');
INSERT INTO unchained.notify_cursor ("one", "seq") OVERRIDING SYSTEM VALUE VALUES ('true', '0');
INSERT INTO unchained.views ("id", "made", "resource", "owner_id", "name", "shared", "query", "columns", "created_at") OVERRIDING SYSTEM VALUE VALUES ('c7f10dc1-f653-4b94-ac1e-dd3a4468324a', '1', 'vendors', '1aabf584-d90f-4df8-8312-2f6500d9892e', 'In Porto', 'true', 'f.city=Porto', NULL, '2027-01-02 06:15:04.976+00');
SELECT setval(pg_get_serial_sequence('unchained.views', 'made'), max(made)) FROM unchained.views;
