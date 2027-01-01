import { describe, expect, test } from "bun:test";
import { toCsv } from "../src/core/export.ts";
import { MAX_IMPORT, WHOLE_KEY } from "../src/core/import-file.ts";
import { decode, parseCsv } from "../src/ui/features/import/csv.ts";
import {
  guessFormats,
  guessKey,
  guessMapping,
  keyOptions,
  type Target,
} from "../src/ui/features/import/mapping.ts";
import {
  convert,
  type Formats,
  guessDates,
  guessDecimal,
} from "../src/ui/features/import/values.ts";
import type { Field, Resource } from "../src/ui/lib/types.ts";

const cells = (text: string) => parseCsv(text).lines.map((x) => x.cells);
const utf16 = (text: string, big = false) =>
  new Uint8Array(
    [...text].flatMap((c) => {
      const pair = [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8];
      return big ? pair.reverse() : pair;
    }),
  );

describe("reading a file", () => {
  test("keeps quotes, separators and new lines inside a cell", () => {
    const file = parseCsv('Name,Note\r\n"Smith, Ann","Said ""hi""\nand left"\r\nBo,\r\n');
    expect(file.headers).toEqual(["Name", "Note"]);
    expect(file.lines).toEqual([
      { row: 2, cells: ["Smith, Ann", 'Said "hi"\nand left'] },
      { row: 3, cells: ["Bo", ""] },
    ]);
    expect(cells("a,b\r1,2\r3,4")).toEqual([
      ["1", "2"],
      ["3", "4"],
    ]);
    expect(cells('a,b\n5" pipe,x\n"q"z,')).toEqual([
      ['5" pipe', "x"],
      ["qz", ""],
    ]);
  });

  test("finds the separator", () => {
    expect(parseCsv("name;price\nAnn, Bo;1,50\nCy;2,75").separator).toBe(";");
    expect(parseCsv("name\tprice\nAnn\t1").separator).toBe("\t");
    expect(parseCsv("name|price\nAnn|1").separator).toBe("|");
    expect(parseCsv("sep=;\nname;price\nAnn;1").headers).toEqual(["name", "price"]);
    expect(cells("email\na@b.test\nc@d.test")).toEqual([["a@b.test"], ["c@d.test"]]);
  });

  test("skips empty rows and columns, keeps the numbers of rows, and names every column", () => {
    const file = parseCsv("Name,,Name,,\nAnn,x,y,,\n,,,,\nBo,,,,\n");
    expect(file.headers).toEqual(["Name", "Column 2", "Name (2)"]);
    expect(file.lines.map((x) => x.row)).toEqual([2, 4]);
  });

  test("understands what spreadsheets save", () => {
    const bytes = new TextEncoder().encode("\uFEFFName\né");
    expect(parseCsv(decode(bytes))).toMatchObject({ headers: ["Name"], lines: [{ cells: ["é"] }] });
    expect(decode(new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x20, 0x80]))).toBe("café €");
    expect(parseCsv(decode(utf16("\uFEFFName\nAnn"))).headers).toEqual(["Name"]);
    expect(parseCsv(decode(utf16("\uFEFFName\nAnn", true))).headers).toEqual(["Name"]);
    expect(decode(utf16("Name\nAnn"))).toBe("Name\nAnn");
  });

  test("says what is wrong with a file it can't use", () => {
    expect(() => decode(new Uint8Array([0x50, 0x4b, 3, 4, 0]))).toThrow("pick CSV");
    expect(() => decode(new Uint8Array([1, 2, 3, 0, 9]))).toThrow("text file");
    expect(() => parseCsv("")).toThrow("empty");
    expect(() => parseCsv("a,b\n")).toThrow("no rows");
    expect(() => parseCsv("\n1,2\n")).toThrow("first row");
    expect(() => parseCsv('a,b\n1,"2\n3,4')).toThrow("line 2");
    expect(() => parseCsv(`a\n${"1\n".repeat(MAX_IMPORT + 1)}`)).toThrow("Split it");
  });
});

