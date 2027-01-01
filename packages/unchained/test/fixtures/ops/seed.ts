import type { Db } from "unchained";

/** Creates a small made-up company database, standing in for one that already exists. */
export async function seed(db: Db): Promise<void> {
  const exists = await db.read((tx) => tx.query("SELECT to_regclass('vendors')::text AS t"));
  if ((exists[0] as { t: string | null }).t) {
    // Example data made before invoices linked to vendors had a copy of the name.
    await db.write((tx) => tx.query("ALTER TABLE invoices DROP COLUMN IF EXISTS vendor_name"));
    return;
  }
  const names = [
    ["Northwind Paper", "Supplies", "US"],
    ["Halden Cloud", "Software", "NO"],
    ["Brightline Couriers", "Logistics", "GB"],
    ["Kestrel Legal", "Services", "US"],
    ["Mori Design Studio", "Services", "JP"],
    ["Tessera Analytics", "Software", "DE"],
    ["Oakfield Catering", "Facilities", "GB"],
    ["Vantage Security", "Facilities", "US"],
    ["Juniper Print Works", "Supplies", "IE"],
    ["Solstice Travel", "Travel", "ES"],
    ["Marlow Recruiting", "Services", "GB"],
    ["Cobalt Hosting", "Software", "NL"],
  ] as const;
  await db.write(async (tx) => {
    await tx.query("CREATE TYPE vendor_status AS ENUM ('active', 'inactive')");
    await tx.query("CREATE TYPE invoice_status AS ENUM ('open', 'on_hold', 'paid')");
    await tx.query(`CREATE TABLE vendors (
      id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY, name text NOT NULL,
      status vendor_status NOT NULL DEFAULT 'active', category text, email text,
      country text, bank_account text, created_at timestamptz NOT NULL DEFAULT now())`);
    await tx.query(`CREATE TABLE invoices (
      id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY, number text UNIQUE NOT NULL,
      vendor_id bigint NOT NULL REFERENCES vendors(id),
      status invoice_status NOT NULL DEFAULT 'open', amount numeric(12,2) NOT NULL,
      currency text NOT NULL, due_date date NOT NULL, hold_note text)`);
    await tx.query(`CREATE TABLE payments (
      id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
      invoice_id bigint NOT NULL UNIQUE REFERENCES invoices(id),
      reference text NOT NULL, recorded_by text NOT NULL)`);
    for (const [i, [name, category, country]] of names.entries()) {
      const domain = name.toLowerCase().replace(/[^a-z]+/g, "-");
      await tx.query(
        `INSERT INTO vendors (name, category, country, email, bank_account, created_at)
         VALUES ($1, $2, $3, $4, $5, '2026-01-05'::timestamptz + ($6::text || ' days')::interval)`,
        [
          name,
          category,
          country,
          `billing@${domain}.test`,
          `TEST-${40210 + i * 137}`,
          String(i * 9),
        ],
      );
    }
    await tx.query(`INSERT INTO invoices
        (number, vendor_id, status, amount, currency, due_date, hold_note)
      SELECT 'INV-' || (2000 + n), v.id,
        (CASE WHEN n % 7 = 0 THEN 'on_hold' WHEN n % 3 = 0 THEN 'paid' ELSE 'open' END)::invoice_status,
        ((n * 7919) % 480000)::numeric / 100 + 45, CASE WHEN n % 4 = 0 THEN 'EUR' ELSE 'USD' END,
        DATE '2027-01-04' + (n * 5) % 60, CASE WHEN n % 7 = 0 THEN 'Waiting for a purchase order' END
      FROM generate_series(1, 84) n JOIN vendors v ON v.id = 1 + n % 12
      ORDER BY n`);
  });
}
