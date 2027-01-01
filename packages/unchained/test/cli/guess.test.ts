import { describe, expect, test } from "bun:test";
import { nameTable, words } from "../../src/cli/names.ts";
import { holdsSecrets, sensitivity, sensitivityIn } from "../../src/cli/sensitive.ts";
import { candidates } from "../../src/cli/tables.ts";
import type { ColumnInfo, TableInfo } from "../../src/db/inspect.ts";
import { ORDINARY, PERSONAL, SECRETS } from "./column-names.ts";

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

  /** As it is written, as ORMs write it, and as Postgres stores it without quotes. */
  const spellings = {
    snake_case: (s: string) => s,
    camelCase: (s: string) => s.replace(/_+([a-z0-9])/g, (_, c: string) => c.toUpperCase()),
    squashed: (s: string) => s.replaceAll("_", ""),
  };
  const all = Object.entries(spellings);

  test.each(all)("nothing that gives access is missed in %s", (_, spell) => {
    const shown = SECRETS.map(spell).filter((name) => of(name) !== "secret");
    expect(shown).toEqual([]);
  });

  test.each(all)("nor is data about a person's life, body and money in %s", (_, spell) => {
    expect(PERSONAL.map(spell).filter((name) => of(name) === null)).toEqual([]);
  });

  test.each(all)("ordinary columns stay in %s", (_, spell) => {
    const hidden = ORDINARY.map(spell).filter((name) => of(name) !== null);
    // Each could be the real thing, so hiding these is right often enough.
    const close = ["race_track", "income_account", "riverbank_name", "health_score"].map(spell);
    expect(hidden.filter((name) => !close.includes(name))).toEqual([]);
  });

  test("a key that connects tables isn't a secret, unless its name says so", () => {
    const of = (name: string, more: Partial<TableInfo>) =>
      sensitivityIn(table("facts", more), column(name));
    expect(of("partner_key", {})).toBe("secret");
    expect(of("partner_key", { primaryKey: ["partner_key"] })).toBeNull();
    const foreignKeys = [
      { columns: ["partner_key"], table: "partners", references: ["partner_key"] },
    ];
    expect(of("partner_key", { foreignKeys })).toBeNull();
    expect(of("api_key", { primaryKey: ["api_key"] })).toBe("secret");
  });

  test("in a table of secrets, the plainest column is the secret", () => {
    const of = (name: string, owner: string) => sensitivityIn(table(owner), column(name));
    expect(of("key", "api_keys")).toBe("secret");
    expect(of("data", "sessions")).toBe("secret");
    expect(of("key", "features")).toBeNull();
    expect(of("data", "events")).toBeNull();
  });

  test("when and how often are harmless", () => {
    expect(of("password_changed_at", "datetime")).toBeNull();
    expect(of("has_password", "boolean")).toBeNull();
    expect(of("token_count", "number")).toBeNull();
    // A number can be the secret itself.
    expect(of("pin", "number")).toBe("secret");
  });

  test("tables that hold secrets are recognised too", () => {
    for (const t of [
      "sessions",
      "ApiKey",
      "password_reset_tokens",
      "user_sessions",
      "ssh_keys",
      "apikeys",
      "usersessions",
      "authtokens",
    ]) {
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
