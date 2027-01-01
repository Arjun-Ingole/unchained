import type { Db } from "../../index.ts";

/** A small made-up company that lends out equipment. Delete this once you use your own database. */
const TABLES = [
  "CREATE TYPE customer_status AS ENUM ('active', 'paused', 'inactive')",
  "CREATE TYPE item_condition AS ENUM ('new', 'good', 'worn', 'broken')",
  "CREATE TYPE booking_status AS ENUM ('pending', 'active', 'overdue', 'completed')",
  `CREATE TABLE customers (
     id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY, name text NOT NULL,
     status customer_status NOT NULL DEFAULT 'active', email text NOT NULL, city text,
     date_of_birth date, created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE items (
     id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY, name text NOT NULL,
     condition item_condition NOT NULL DEFAULT 'good', category text NOT NULL,
     daily_price numeric(8,2) NOT NULL, serial_number text UNIQUE,
     is_archived boolean NOT NULL DEFAULT false)`,
  `CREATE TABLE bookings (
     id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY, reference text UNIQUE NOT NULL,
     customer_id bigint NOT NULL REFERENCES customers(id),
     item_id bigint NOT NULL REFERENCES items(id),
     status booking_status NOT NULL DEFAULT 'pending',
     starts_on date NOT NULL, ends_on date NOT NULL, note text)`,
];

const ROWS = [
  `INSERT INTO customers (name, status, email, city, date_of_birth, created_at)
   SELECT name, (ARRAY['active','active','active','paused','inactive'])[1 + n % 5]::customer_status,
     lower(replace(name, ' ', '.')) || '@example.test', city,
     date '1970-03-14' + (n * 397)::int, now() - n * interval '11 days'
   FROM (VALUES (1, 'Maya Lindqvist','Oslo'), (2, 'Tom Adeyemi','Leeds'), (3, 'Ines Carvalho','Porto'),
     (4, 'Noah Weber','Berlin'), (5, 'Aiko Mori','Osaka'), (6, 'Lucas Moreau','Lyon'), (7, 'Zara Khan','London'),
     (8, 'Peter Novak','Brno'), (9, 'Elena Rossi','Turin'), (10, 'Samuel Osei','Accra'), (11, 'Freya Jensen','Aarhus'),
     (12, 'Diego Santos','Bogota'), (13, 'Hanna Virtanen','Turku'), (14, 'Omar Haddad','Amman'))
     AS people(n, name, city) ORDER BY n`,
  `INSERT INTO items (name, condition, category, daily_price, serial_number)
   SELECT name, (ARRAY['good','new','good','worn','broken'])[1 + n % 5]::item_condition, category,
     price, 'EQ-' || (4100 + n * 7)
   FROM (VALUES (1, 'Mirrorless camera','Photo',45), (2, 'Tripod','Photo',9), (3, 'Studio light','Photo',18),
     (4, 'Projector','Events',35), (5, 'Wireless microphone','Events',15), (6, 'Folding stage','Events',80),
     (7, 'Cordless drill','Tools',12), (8, 'Floor sander','Tools',40), (9, 'Ladder, 6 m','Tools',14),
     (10, 'Cargo bike','Transport',28), (11, 'Small trailer','Transport',32), (12, 'Camping tent','Outdoor',16))
     AS things(n, name, category, price) ORDER BY n`,
  `INSERT INTO bookings (reference, customer_id, item_id, status, starts_on, ends_on, note)
   SELECT 'BK-' || (1000 + n), c.id, i.id,
     (CASE WHEN n > 45 THEN 'pending' WHEN n > 41 THEN 'active' WHEN n % 13 = 0 THEN 'overdue'
       ELSE 'completed' END)::booking_status,
     current_date - 90 + n * 2, current_date - 89 + n * 2 + n % 6,
     CASE WHEN n % 9 = 0 THEN 'Will collect it in the evening' END
   FROM generate_series(1, 60) n
   JOIN customers c ON c.id = 1 + (n * 5) % 14 JOIN items i ON i.id = 1 + (n * 7) % 12 ORDER BY n`,
];

/** Creates the tables and rows once. */
export async function fill(db: Db): Promise<void> {
  const [found] = await db.read((tx) =>
    tx.query<{ t: string | null }>("SELECT to_regclass('bookings')::text AS t"),
  );
  if (found?.t) return;
  await db.write(async (tx) => {
    for (const statement of [...TABLES, ...ROWS]) await tx.query(statement);
  });
}
