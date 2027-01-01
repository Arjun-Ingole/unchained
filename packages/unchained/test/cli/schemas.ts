/* Databases that look nothing like each other, to generate projects from. */

export const shop = `
  CREATE TYPE order_status AS ENUM ('pending', 'paid', 'shipped', 'cancelled');
  CREATE TABLE customers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email varchar(255) NOT NULL UNIQUE, full_name text, password_hash text NOT NULL, phone text,
    refreshToken text DEFAULT 'never-show-this', stripe_key text DEFAULT 'never-show-this',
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

/** As several ORMs make them: the app fills in keys and times, and choices are checks or text. */
export const orm = `
  CREATE TABLE "Account" (id text PRIMARY KEY, name text NOT NULL, email text, "websiteUrl" text,
    plan text NOT NULL CHECK (plan IN ('free', 'team')), tags text[] NOT NULL DEFAULT '{}',
    "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" timestamp(3) NOT NULL);
  CREATE TABLE tickets (id uuid PRIMARY KEY, subject varchar(20) NOT NULL, "accountId" text NOT NULL
      REFERENCES "Account"(id), body text, price_cents integer, currency char(3), created_at timestamp,
    updated_at timestamp);
  CREATE TABLE seats (account_id text REFERENCES "Account"(id), ticket_id uuid REFERENCES tickets(id),
    role varchar(20) NOT NULL DEFAULT 'viewer', PRIMARY KEY (account_id, ticket_id));
  CREATE TABLE regions (code varchar(8) PRIMARY KEY, name text NOT NULL);
  CREATE VIEW open_tickets AS SELECT id, subject FROM tickets;
  CREATE VIEW totals AS SELECT count(*) AS n FROM tickets;
  INSERT INTO "Account" VALUES ('a1', 'Harbor', 'a@example.test', NULL, 'free', '{x}', now(), now());`;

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
export function hostile(kind: "postgres" | "mysql" | "sqlite"): string {
  const mysql = kind === "mysql";
  const q = (name: string) =>
    mysql ? `\`${name.replaceAll("`", "``")}\`` : `"${name.replaceAll('"', '""')}"`;
  const quoted = (s: string) =>
    `'${(mysql ? s.replaceAll("\\", "\\\\") : s).replaceAll("'", "''")}'`;
  const choices = `ENUM (${ATTACKS.map((a) => quoted(a.slice(0, 60))).join(", ")}, 'archived')`;
  const status = { postgres: "status", mysql: choices, sqlite: "text" }[kind];
  return [
    ...(kind === "postgres" ? [`CREATE TYPE status AS ${choices}`] : []),
    `CREATE TABLE parent (id int PRIMARY KEY, name varchar(40))`,
    "INSERT INTO parent VALUES (1, 'Parent')",
    ...ATTACKS.flatMap((a) => [
      `CREATE TABLE ${q(a)} (id int PRIMARY KEY, ${q(`${a} name`)} varchar(40) NOT NULL, ${q(a)} int,
         ${q(`${a} password`)} text, ${q(`${a} dob`)} date, status ${status}, deleted_at ${kind === "postgres" ? "timestamptz" : "datetime"},
         FOREIGN KEY (${q(a)}) REFERENCES parent (id))`,
      `INSERT INTO ${q(a)} (id, ${q(`${a} name`)}, ${q(a)}) VALUES (1, 'one', 1)`,
    ]),
    ...(kind === "postgres" ? ATTACKS.map((a) => `COMMENT ON TABLE ${q(a)} IS ${quoted(a)}`) : []),
  ].join(";\n");
}

/** For MySQL and MariaDB, with binary keys, no zones, and tables that can't be changed safely. */
export const school = `
  CREATE TABLE teachers (id int unsigned PRIMARY KEY AUTO_INCREMENT, first_name varchar(60) NOT NULL,
    last_name varchar(60) NOT NULL, api_token varchar(80), hired_on date, is_active tinyint(1) NOT NULL DEFAULT 1);
  CREATE TABLE courses (id binary(16) PRIMARY KEY, title varchar(120) NOT NULL,
    teacher_id int unsigned, level enum('beginner','it''s hard') NOT NULL DEFAULT 'beginner', cover blob,
    place point, price decimal(8,2), deleted_at datetime, FOREIGN KEY (teacher_id) REFERENCES teachers(id));
  CREATE TABLE enrolments (id bigint unsigned PRIMARY KEY AUTO_INCREMENT, course_id binary(16) NOT NULL,
    student varchar(80) NOT NULL, score double, seats smallint NOT NULL DEFAULT 1, answers json,
    joined_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (course_id) REFERENCES courses(id));
  CREATE TABLE badges (id varchar(60) PRIMARY KEY DEFAULT (concat('b-', uuid())), name varchar(40) NOT NULL);
  CREATE TABLE door_log (id int PRIMARY KEY, label varchar(40) NOT NULL) ENGINE=MyISAM;
  CREATE TABLE \`order\` (\`se\`\`lect\` int PRIMARY KEY, \`gro up\` varchar(20) NOT NULL);
  CREATE TABLE schema_migrations (version varchar(20) PRIMARY KEY);
  CREATE VIEW everyone AS SELECT id, last_name FROM teachers;
  INSERT INTO teachers (first_name, last_name, api_token) VALUES ('Aiko', 'Mori', 'never-show-this');
  INSERT INTO courses (id, title, teacher_id, price) VALUES (unhex('0102030405060708090a0b0c0d0e0f10'), 'Pottery', 1, 12.5);
  INSERT INTO enrolments (course_id, student, answers) SELECT id, 'Omar Haddad', '{"a": 1}' FROM courses;
  INSERT INTO badges VALUES ('b-1', 'Gold'); INSERT INTO door_log VALUES (1, 'North door');
  INSERT INTO \`order\` VALUES (1, 'first');`;

/** For SQLite, where types are only a suggestion and a key can point to another type. */
export const library = `
  CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE books (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
    author_id INTEGER REFERENCES authors, isbn VARCHAR(20), pages INT, price DECIMAL(8,2), cover BLOB,
    shelf, added_at DATETIME DEFAULT CURRENT_TIMESTAMP, deleted_at DATETIME);
  CREATE TABLE members (id TEXT PRIMARY KEY, full_name TEXT NOT NULL, password_hash TEXT, active BOOLEAN NOT NULL DEFAULT 1);
  CREATE TABLE loans (id INTEGER PRIMARY KEY, book_id INTEGER NOT NULL REFERENCES books(id),
    member_id TEXT REFERENCES members(id), branch TEXT REFERENCES branches(id), due DATE NOT NULL);
  CREATE TABLE branches (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE tags (book_id INTEGER, tag TEXT, PRIMARY KEY (book_id, tag)) WITHOUT ROWID;
  CREATE VIEW late AS SELECT * FROM loans;
  INSERT INTO authors VALUES (1, 'Tove Lind'); INSERT INTO branches VALUES (1, 'Harbour');
  INSERT INTO books (title, author_id, price, shelf) VALUES ('The Lamp', 1, 9.5, 'B2');
  INSERT INTO members VALUES ('m-1', 'Freya Jensen', 'never-show-this', 1);
  INSERT INTO loans VALUES (1, 1, 'm-1', '1', '2027-02-01');`;