describe("values", () => {
  const f: Formats = { decimal: ".", dates: "dmy" };
  const field = (type: Field["type"], options?: string[]) => ({
    type,
    ...(options && { options }),
  });
  const read = (type: Field["type"], text: string, formats = f) => {
    const cell = convert(field(type), text, formats);
    return cell.problem ? "problem" : cell.value;
  };

  test("numbers", () => {
    const comma = { ...f, decimal: "," as const };
    const good: [string, string, Formats?][] = [
      ["12.50", "12.50"],
      ["1,234.50", "1234.50"],
      ["1 234 567", "1234567"],
      ["1,00,000", "100000"],
      ["$1,200", "1200"],
      ["-$5", "-5"],
      ["-3", "-3"],
      [".5", "0.5"],
      ["-.5", "-0.5"],
      ["+7", "7"],
      ["12345678901234567890.12", "12345678901234567890.12"],
      ["1.234,50", "1234.50", comma],
      ["12,5", "12.5", comma],
      ["12,50 €", "12.50", comma],
    ];
    for (const [text, value, how] of good) {
      expect([text, read("number", text, how)]).toEqual([text, value]);
    }
    const bad = ["lots", "12,50", "1,2,3", "1.2.3", "1.23E+15", "5%", "-", ".", "1,,000", "12 34"];
    for (const text of bad) expect([text, read("number", text)]).toEqual([text, "problem"]);
    expect(read("number", "12.5", comma)).toBe("problem");
  });

  test("dates, in the order the file uses", () => {
    const mdy = { ...f, dates: "mdy" as const };
    const same = ["2027-02-01", "2027/2/1", "1/2/2027", "01.02.27", "1 Feb 2027", "1-Feb-27"];
    for (const text of same) expect([text, read("date", text)]).toEqual([text, "2027-02-01"]);
    expect(read("date", "February 1, 2027")).toBe("2027-02-01");
    expect(read("date", "2/1/2027", mdy)).toBe("2027-02-01");
    expect(read("date", "2027-02-01 00:00:00")).toBe("2027-02-01");
    expect(read("date", "1/2/99")).toBe("1999-02-01");
    const bad = ["31/2/2027", "2/31/2027", "soon", "46054", "2027-02-01 14:30", "1 Foo 2027"];
    for (const text of bad) expect([text, read("date", text)]).toEqual([text, "problem"]);
  });

  test("times without a zone are on this person's clock", () => {
    const local = new Date(2027, 1, 1, 14, 30).toISOString();
    expect(read("datetime", "2027-02-01 14:30")).toBe(local);
    expect(read("datetime", "1/2/2027 2:30 PM")).toBe(local);
    expect(read("datetime", "2027-02-01")).toBe(new Date(2027, 1, 1).toISOString());
    expect(read("datetime", "2027-02-01T14:30:00.123456+02")).toBe(
      "2027-02-01T14:30:00.123456+02:00",
    );
    expect(read("datetime", "2027-02-01T14:30Z")).toBe("2027-02-01T14:30:00Z");
    expect(read("datetime", "2027-02-01 25:00")).toBe("problem");
    expect(read("datetime", "2027-02-01 13:00 pm")).toBe("problem");
  });

  test("choices and yes or no, however they are written", () => {
    const status = field("enum", ["open", "on_hold"]);
    expect(convert(status, "On hold", f).value).toBe("on_hold");
    expect(convert(status, "OPEN", f).value).toBe("open");
    expect(convert(status, "shut", f).problem).toContain("Open, On hold");
    expect(["Yes", "no", "TRUE", "0", "maybe"].map((x) => read("boolean", x))).toEqual([
      ...["true", "false", "true", "false", "problem"],
    ]);
  });

  test("choices by what they are called", () => {
    const field = {
      type: "enum" as const,
      options: ["0", "1"],
      optionLabels: { 0: "Open", 1: "0" },
    };
    expect(convert(field, "open", f).value).toBe("0");
    // What is stored comes before what something else is called.
    expect(convert(field, "0", f).value).toBe("0");
    expect(convert(field, "closed", f).problem).toBe("“closed” isn't one of Open, 0.");
  });

  test("lists, as people and our own exports write them", () => {
    const list = (raw: string, more: object = {}, formats: object = {}) => {
      const cell = convert({ type: "list", ...more }, raw, { ...f, ...formats });
      return cell.value === null ? cell.problem : JSON.parse(cell.value);
    };
    expect(list("a, b,")).toEqual(["a", "b"]);
    expect(list("a, b; c")).toEqual(["a, b", "c"]);
    expect(list('["a, b","",3]')).toEqual(["a, b", "", "3"]);
    expect(list("1,5; 2", { numbers: true }, { decimal: "," })).toEqual(["1.5", "2"]);
    expect(list("1, x", { numbers: true })).toContain("isn't a number");
    expect(list("Happy, sad", { options: ["happy", "sad"] })).toEqual(["happy", "sad"]);
    expect(list("[oops")).toContain("isn't a list");
  });

  test("amounts in the smallest unit are never mistaken for whole ones", () => {
    const field = { type: "number" as const, format: { currency: "EUR", cents: true } };
    expect(convert(field, "1250", f).value).toBe("1250");
    for (const raw of ["12.50", "€12"]) {
      expect(convert(field, raw, f).problem).toContain("smallest unit");
    }
  });

  test("formulas are never taken for text, and our own exports come back as they were", () => {
    expect(read("text", "=SUM(A1:A3)")).toBe("problem");
    expect(read("number", "#DIV/0!")).toBe("problem");
    expect(read("text", '="00123"')).toBe("00123");
    expect(read("text", "+44 20 7946 0000")).toBe("+44 20 7946 0000");
    const values = ["=1+1", "+44 20", "-x", "@ann", "it's", 'a "b", c', "two\nlines", "-5"];
    const csv = toCsv(
      ["v"],
      values.map((v) => ({ v })),
    );
    expect(cells(csv).map(([v = ""]) => read("text", v))).toEqual(values);
  });

  test("an empty cell says nothing", () => {
    for (const type of ["text", "number", "date", "enum"] as const) {
      expect(convert(field(type), " \u00a0", f)).toEqual({ value: null });
    }
  });
});

