-- The small shop that the examples in docs/ are about.
CREATE TYPE customer_status AS ENUM ('active', 'suspended', 'closed');
CREATE TYPE order_status AS ENUM ('open', 'paid', 'shipped', 'refunded', 'cancelled');
CREATE TYPE plan AS ENUM ('free', 'team', 'business');
CREATE TABLE customers (
  id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY, name text NOT NULL, email text UNIQUE NOT NULL,
  status customer_status NOT NULL DEFAULT 'active', country text, region text, phone text,
  date_of_birth date, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE subscriptions (
  id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY, customer_id bigint NOT NULL REFERENCES customers,
  plan plan NOT NULL DEFAULT 'free', seats int NOT NULL DEFAULT 1, trial_ends_on date,
  started_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE orders (
  id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY, number text UNIQUE NOT NULL,
  customer_id bigint NOT NULL REFERENCES customers, status order_status NOT NULL DEFAULT 'open',
  total numeric(10,2) NOT NULL, region text, note text, placed_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE refunds (
  id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY, order_id bigint UNIQUE NOT NULL REFERENCES orders,
  amount numeric(10,2) NOT NULL, refunded_by text NOT NULL);
INSERT INTO customers (name, email, region) VALUES
  ('Maya Lindqvist', 'maya@example.test', 'north'), ('Tom Adeyemi', 'tom@example.test', 'south');
INSERT INTO subscriptions (customer_id, plan, trial_ends_on) VALUES (1, 'team', current_date + 3), (2, 'free', NULL);
INSERT INTO orders (number, customer_id, status, total, region) VALUES
  ('1001', 1, 'paid', 40, 'north'), ('1002', 2, 'paid', 900, 'south'), ('1003', 2, 'open', 15, 'south');
