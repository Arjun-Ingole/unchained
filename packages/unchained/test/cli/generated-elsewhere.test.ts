import { describe, expect, test } from "bun:test";
import { SERVERS } from "../servers.ts";
import { change, names, projects } from "./generated.ts";
import { library, school } from "./schemas.ts";

const { build } = await projects();

/** On other databases than Postgres. */
describe("a generated project type-checks, starts and shows", () => {
  for (const kind of ["MySQL", "MariaDB"] as const) {
    test.skipIf(!SERVERS[kind])(`a school on ${kind}`, async () => {
      const p = await build(`school-${kind}`.toLowerCase(), school, ["--write"], kind);
      expect(names(p.me)).toEqual([
        ...["badges", "courses", "door_log", "enrolments", "order", "teachers"],
      ]);
      expect(p.made.out).toContain("can do anything");
      expect(p.pages.teachers).not.toContain("never-show-this");
      // Keys that are bytes still link to a record with a name.
      expect(p.pages.enrolments).toContain("Pottery");
      const courses = await p.file("resources/courses.ts");
      expect(courses).toContain('table: "courses"');
      expect(courses).toContain('links: { teacher_id: "teachers" }');
      expect(courses).toContain("isn't text or a number: cover, place");
      expect(await p.file("resources/badges.ts")).toContain(
        "can't be added here: MySQL doesn't say",
      );
      const log = await p.file("resources/door-log.ts");
      expect(log).toContain("can't be changed here: only tables with transactions");
      expect(log).not.toMatch(/\b(create|edit):/);
      const [course] = JSON.parse(p.pages.courses ?? "").rows;
      const input = { course_id: course.id, student: "Zara Khan", seats: "1" };
      const added = await (await p.editor())("/api/r/enrolments", {
        ...{ input, reason: "Signed up at the desk" },
      });
      expect(added).toMatchObject({ status: 200 });
      expect(await change(p, "courses", "edit", { level: "it's hard" })).toMatchObject({
        level: "it's hard",
      });
      expect((await change(p, "courses", "archive_record")).deleted_at).toMatch(/^20/);
      expect((await change(p, "courses", "restore")).deleted_at).toBeNull();
      expect((await change(p, "teachers", "archive")).is_active).toBe(false);
    });
  }

  test("a library in a SQLite file", async () => {
    const p = await build("library", library, ["--write"], "SQLite");
    expect(names(p.me)).toEqual(["authors", "books", "branches", "loans", "members", "tags"]);
    expect(p.made.out).not.toContain("database user");
    expect(p.pages.members).not.toContain("never-show-this");
    expect(p.pages.books).toContain("Tove Lind");
    // A text column can't link to a number, although SQLite accepts the foreign key.
    expect(await p.file("resources/loans.ts")).toContain(
      'links: { book_id: "books", member_id: "members" }',
    );
    expect(await change(p, "books", "edit", { shelf: "C7" })).toMatchObject({ shelf: "C7" });
    expect((await change(p, "books", "archive_record")).deleted_at).toMatch(/^20/);
    expect((await change(p, "books", "restore")).deleted_at).toBeNull();
    expect((await change(p, "members", "archive")).active).toBe(false);
    expect(await p.file("README.md")).toContain("SQLite has none");
  });
});
