import { createOnce, dateAgo, daysAgo, madeUp } from "made-up";
import type { Db } from "unchained";
import { PRICES } from "./billing.ts";

/* A made-up product's database, as an ORM such as Drizzle would create it. */

const SCHEMA = `
CREATE TYPE user_status AS ENUM ('active', 'invited', 'deactivated');
CREATE TYPE user_role AS ENUM ('owner', 'admin', 'member');
CREATE TYPE plan AS ENUM ('free', 'team', 'business');
CREATE TYPE subscription_status AS ENUM ('trialing', 'active', 'past_due', 'cancelled');
CREATE TYPE invoice_status AS ENUM ('open', 'paid', 'overdue');
CREATE TYPE note_topic AS ENUM ('billing', 'bug', 'how_to', 'account');
CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  credit_balance numeric(10, 2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  phone text,
  password_hash text NOT NULL,
  role user_role NOT NULL DEFAULT 'member',
  status user_status NOT NULL DEFAULT 'active',
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON users (workspace_id);
CREATE INDEX ON users (created_at);
CREATE TABLE subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE,
  workspace_id uuid NOT NULL UNIQUE REFERENCES workspaces (id),
  plan plan NOT NULL,
  status subscription_status NOT NULL,
  seats integer NOT NULL,
  monthly_price numeric(10, 2) NOT NULL,
  trial_ends_on date,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  status invoice_status NOT NULL,
  amount numeric(10, 2) NOT NULL,
  issued_on date NOT NULL,
  due_on date NOT NULL
);
CREATE INDEX ON invoices (workspace_id);
CREATE TABLE credits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  amount numeric(10, 2) NOT NULL,
  invoice_id uuid REFERENCES invoices (id),
  note text NOT NULL,
  given_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE workspace_features (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id),
  feature text NOT NULL,
  enabled boolean NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, feature)
);
CREATE TABLE support_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id),
  topic note_topic NOT NULL,
  body text NOT NULL,
  author text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON support_notes (user_id);
`;

const NAMES = {
  first:
    "Amber,Birch,Cedar,Cobble,Copper,Coral,Delta,Ember,Fern,Flint,Granite,Harbour,Hazel,Indigo,Juniper,Lantern,Linden,Maple,Meadow,Orchard,Pebble,Quarry,Saffron,Silver,Timber,Willow".split(
      ",",
    ),
  second:
    "Architects,Bakery,Clinic,Collective,Cycles,Dental,Films,Foods,Furniture,Gardens,Labs,Legal,Logistics,Music,Partners,Press,Robotics,School,Studio,Travel".split(
      ",",
    ),
};
const NOTES = {
  billing: [
    "Charged twice after changing plans. Gave the second payment back as credit.",
    "Wants invoices sent to their accountant instead. Changed the billing address.",
    "Asked for a yearly price. Sent them the current offer.",
  ],
  bug: [
    "Exported file is empty when a project has no due date. Reported to the team.",
    "Comments appear twice on slow connections. They will send a recording.",
    "Calendar shows the wrong week in Safari. Fixed in today's release, told them.",
  ],
  how_to: [
    "Showed them how to import a spreadsheet.",
    "Didn't find the guest links. Explained where they are and who can use them.",
    "Walked them through sharing a project with someone outside the team.",
  ],
  account: [
    "Invitation went to an old address. Corrected it and sent it again.",
    "Owner left the company. Checked with their office before changing the owner.",
    "Locked out after a new phone. Confirmed who they are and reset two-factor.",
  ],
};
const AUTHORS = ["Mina Sol", "Jonas Lund", "Ada Reeve"];
const FEATURES = ["new_editor", "audit_export", "single_sign_on", "api_v2"];

const WORKSPACES = NAMES.first.length * NAMES.second.length;

