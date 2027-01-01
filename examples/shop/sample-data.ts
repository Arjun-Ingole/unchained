import { createOnce, daysAgo, madeUp } from "made-up";
import type { Db } from "unchained";

/* A made-up shop's database, as an ORM such as Prisma would create it. */

const SCHEMA = `
CREATE TYPE product_status AS ENUM ('draft', 'active', 'hidden');
CREATE TYPE product_category AS ENUM ('furniture', 'kitchen', 'lighting', 'textiles', 'garden');
CREATE TYPE order_status AS ENUM ('pending', 'paid', 'shipped', 'delivered', 'refunded', 'cancelled');
CREATE TYPE refund_cause AS ENUM ('damaged', 'late', 'returned', 'wrong_item');
CREATE TYPE stock_cause AS ENUM ('delivery', 'count', 'damaged');
CREATE TABLE customers (
  id serial PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  city text NOT NULL,
  country text NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE products (
  id serial PRIMARY KEY,
  name text NOT NULL,
  sku text NOT NULL UNIQUE,
  category product_category NOT NULL,
  status product_status NOT NULL DEFAULT 'draft',
  price decimal(10, 2) NOT NULL CHECK (price > 0),
  stock integer NOT NULL DEFAULT 0,
  updated_at timestamptz(3) NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE orders (
  id serial PRIMARY KEY,
  number text NOT NULL UNIQUE,
  customer_id integer NOT NULL REFERENCES customers (id),
  status order_status NOT NULL DEFAULT 'pending',
  total decimal(10, 2) NOT NULL,
  refunded decimal(10, 2) NOT NULL DEFAULT 0,
  payment_id text NOT NULL UNIQUE,
  shipping_address text NOT NULL,
  tracking_code text,
  placed_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX ON orders (customer_id);
CREATE INDEX ON orders (placed_at);
CREATE TABLE order_items (
  id serial PRIMARY KEY,
  order_id integer NOT NULL REFERENCES orders (id),
  product_id integer NOT NULL REFERENCES products (id),
  product_name text NOT NULL,
  quantity integer NOT NULL,
  unit_price decimal(10, 2) NOT NULL
);
CREATE INDEX ON order_items (order_id);
CREATE INDEX ON order_items (product_id);
CREATE TABLE refunds (
  id serial PRIMARY KEY,
  order_id integer NOT NULL REFERENCES orders (id),
  amount decimal(10, 2) NOT NULL CHECK (amount > 0),
  cause refund_cause NOT NULL,
  payment_refund_id text NOT NULL UNIQUE,
  requested_by text NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX ON refunds (order_id);
CREATE TABLE stock_movements (
  id serial PRIMARY KEY,
  product_id integer NOT NULL REFERENCES products (id),
  change integer NOT NULL,
  cause stock_cause NOT NULL,
  made_by text NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX ON stock_movements (product_id);
`;

const THINGS = {
  furniture: ["stool", "side table", "bookshelf", "bench", "armchair", "desk"],
  kitchen: ["mixing bowl", "cutting board", "teapot", "salt mill", "mug", "serving tray"],
  lighting: ["table lamp", "floor lamp", "pendant light", "candle holder", "wall light", "lantern"],
  textiles: ["throw", "cushion", "tea towel", "rug", "table runner", "curtain"],
  garden: ["planter", "watering can", "bird feeder", "trowel", "folding chair", "fire bowl"],
};
const STYLES = ["Aspen", "Brook", "Calder", "Dune", "Elm", "Fjord"];
const PRICES = { furniture: 140, kitchen: 18, lighting: 65, textiles: 32, garden: 40 };
const PLACES = [
  ["Bergen", "NO"],
  ["Bristol", "GB"],
  ["Ghent", "BE"],
  ["Graz", "AT"],
  ["Leipzig", "DE"],
  ["Lyon", "FR"],
  ["Malmo", "SE"],
  ["Porto", "PT"],
  ["Turku", "FI"],
  ["Utrecht", "NL"],
] as const;
const STREETS = ["Mill Lane", "Station Road", "Harbour Street", "Garden Row", "Church Walk"];
const STAFF = ["Bo Arden", "Carmen Vale", "Ivo Hart"];

