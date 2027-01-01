/* Databases that look nothing like each other, to generate projects from. */

export const shop = `
  CREATE TYPE order_status AS ENUM ('pending', 'paid', 'shipped', 'cancelled');
  CREATE TABLE customers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email varchar(255) NOT NULL UNIQUE, full_name text, password_hash text NOT NULL, phone text,
    created_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
  CREATE TABLE products (id serial PRIMARY KEY, sku text NOT NULL UNIQUE, name text NOT NULL,
    description text, price numeric(10,2) NOT NULL, tags text[], attributes jsonb, photo bytea,
    is_active boolean NOT NULL DEFAULT true);
  CREATE TABLE orders (id bigserial PRIMARY KEY, order_number text NOT NULL UNIQUE,
    customer_id uuid NOT NULL REFERENCES customers(id), status order_status NOT NULL DEFAULT 'pending',
    total numeric(10,2) NOT NULL, placed_at timestamptz NOT NULL DEFAULT now(), card_last4 text);
  CREATE TABLE order_items (order_id bigint REFERENCES orders(id), product_id int REFERENCES products(id),
    quantity int NOT NULL, PRIMARY KEY (order_id, product_id));
  CREATE TABLE schema_migrations (version text PRIMARY KEY);
  INSERT INTO customers (email, full_name, password_hash) VALUES ('ada@example.test', 'Ada Berg', 'never-show-this');
  INSERT INTO products (sku, name, price, tags, attributes) VALUES ('P-1', 'Lamp', 40, '{new}', '{"w": 1}');
  INSERT INTO orders (order_number, customer_id, total, card_last4) SELECT 'O-1', id, 40, '4242' FROM customers;`;

/** Made by an ORM: quoted camel case, text keys without defaults, two schemas. */
export const saas = `
  CREATE SCHEMA billing;
  CREATE TYPE "Role" AS ENUM ('OWNER', 'MEMBER');
  CREATE TYPE "OrgStatus" AS ENUM ('ACTIVE', 'ARCHIVED');
  CREATE TABLE "Organization" (id text PRIMARY KEY, name text NOT NULL, slug text NOT NULL UNIQUE,
    status "OrgStatus" NOT NULL DEFAULT 'ACTIVE', "createdAt" timestamp(3) NOT NULL DEFAULT now(),
    "updatedAt" timestamp(3) NOT NULL);
  CREATE TABLE "User" (id text PRIMARY KEY, email text NOT NULL UNIQUE, name text,
    "hashedPassword" text, "mfaSecret" text, "lastLoginAt" timestamp(3));
  CREATE TABLE "Membership" (id text PRIMARY KEY, "userId" text NOT NULL REFERENCES "User"(id),
    "organizationId" text NOT NULL REFERENCES "Organization"(id), role "Role" NOT NULL DEFAULT 'MEMBER');
  CREATE TABLE "ApiKey" (id text PRIMARY KEY, "keyHash" text NOT NULL,
    "organizationId" text NOT NULL REFERENCES "Organization"(id));
  CREATE TABLE "_prisma_migrations" (id varchar(36) PRIMARY KEY, checksum text);
  CREATE TABLE billing.subscriptions (id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    organization_id text NOT NULL REFERENCES "Organization"(id), plan text NOT NULL, renews_on date NOT NULL);
  INSERT INTO "Organization" VALUES ('o1', 'Harbor', 'harbor', 'ACTIVE', now(), now());
  INSERT INTO "User" VALUES ('u1', 'ben@example.test', 'Ben Cole', 'never-show-this', 'never-show-this', NULL);
  INSERT INTO "Membership" VALUES ('m1', 'u1', 'o1', 'OWNER');
  INSERT INTO billing.subscriptions (organization_id, plan, renews_on) VALUES ('o1', 'team', '2027-03-01');`;