describe("guesses", () => {
  test("the decimal mark", () => {
    expect(guessDecimal(["1,234.50", "12"], ",")).toEqual({ value: ".", sure: true });
    expect(guessDecimal(["12,50", "1.234"], ";")).toEqual({ value: ",", sure: true });
    expect(guessDecimal(["1.234.567"], ",")).toEqual({ value: ",", sure: true });
    expect(guessDecimal(["0.125"], ",")).toEqual({ value: ".", sure: true });
    expect(guessDecimal(["1,234"], ",")).toEqual({ value: ".", sure: false });
    expect(guessDecimal(["12", "7"], ";").sure).toBe(true);
  });

  test("the order of day and month", () => {
    expect(guessDates(["3/4/2027", "31/1/2027"], "mdy")).toEqual({ value: "dmy", sure: true });
    expect(guessDates(["3/4/2027", "1/31/2027"], "dmy")).toEqual({ value: "mdy", sure: true });
    expect(guessDates(["3/4/2027"], "mdy")).toEqual({ value: "mdy", sure: false });
    expect(guessDates(["3.4.2027"], "mdy")).toEqual({ value: "dmy", sure: true });
    expect(guessDates(["2027-04-03"], "mdy").sure).toBe(true);
  });

  const target = (name: string, label: string, type: Field["type"] = "text"): Target => ({
    ...{ name, label, field: { type } },
  });
  const targets = [
    target("id", "ID", "number"),
    target("email", "Email"),
    target("customer_id", "Customer"),
    target("due_date", "Due date", "date"),
    target("amount", "Amount", "number"),
    target("paid", "Paid", "boolean"),
  ];

  test("where each column goes, at most once", () => {
    const headers = ["E-mail", "customer", "DUE_DATE", "Total amount", "Colour"];
    expect(guessMapping(headers, targets)).toEqual([
      ...["email", "customer_id", "due_date", "amount", null],
    ]);
    expect(guessMapping(["Email", "Backup email"], targets)).toEqual(["email", null]);
    expect(guessMapping(["id", "Paid"], targets)).toEqual(["id", "paid"]);
  });

  test("how the file writes numbers and dates, only if it has any", () => {
    const file = parseCsv("a;b;c\n1,5;31/01/2027;x");
    const found = guessFormats(file, ["amount", "due_date", null], targets);
    expect(found).toMatchObject({ decimal: { value: "," }, dates: { value: "dmy" } });
    const none = guessFormats(file, [null, null, "email"], targets);
    expect(none).toEqual({ decimal: null, dates: null });
  });

  test("what tells records apart", () => {
    const r = { title: "name", columns: [{ name: "id", primary: true }] } as Resource;
    const info = { keys: ["id", "name", "email"] } as never;
    expect(guessKey(r, info, ["id", "name", "email"])).toBe("id");
    expect(guessKey(r, info, ["name", "email"])).toBe("email");
    expect(guessKey(r, info, ["name"])).toBe("name");
    expect(guessKey(r, info, ["country"])).toBeNull();
    const seats = { keys: [WHOLE_KEY, "role"], wholeKey: ["team", "person"] } as never;
    expect(guessKey(r, seats, ["team", "person", "role"])).toBe(WHOLE_KEY);
    expect(keyOptions(r, seats, ["team", "role"]).map((k) => k.value)).toEqual(["role"]);
  });
});