/** 180 products and 3,000 orders by 1,200 customers, over a bit more than a year. */
export const fill = (db: Db) =>
  createOnce(db, SCHEMA, () => {
    const m = madeUp(11);
    const products = Object.entries(THINGS).flatMap(([category, things], c) =>
      things.flatMap((thing, t) =>
        STYLES.map((style, s) => ({
          name: `${style} ${thing}`,
          sku: `${category.slice(0, 3).toUpperCase()}-${100 + t * 10 + s}`,
          category,
          status: m.chance(0.88) ? "active" : m.pick(["draft", "hidden"]),
          price: Math.ceil(PRICES[category as keyof typeof PRICES] * m.between(0.5, 2)) - 0.05,
          stock: m.chance(0.07) ? m.number(0, 4) : m.number(5, 140),
          updated_at: daysAgo(30),
          created_at: daysAgo(430 + c + t / 10),
        })),
      ),
    );
    const places = Array.from({ length: 1200 }, () => m.pick(PLACES));
    const customers = m.ages(places.length, 420).map((age, n) => {
      const { name, handle } = m.person();
      const [city, country] = places[n] ?? PLACES[0];
      return { name, email: `${handle}@example.test`, city, country, created_at: daysAgo(age) };
    });

    const items: Record<string, unknown>[] = [];
    const refunds: Record<string, unknown>[] = [];
    const orders = m.ages(3000, 400).map((age, n) => {
      // Customers are sorted by age too, so this one had signed up by then.
      const customer = m.number(0, Math.floor((n / 3000) * customers.length));
      const cents = Array.from({ length: m.pick([1, 1, 1, 2, 2, 3, 4]) }, () => {
        const at = m.number(0, products.length - 1);
        const product = products[at] as (typeof products)[number];
        const quantity = m.pick([1, 1, 1, 2, 2, 4]);
        items.push({
          order_id: n + 1,
          product_id: at + 1,
          product_name: product.name,
          quantity,
          unit_price: product.price,
        });
        return Math.round(product.price * 100) * quantity;
      }).reduce((sum, x) => sum + x, 0);
      const total = cents / 100;

      const status = m.chance(0.03)
        ? "cancelled"
        : age < 0.3
          ? "pending"
          : age < 2.5
            ? "paid"
            : age < 7
              ? "shipped"
              : m.chance(0.03)
                ? "refunded"
                : "delivered";
      const partly = status === "delivered" && m.chance(0.03);
      const refunded = status === "refunded" ? total : partly ? Math.floor(total / 3) : 0;
      if (refunded) {
        const asked = Math.max(0.1, age - m.between(6, 12));
        refunds.push({
          order_id: n + 1,
          amount: refunded,
          cause: m.pick(["damaged", "damaged", "returned", "returned", "late", "wrong_item"]),
          payment_refund_id: `re_${10_001 + n}`,
          requested_by: m.pick(STAFF),
          created_at: daysAgo(asked),
        });
      }
      const [city, country] = places[customer] ?? PLACES[0];
      return {
        number: `#${10_001 + n}`,
        customer_id: customer + 1,
        status,
        total,
        refunded,
        payment_id: `pay_${10_001 + n}`,
        shipping_address: `${m.number(1, 120)} ${m.pick(STREETS)}, ${city}, ${country}`,
        tracking_code: age > 2.5 && status !== "cancelled" ? `TRK${m.number(1e7, 9e7)}` : null,
        placed_at: daysAgo(age),
      };
    });
    const movements = m.ages(500, 380).map((age) => {
      const cause = m.pick(["delivery", "delivery", "delivery", "count", "damaged"]);
      return {
        product_id: m.number(1, products.length),
        change:
          cause === "delivery" ? m.number(10, 80) : cause === "count" ? m.number(-4, 4) || 1 : -1,
        cause,
        made_by: m.pick(STAFF),
        created_at: daysAgo(age),
      };
    });
    return {
      customers,
      products,
      orders,
      order_items: items,
      refunds: refunds.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))),
      stock_movements: movements,
    };
  });
