import { describe, expect, test } from "bun:test";
import { nameTable, words } from "../../src/cli/names.ts";
import { holdsSecrets, sensitivity } from "../../src/cli/sensitive.ts";
import { candidates } from "../../src/cli/tables.ts";
import type { ColumnInfo, TableInfo } from "../../src/db/inspect.ts";

const column = (name: string, more: Partial<ColumnInfo> = {}): ColumnInfo => ({
  ...{ name, type: "text", kind: "text", nullable: true, hasDefault: false, generated: false },
  ...more,
});
const table = (name: string, more: Partial<TableInfo> = {}): TableInfo => ({
  ...{ schema: "public", name, columns: [column("id")], primaryKey: ["id"] },
  ...{ foreignKeys: [], estimatedRows: null },
  ...more,
});

describe("names", () => {
  test("are split into words however they are written", () => {
    for (const name of ["orderItems", "OrderItems", "ORDER_ITEMS", "order-items", "order items"]) {
      expect(words(name)).toEqual(["order", "items"]);
    }
    expect(words("HTTPRequestID")).toEqual(["http", "request", "id"]);
    expect(words("Größe")).toEqual(["grosse"]);
  });

  test("always make a key, a constant and a file that work, and never the same twice", () => {
    const used = new Set<string>();
    const all = [
      "orders",
      "Orders",
      "ORDERS",
      "class",
      "con",
      "2023",
      "заказы",
      "顧客",
      "💥",
      "__proto__",
    ];
    const made = all.map((name) => nameTable({ schema: "public", name }, used));
    for (const n of made) {
      expect(n.key).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(n.variable).toMatch(/^[a-z][A-Za-z0-9]*$/);
      expect(n.file).toMatch(/^[a-z][a-z0-9-]*\.ts$/);
      expect(() => new Function(`"use strict"; const ${n.variable} = 1;`)).not.toThrow();
    }
    for (const part of ["key", "variable", "file"] as const) {
      expect(new Set(made.map((n) => n[part])).size).toBe(all.length);
    }
    expect(made[3]?.file).toBe("class-table.ts");
    expect(made[6]?.label).toBe("заказы");
  });

  test("lose a prefix that only says it is a table", () => {
    const label = (name: string) => nameTable({ schema: "public", name }, new Set()).label;
    expect(label("tbl_OrderItems")).toBe("Order items");
    expect(label("tbl_104")).toBe("Tbl 104");
  });

  test("never take a word the generated code uses itself", () => {
    for (const name of ["main", "app", "people", "resource"]) {
      const { variable } = nameTable({ schema: "public", name }, new Set());
      expect(variable).toBe(`${name}Table`);
    }
  });
});

describe("what a column holds", () => {
  const of = (name: string, kind: ColumnInfo["kind"] = "text") => sensitivity({ name, kind });

  test("secrets are recognised in every spelling", () => {
    for (const name of `password PASSWD passwordHash hashed_password encrypted_password salt
      reset_token accessToken API_KEY apiKey keyHash private_key client_secret mfaSecret totp_secret
      otp pin cvv card_cvc recovery_codes verification_code session_id webhook_secret jwt credentials
      refresh_token security_answer password_digest kennwort`.split(/\s+/)) {
      expect([name, of(name)]).toEqual([name, "secret"]);
    }
  });

  test("so is data about a person's life, body and money", () => {
    for (const name of `date_of_birth dob birthDate birthday ssn social_security_number national_id
      passport_number iban bank_account account_number card_number cardLast4 credit_card salary
      diagnosis blood_type allergies ip_address last_ip religion tax_id drivers_license routing_number
      sort_code geburtsdatum`.split(/\s+/)) {
      expect([name, of(name)]).toEqual([name, "personal"]);
    }
  });

  test("ordinary columns stay", () => {
    for (const name of `name status email description shipping_address total author compass
      passenger_count zip_code currency keyboard shipment_id ordinal description hashtag spinner
      discard_reason bypass company_name tip manual`.split(/\s+/)) {
      expect([name, of(name)]).toEqual([name, null]);
    }
    expect(of("password_changed_at", "datetime")).toBeNull();
    expect(of("has_password", "boolean")).toBeNull();
    expect(of("token_count", "number")).toBeNull();
    // A number can be the secret itself.
    expect(of("pin", "number")).toBe("secret");
  });

  test("tables that hold secrets are recognised too", () => {
    for (const t of ["sessions", "ApiKey", "password_reset_tokens", "user_sessions", "ssh_keys"]) {
      expect([t, holdsSecrets(t)]).toEqual([t, true]);
    }
    expect(holdsSecrets("training_session_notes")).toBe(false);
  });
});

describe("choosing tables", () => {
  const chosen = (tables: TableInfo[]) =>
    candidates(tables).flatMap((c) => (c.selected ? [c.name] : []));

  test("puts a table that joins others after them", () => {
    const to = (name: string) => ({ columns: [name], table: name, references: ["id"] });
    const items = table("items", {
      ...{ primaryKey: ["orders", "products"], columns: [column("orders"), column("products")] },
      foreignKeys: [to("orders"), to("products")],
    });
    expect(chosen([items, table("orders"), table("products")]).at(-1)).toBe("items");
  });

  test("leaves out what frameworks keep and what can't be used, and says why", () => {
    const own = [
      "schema_migrations",
      "_prisma_migrations",
      "django_session",
      "knex_migrations_lock",
    ];
    const tables = [
      ...own.map((name) => table(name)),
      table("good_job_executions"),
      table("jobs", { schema: "pgboss" }),
      table("links", { primaryKey: ["a", "ssn"], columns: [column("a"), column("ssn")] }),
      table("totals", { primaryKey: [], view: true, columns: [column("n")] }),
      table("log", { primaryKey: [] }),
      table("people_by_ssn", { primaryKey: ["ssn"], columns: [column("ssn")] }),
      table("orders"),
    ];
    expect(chosen(tables)).toEqual(["orders"]);
    const problems = Object.fromEntries(candidates(tables).map((c) => [c.name, c.problem]));
    expect(problems.links).toContain("personal data");
    expect(problems.totals).toContain("a view without a column called id");
    expect(problems.log).toContain("no primary key");
    expect(problems.people_by_ssn).toContain("personal data");
  });

  test("of hundreds, picks a few that others depend on", () => {
    const many = Array.from({ length: 400 }, (_, i) =>
      table(`part_${String(i).padStart(3, "0")}`, {
        foreignKeys: [{ columns: ["x"], table: "hub", references: ["id"] }],
      }),
    );
    const names = chosen([...many, table("hub")]);
    expect(names).toHaveLength(20);
    expect(names[0]).toBe("hub");
  });
});
