import { describe, expect, test } from "bun:test";
import { choicesIn, choicesInTable } from "../src/db/checks.ts";

const one = (sql: string, escapes = false) => choicesIn(sql, escapes)[0];

describe("a check that only lists choices", () => {
  const list = { column: "state", options: ["new", "it's"] };
  test("is recognised however the database writes it", () => {
    for (const sql of [
      "state IN ('new', 'it''s')",
      `("state" in ('new','it''s'))`,
      "[state] = 'new' OR [state] == 'it''s'",
      "(state = ANY (ARRAY['new'::text, 'it''s'::text]))",
      "((state)::text = ANY ((ARRAY['new'::character varying, 'it''s'::character varying])::text[]))",
      "((state)::text = ANY (ARRAY[('new'::character varying(9))::text, ('it''s'::bpchar)::text]))",
      "((state = 'new'::text) OR (state = 'it''s'::text) OR (state IS NULL))",
      "state /* ) */ IN ('new', -- the first\n 'it''s')",
    ]) {
      expect([sql, one(sql)]).toEqual([sql, list]);
    }
    for (const sql of [
      "(`state` in (_utf8mb4'new',_utf8mb4'it\\'s'))",
      "((`state` = 'new') or (`state` = 'it''s') or (`state` is null))",
    ]) {
      expect([sql, one(sql, true)]).toEqual([sql, list]);
    }
  });

  test("keeps every character of a choice", () => {
    expect(one("a IN ('x\\', 'y) OR (', 'é\"`')")?.options).toEqual(["x\\", "y) OR (", 'é"`']);
    expect(one("`a``b` in ('x\\\\','line\\nbreak')", true)).toEqual({
      column: "a`b",
      options: ["x\\", "line\nbreak"],
    });
  });

  test("is not confused with a check that says more, or something else", () => {
    for (const sql of [
      "state IN ('new') AND length(note) > 3",
      "state IN ('new') OR note = 'x'",
      "state NOT IN ('new')",
      "state <> 'new'",
      "lower(state) IN ('new')",
      "state IN (_new)",
      "state IN ('new', other)",
      "rank IN (1, 2)",
      "state IS NULL",
      "state = 'new' || 'er'",
      "state IN ('new'",
      "",
      "((((",
    ]) {
      expect([sql, choicesIn(sql)]).toEqual([sql, []]);
    }
  });
});

test("the checks in a CREATE TABLE are found, and only those", () => {
  const sql = `CREATE TABLE "check" ( -- CHECK (a IN ('no'))
    a varchar CHECK ("a" in ('x', 'y')) NOT NULL, b text DEFAULT 'CHECK (b IN (''no''))',
    c int CHECK (c >= 0), d text, CONSTRAINT ok CHECK (d = 'p' OR d = 'q'))`;
  expect(choicesInTable(sql)).toEqual([
    { column: "a", options: ["x", "y"] },
    { column: "d", options: ["p", "q"] },
  ]);
});