export const clinic = `
  CREATE TYPE visit_state AS ENUM ('booked', 'arrived', 'done', 'missed');
  CREATE TABLE practitioners (practitioner_id int PRIMARY KEY, first_name text NOT NULL,
    last_name text NOT NULL, licence_number text, active boolean NOT NULL DEFAULT true);
  CREATE TABLE patients (patient_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), first_name text NOT NULL,
    last_name text NOT NULL, date_of_birth date NOT NULL, national_id text, blood_type text,
    allergies text, phone text, registered_on date NOT NULL DEFAULT current_date);
  CREATE TABLE appointments (id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    patient_id uuid NOT NULL REFERENCES patients, practitioner_id int NOT NULL REFERENCES practitioners,
    starts_at timestamptz NOT NULL, state visit_state NOT NULL DEFAULT 'booked', diagnosis text);
  CREATE TABLE rooms (code char(4) PRIMARY KEY, floor smallint);
  INSERT INTO practitioners VALUES (7, 'Ines', 'Carvalho', 'L-77');
  INSERT INTO patients (first_name, last_name, date_of_birth, allergies) VALUES ('Noah', 'Weber', '1988-04-02', 'never-show-this');
  INSERT INTO appointments (patient_id, practitioner_id, starts_at, diagnosis)
    SELECT patient_id, 7, '2027-01-04 09:00Z', 'never-show-this' FROM patients;
  INSERT INTO rooms VALUES ('A101', 1);`;

/** No foreign keys to speak of, shouting names, names that are words in code, and no key at all. */
export const legacy = `
  CREATE TABLE "TBL_CUSTOMER_MASTER" ("CUST_NO" integer PRIMARY KEY, "CUST_NM" varchar(80),
    "PASSWD" varchar(20), "STAT_CD" char(1), "CRDT_LMT" double precision, "2ND_ADDR" text,
    "Größe (cm)" numeric, "LAST CHG" timestamp);
  CREATE TABLE "order" ("select" int PRIMARY KEY, "class" text NOT NULL, "default" boolean,
    "where" interval, "from" int REFERENCES "TBL_CUSTOMER_MASTER");
  CREATE TABLE "class" (id int PRIMARY KEY, "class" text);
  CREATE TABLE "2023 imports" ("row id" int PRIMARY KEY, "raw-line" text);
  CREATE TABLE "заказы" (id int PRIMARY KEY, "имя" text NOT NULL);
  CREATE TABLE audit_trail (at timestamptz, what text);
  CREATE TABLE "db.backup" (id int PRIMARY KEY);
  CREATE TABLE only_key (id int PRIMARY KEY);
  INSERT INTO "TBL_CUSTOMER_MASTER" ("CUST_NO", "CUST_NM", "PASSWD") VALUES (1, 'Kestrel', 'never-show-this');
  INSERT INTO "order" VALUES (1, 'first', true, '2 days', 1);
  INSERT INTO "class" VALUES (1, 'x'); INSERT INTO "2023 imports" VALUES (1, 'a;b');
  INSERT INTO "заказы" VALUES (1, 'Лампа'); INSERT INTO only_key VALUES (5);`;

const q = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** What a name would look like if someone wanted it to run as code or to fool a terminal. */
export const ATTACKS = [
  '"});globalThis[`pwned`]=1;({"',
  "`+(globalThis[`pwned`]=1)+`",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: an attack on template strings
  "${globalThis[`pwned`]=1}",
  "x\nglobalThis[`pwned`]=1//",
  "*/globalThis[`pwned`]=1/*",
  "\u2028globalThis[`pwned`]=1//",
  "\x1b]0;owned\x07\x1b[2Jname",
  "\u202Eeman\u2066",
  "../../../escape",
  "__proto__",
  "constructor",
  "</script><script>globalThis[`pwned`]=1</script>",
  "\\",
];

/** Every attack as a table, a column, a secret column, an enum's choice and a link. */
export const hostile = [
  `CREATE TYPE "status" AS ENUM (${ATTACKS.map((a) => `'${a.replaceAll("'", "''").slice(0, 60)}'`).join(", ")}, 'archived')`,
  `CREATE TABLE "parent" (id int PRIMARY KEY, name text)`,
  "INSERT INTO \"parent\" VALUES (1, 'Parent')",
  ...ATTACKS.flatMap((a) => [
    `CREATE TABLE ${q(a)} (id int PRIMARY KEY, ${q(`${a} name`)} text NOT NULL, ${q(a)} int REFERENCES "parent",
       ${q(`${a} password`)} text, ${q(`${a} dob`)} date, status "status", deleted_at timestamptz)`,
    `INSERT INTO ${q(a)} (id, ${q(`${a} name`)}, ${q(a)}) VALUES (1, 'one', 1)`,
  ]),
  ...ATTACKS.map((a) => `COMMENT ON TABLE ${q(a)} IS '${a.replaceAll("'", "''")}'`),
].join(";\n");