/** 520 workspaces with about 2,300 people. */
export const fill = (db: Db) =>
  createOnce(db, SCHEMA, () => {
    const m = madeUp(7);
    const users: Record<string, unknown>[] = [];
    const subscriptions: Record<string, unknown>[] = [];
    const invoices: Record<string, unknown>[] = [];
    const credits: Record<string, unknown>[] = [];
    const features: Record<string, unknown>[] = [];
    const notes: Record<string, unknown>[] = [];

    const workspaces = m.ages(WORKSPACES, 420).map((age, n) => {
      // Steps through every pair of words once, in an order that looks random.
      const at = (n * 77) % WORKSPACES;
      const name = `${NAMES.first[at % 26]} ${NAMES.second[Math.floor(at / 26)]}`;
      const slug = name.toLowerCase().replace(" ", "-");
      const id = m.uuid();
      const trial = age < 21;
      const plan = trial ? "team" : m.pick(["free", "free", "team", "team", "team", "business"]);
      const seats = m.number(1, plan === "business" ? 40 : 9);
      const status = trial
        ? "trialing"
        : m.chance(0.08)
          ? "cancelled"
          : plan !== "free" && m.chance(0.06)
            ? "past_due"
            : "active";
      const price = PRICES[plan as keyof typeof PRICES] * seats;
      subscriptions.push({
        id: m.uuid(),
        reference: `SUB-${10_000 + n}`,
        workspace_id: id,
        plan,
        status,
        seats,
        monthly_price: price,
        trial_ends_on: trial ? dateAgo(age - 21) : null,
        created_at: daysAgo(age),
      });

      for (let i = 0; i < Math.min(seats, 8); i++) {
        const person = m.person();
        const joined = i ? age * m.between(0.1, 1) : age;
        const invited = i > 0 && m.chance(0.06);
        const user = {
          id: m.uuid(),
          workspace_id: id,
          name: person.name,
          email: `${person.handle}@${slug}.test`,
          phone: m.chance(0.4) ? `+1 555 01${m.number(10, 99)}` : null,
          password_hash: `$argon2id$made-up$${m.hex(24)}`,
          role: i ? (m.chance(0.2) ? "admin" : "member") : "owner",
          status: invited ? "invited" : m.chance(0.04) ? "deactivated" : "active",
          last_seen_at: invited ? null : daysAgo(joined * m.between(0, 1) ** 4),
          created_at: daysAgo(joined),
        };
        users.push(user);
        if (!m.chance(0.25)) continue;
        const topic = m.pick(["billing", "bug", "bug", "how_to", "how_to", "how_to", "account"]);
        notes.push({
          id: m.uuid(),
          user_id: user.id,
          topic,
          body: m.pick(NOTES[topic as keyof typeof NOTES]),
          author: m.pick(AUTHORS),
          created_at: daysAgo(joined * m.between(0, 1)),
        });
      }

      // One invoice a month since the trial ended, and only the last can still be unpaid.
      const months = trial || !price ? 0 : Math.floor((age - 21) / 30);
      for (let i = months; i > 0; i--) {
        const issued = (i - 1) * 30 + (n % 28);
        const late = i === 1 && status === "past_due";
        invoices.push({
          id: m.uuid(),
          workspace_id: id,
          status: late ? "overdue" : issued < 14 ? "open" : "paid",
          amount: price,
          issued_on: dateAgo(late ? issued + 14 : issued),
          due_on: dateAgo(late ? issued : issued - 14),
        });
      }

      if (m.chance(0.3)) {
        features.push({
          id: m.uuid(),
          workspace_id: id,
          feature: m.pick(FEATURES),
          enabled: m.chance(0.85),
          changed_at: daysAgo(age * m.between(0, 1)),
        });
      }
      const credit = price && m.chance(0.15) ? m.pick([10, 20, 25, 50, 75, 150]) : 0;
      if (credit) {
        credits.push({
          id: m.uuid(),
          workspace_id: id,
          amount: credit,
          note: m.pick([
            "Sorry for the double charge",
            "For the outage last month",
            "Thank you for reporting this bug",
          ]),
          given_by: m.pick(AUTHORS),
          created_at: daysAgo(age * m.between(0, 1)),
        });
      }
      return { id, name, slug, credit_balance: credit, created_at: daysAgo(age) };
    });
    invoices.sort((a, b) => String(a.issued_on).localeCompare(String(b.issued_on)));
    return {
      workspaces,
      users,
      subscriptions,
      invoices: invoices.map((row, n) => ({ ...row, number: `INV-${20_000 + n}` })),
      credits,
      workspace_features: features,
      support_notes: notes,
    };
  });
